import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createWhatsAppBotBridge} from '../src/crm/whatsappBot.js';
import {createFollowupService} from '../src/crm/followups.js';

export async function testCrmWhatsAppBot(store) {
  const q=store.query,keys=['WHATSAPP_PHONE_NUMBER_ID','WHATSAPP_TEMPLATE_NAME','WHATSAPP_BUSINESS_NAME'];
  const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  Object.assign(process.env,{WHATSAPP_PHONE_NUMBER_ID:'test-phone-id'});delete process.env.WHATSAPP_TEMPLATE_NAME;delete process.env.WHATSAPP_BUSINESS_NAME;
  const calls=[],phones=Array.from({length:8},(_,n)=>'+91982222000'+n),ids=[];
  await q(`CREATE TABLE whatsapp_bot_conversations(id BIGINT AUTO_INCREMENT PRIMARY KEY,phone_number_id VARCHAR(64),wa_number VARCHAR(20),
    opted_out TINYINT DEFAULT 0,paused TINYINT DEFAULT 0,last_inbound_at DATETIME NULL,consent_confirmed_at DATETIME NULL,
    created_at DATETIME,updated_at DATETIME,UNIQUE(phone_number_id,wa_number))`);
  await q(`CREATE TABLE whatsapp_bot_messages(id BIGINT AUTO_INCREMENT PRIMARY KEY,conversation_id BIGINT,provider_id VARCHAR(191) UNIQUE,
    request_key VARCHAR(64) UNIQUE,direction VARCHAR(10),type VARCHAR(32),body TEXT,template_payload TEXT,status VARCHAR(24),
    attempts INT DEFAULT 0,error VARCHAR(255),message_at DATETIME NULL,created_at DATETIME,updated_at DATETIME)`);
  const bot=createWhatsAppBotBridge(store,{send:async payload=>{
    calls.push(payload);const id='wamid.'+randomUUID();
    if(payload.to===phones[5].slice(1))throw new Error('uncertain acceptance');
    if(payload.to===phones[6].slice(1))await q("UPDATE whatsapp_bot_messages SET status='read',provider_id=? WHERE request_key=?",[id,payload.biz_opaque_callback_data]);
    return id;
  }});
  const worker=createFollowupService(store,{crmBot:bot,configured:()=>true});
  async function seed(phone,{age=1,optedOut=0,consent=false,chat=true}={}) {
    const id=randomUUID();ids.push(id);
    if(chat)await q(`INSERT IGNORE INTO whatsapp_bot_conversations(phone_number_id,wa_number,last_inbound_at,opted_out,consent_confirmed_at,created_at,updated_at)
      VALUES(?,?,DATE_SUB(DATE_ADD(UTC_TIMESTAMP(),INTERVAL 330 MINUTE),INTERVAL ? HOUR),?,IF(?,UTC_TIMESTAMP(),NULL),UTC_TIMESTAMP(),UTC_TIMESTAMP())`,
      [process.env.WHATSAPP_PHONE_NUMBER_ID,phone.slice(1),age,optedOut,consent?1:0]);
    await q(`INSERT INTO hans_calling_inbound_calls(call_uuid,from_number,to_number,crm_user_id,status,ended_at,created_at,hangup_cause)
      VALUES(?,?,?,7,'ended',DATE_SUB(UTC_TIMESTAMP(),INTERVAL 60 SECOND),DATE_SUB(UTC_TIMESTAMP(),INTERVAL 2 MINUTE),'NO_ANSWER')`,[id,phone,process.env.FROM_NUMBER_INDIA]);
    return id;
  }
  const task=async id=>(await q('SELECT * FROM hans_calling_callbacks WHERE call_uuid=?',[id]))[0];
  try {
    assert.equal((await bot.readiness()).schemaReady,true);
    const first=await seed(phones[0]);await Promise.all([worker.sweep(),worker.sweep()]);
    assert.equal((await task(first)).whatsapp_status,'sent');assert.equal(calls.length,1);assert.equal(calls[0].type,'text');
    assert.match(calls[0].text.body,/sorry we missed your call/);assert.equal(calls[0].text.preview_url,false);
    assert.equal((await q('SELECT * FROM hans_calling_whatsapp_consent WHERE phone=?',[phones[0]])).length,0,'in-window service reply needs no custom opt-in');
    const duplicate=await seed(phones[0]);await worker.sweep();assert.equal((await task(duplicate)).whatsapp_status,'cooldown');assert.equal(calls.length,1);
    const outside=await seed(phones[1],{age:25,consent:true});await worker.sweep();assert.equal((await task(outside)).whatsapp_status,'not_configured');
    process.env.WHATSAPP_TEMPLATE_NAME='missed_call_ack';await worker.sweep();
    assert.equal((await task(outside)).whatsapp_status,'sent');assert.equal(calls.at(-1).type,'template');assert.equal(calls.at(-1).template.name,'missed_call_ack');
    assert.equal((await bot.readiness()).previouslyAcceptedCallbackTemplates[0].name,'missed_call_ack');
    const optedOut=await seed(phones[2],{optedOut:1});await worker.consent(phones[2],true,'Existing permission test',7);await worker.sweep();
    assert.equal((await task(optedOut)).whatsapp_status,'awaiting_consent');assert.ok(!calls.some(c=>c.to===phones[2].slice(1)));
    const revoked=await seed(phones[3]);await worker.consent(phones[3],false,'Explicit IVR opt-out test',7);await worker.sweep();
    assert.equal((await task(revoked)).whatsapp_status,'awaiting_consent');
    const newChat=await seed(phones[4],{chat:false});await worker.consent(phones[4],true,'Existing IVR recorded permission',7);await worker.sweep();
    assert.equal((await task(newChat)).whatsapp_status,'sent');
    const unknown=await seed(phones[5]);await worker.sweep();await worker.sweep();assert.equal((await task(unknown)).whatsapp_status,'unknown');
    assert.equal(calls.filter(c=>c.to===phones[5].slice(1)).length,1);
    await q("UPDATE whatsapp_bot_messages SET status='read',provider_id='wamid.recovered' WHERE request_key=?",[calls.find(c=>c.to===phones[5].slice(1)).biz_opaque_callback_data]);
    await worker.sweep();assert.equal((await task(unknown)).whatsapp_status,'read');assert.equal((await task(unknown)).message_id,'wamid.recovered');
    const early=await seed(phones[6]);await worker.sweep();await worker.sweep();assert.equal((await task(early)).whatsapp_status,'read');
    const earlyRow=(await q('SELECT status FROM whatsapp_bot_messages WHERE request_key=?',[calls.find(c=>c.to===phones[6].slice(1)).biz_opaque_callback_data]))[0];assert.equal(earlyRow.status,'read');
    await q("UPDATE whatsapp_bot_messages SET status='sent' WHERE request_key=?",[calls.find(c=>c.to===phones[6].slice(1)).biz_opaque_callback_data]);await worker.sweep();assert.equal((await task(early)).whatsapp_status,'read');
    const late=await seed(phones[7]);assert.equal(await bot.preflight({phone:phones[7]},q),null);
    await q('UPDATE whatsapp_bot_conversations SET opted_out=1 WHERE wa_number=?',[phones[7].slice(1)]);
    await assert.rejects(bot.send(phones[7],{call_uuid:late,phone:phones[7]},q),e=>e.definite);
    assert.equal((await q("SELECT COUNT(*) AS count FROM whatsapp_bot_messages WHERE status='queued'"))[0].count,0,'existing bot worker cannot pick up IVR-owned sends');
    console.log('PASS: existing CRM WhatsApp outbox/webhook reuse, in-window replies without custom opt-in, template gating, STOP/consent, cooldown, uncertain acceptance recovery and monotonic delivery.');
  } finally {
    for(const id of ids){await q('DELETE FROM hans_calling_callbacks WHERE call_uuid=?',[id]);await q('DELETE FROM hans_calling_inbound_calls WHERE call_uuid=?',[id]);}
    for(const phone of phones){await q('DELETE FROM hans_calling_whatsapp_consent_audit WHERE phone=?',[phone]);await q('DELETE FROM hans_calling_whatsapp_consent WHERE phone=?',[phone]);}
    for(const key of keys)if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];
  }
}
