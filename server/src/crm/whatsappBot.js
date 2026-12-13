import { createHash } from 'node:crypto';
import { one } from './store.js';
import { sendWhatsAppPayload } from './whatsapp.js';

const acknowledgement="We're sorry we missed your call. Our team will call you back shortly.";
// Share the existing CRM bot outbox so its signed webhook continues processing delivery/STOP events.
// The existing bot worker ignores 'sending' rows; only this IVR worker performs their HTTP send.
export function createWhatsAppBotBridge(store,{send=sendWhatsAppPayload}={}) {
  const sender=()=>process.env.WHATSAPP_PHONE_NUMBER_ID;
  const key=id=>createHash('sha256').update('ivr:'+sender()+':'+id).digest('hex').slice(0,32);
  const conversation=(query,phone)=>one(query,`SELECT *,
    last_inbound_at>DATE_SUB(DATE_ADD(UTC_TIMESTAMP(),INTERVAL 330 MINUTE),INTERVAL 24 HOUR) AS window_open
    FROM whatsapp_bot_conversations WHERE phone_number_id=? AND wa_number=?`,[sender(),phone.replace(/^\+/,'')]);
  async function decision(row,query) {
    const chat=await conversation(query,row.phone);
    const permission=await one(query,'SELECT opted_in FROM hans_calling_whatsapp_consent WHERE phone=?',[row.phone]);
    if(Number(chat?.opted_out)===1 || (permission && !Number(permission.opted_in)))return {reason:'awaiting_consent'};
    // An existing in-window service conversation does not need another custom opt-in field.
    if(Number(chat?.window_open)===1)return {chat,type:'text'};
    if(!Number(permission?.opted_in) && !chat?.consent_confirmed_at)return {reason:'awaiting_consent'};
    if(!process.env.WHATSAPP_TEMPLATE_NAME?.trim())return {reason:'not_configured'};
    return {chat,type:'template'};
  }
  async function sync() {
    const rows=await store.query(`SELECT f.call_uuid,f.whatsapp_status,m.status,m.provider_id FROM hans_calling_callbacks f
      JOIN whatsapp_bot_messages m ON m.request_key=LEFT(SHA2(CONCAT('ivr:',?,':',f.call_uuid),256),32)
      JOIN whatsapp_bot_conversations c ON c.id=m.conversation_id AND c.phone_number_id=?
      AND c.wa_number=TRIM(LEADING '+' FROM f.phone)
      WHERE f.whatsapp_status IN ('sending','unknown','sent','delivered','failed') AND m.direction='outbound'
        AND m.status IN ('sent','delivered','read','failed') ORDER BY m.updated_at DESC LIMIT 500`,[sender(),sender()]);
    const rank={sent:1,delivered:2,read:3};
    for(const row of rows) {
      const current=rank[row.whatsapp_status]||0,next=rank[row.status]||0;
      if(next>current || (row.status==='failed' && current<2))
        await store.query('UPDATE hans_calling_callbacks SET whatsapp_status=?,message_id=COALESCE(message_id,?) WHERE call_uuid=? AND whatsapp_status=?',
          [row.status,row.provider_id,row.call_uuid,row.whatsapp_status]);
    }
  }
  return {sync,preflight:async(row,query)=>(await decision(row,query)).reason||null,
    async readiness() {
      const tables=await store.query("SELECT TABLE_NAME AS name FROM information_schema.tables WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('whatsapp_bot_conversations','whatsapp_bot_messages')");
      const present=new Set(tables.map(row=>row.name));
      const missing=['whatsapp_bot_conversations','whatsapp_bot_messages'].filter(name=>!present.has(name));
      if(missing.length)return {schemaReady:false,missingTables:missing};
      const conversations=await one(store.query,'SELECT COUNT(*) AS count FROM whatsapp_bot_conversations WHERE phone_number_id=?',[sender()]);
      const templates=await store.query(`SELECT m.template_payload,MAX(m.updated_at) AS last_sent FROM whatsapp_bot_messages m
        JOIN whatsapp_bot_conversations c ON c.id=m.conversation_id WHERE c.phone_number_id=? AND m.direction='outbound'
        AND m.type='template' AND m.status IN ('sent','delivered','read') AND m.template_payload IS NOT NULL
        AND LOWER(m.body) LIKE '%missed%call%' GROUP BY m.template_payload ORDER BY last_sent DESC LIMIT 20`,[sender()]);
      return {schemaReady:true,senderConversations:Number(conversations.count),previouslyAcceptedCallbackTemplates:templates.flatMap(row=>{
        try {const value=JSON.parse(row.template_payload);return [{name:value.name,language:value.language?.code,bodyParameters:value.components?.find(c=>c.type==='body')?.parameters?.length||0}];}catch{return [];}
      })};
    },
    async send(phone,row,query) {
      const plan=await decision(row,query);
      if(plan.reason)throw Object.assign(new Error('WhatsApp eligibility changed.'),{definite:true,code:plan.reason});
      const number=phone.replace(/^\+/,'');
      await query(`INSERT IGNORE INTO whatsapp_bot_conversations(phone_number_id,wa_number,created_at,updated_at)
        VALUES(?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 330 MINUTE),DATE_ADD(UTC_TIMESTAMP(),INTERVAL 330 MINUTE))`,[sender(),number]);
      const chat=await conversation(query,phone);
      if(Number(chat?.opted_out)===1)throw Object.assign(new Error('WhatsApp opt-out.'),{definite:true,code:'opted_out'});
      const requestKey=key(row.call_uuid);
      const template={name:process.env.WHATSAPP_TEMPLATE_NAME,language:{code:process.env.WHATSAPP_TEMPLATE_LANGUAGE||'en'},
        ...(process.env.WHATSAPP_BUSINESS_NAME?{components:[{type:'body',parameters:[{type:'text',text:process.env.WHATSAPP_BUSINESS_NAME}]}]}:{})};
      const inserted=await query(`INSERT IGNORE INTO whatsapp_bot_messages(conversation_id,request_key,direction,type,body,template_payload,status,attempts,created_at,updated_at)
        VALUES(?,?,'outbound',?,?,?,'sending',1,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 330 MINUTE),DATE_ADD(UTC_TIMESTAMP(),INTERVAL 330 MINUTE))`,
        [chat.id,requestKey,plan.type,acknowledgement,plan.type==='template'?JSON.stringify(template):null]);
      if(inserted.affectedRows!==1)throw Object.assign(new Error('Message submission already exists.'),{code:'existing_outbox_submission'});
      const payload={messaging_product:'whatsapp',to:number,type:plan.type,biz_opaque_callback_data:requestKey,
        ...(plan.type==='text'?{text:{body:acknowledgement,preview_url:false}}:{template})};
      try {
        const id=await send(payload);
        await query(`UPDATE whatsapp_bot_messages SET provider_id=?,status='sent',message_at=DATE_ADD(UTC_TIMESTAMP(),INTERVAL 330 MINUTE),
          updated_at=DATE_ADD(UTC_TIMESTAMP(),INTERVAL 330 MINUTE) WHERE request_key=? AND status='sending'`,[id,requestKey]);
        return id;
      } catch(error) {
        await query(`UPDATE whatsapp_bot_messages SET status=?,error=?,updated_at=DATE_ADD(UTC_TIMESTAMP(),INTERVAL 330 MINUTE)
          WHERE request_key=? AND status='sending'`,[error.definite?'failed':'unknown',String(error.code||'provider_response_uncertain').slice(0,128),requestKey]);
        throw error;
      }
    },
  };
}
