import { createHash } from 'node:crypto';
import { fail, normalizePhone, one } from './store.js';
import { whatsappConfigured, sendWhatsAppTemplate } from './whatsapp.js';
import { createWhatsAppBotBridge } from './whatsappBot.js';

export function createFollowupService(store,{send,configured=whatsappConfigured,crmBot}={}) {
  const bot=crmBot || (process.env.WHATSAPP_EVENT_SOURCE==='crm_bot'?createWhatsAppBotBridge(store):null);
  send ||= bot?.send || sendWhatsAppTemplate;
  const q=store.query;
  const lock=phone=>'followup:'+createHash('sha256').update(phone).digest('hex').slice(0,32);
  async function consent(phone,optedIn,source,actor) {
    phone=normalizePhone(phone);
    if(typeof optedIn!=='boolean' || typeof source!=='string' || source.trim().length<5 || source.length>500)
      throw fail(422,'Record consent or opt-out with its source and evidence (5–500 characters).');
    await store.locked(lock(phone),async (query,transaction)=>{
      await transaction.begin();
      try {
        await query(`INSERT INTO hans_calling_whatsapp_consent(phone,opted_in,evidence,updated_by)
        VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE opted_in=VALUES(opted_in),evidence=VALUES(evidence),updated_by=VALUES(updated_by),updated_at=UTC_TIMESTAMP(3)`,
      [phone,optedIn?1:0,source.trim(),String(actor)]);
        await query('INSERT INTO hans_calling_whatsapp_consent_audit(phone,opted_in,evidence,updated_by) VALUES(?,?,?,?)',
        [phone,optedIn?1:0,source.trim(),String(actor)]);
        await transaction.commit();
      } catch(error) {await transaction.rollback();throw error;}
    });
  }
  async function sweep() {
    if(bot && configured())await bot.sync();
    // A grace period lets terminal and agent-answer callbacks arrive in either order.
    await q(`INSERT IGNORE INTO hans_calling_callbacks(call_uuid,crm_user_id,phone)
      SELECT call_uuid,crm_user_id,from_number FROM hans_calling_inbound_calls
      WHERE ended_at<DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 30 SECOND)
        AND ended_at>DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 7 DAY)
        AND answered_at IS NULL AND COALESCE(bill_seconds,0)=0`);
    await q(`UPDATE hans_calling_callbacks SET whatsapp_status='unknown',error_code='worker_interrupted'
      WHERE whatsapp_status='sending' AND attempted_at<DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 5 MINUTE)`);
    const rows=await q(`SELECT call_uuid,phone FROM hans_calling_callbacks
      WHERE whatsapp_status IN ('queued','awaiting_consent','not_configured') ORDER BY checked_at,created_at LIMIT 100`);
    for(const candidate of rows) await store.locked(lock(candidate.phone),async query=>{
      const row=await one(query,`SELECT f.*,i.answered_at,i.bill_seconds,i.hangup_cause,i.ended_at AS call_ended
        FROM hans_calling_callbacks f JOIN hans_calling_inbound_calls i ON i.call_uuid=f.call_uuid WHERE f.call_uuid=?`,[candidate.call_uuid]);
      if(!row || !['queued','awaiting_consent','not_configured'].includes(row.whatsapp_status)) return;
      // Rotate blocked tasks so a large consent/configuration backlog cannot starve new calls.
      await query('UPDATE hans_calling_callbacks SET checked_at=UTC_TIMESTAMP(3) WHERE call_uuid=?',[row.call_uuid]);
      let reason=null;
      if(row.status==='done' || row.answered_at || Number(row.bill_seconds)>0) reason='cancelled';
      else if(row.hangup_cause==='provider_outcome_unknown') reason='needs_review';
      else if(Date.now()-Date.parse(row.call_ended.replace(' ','T')+'Z')>86400000) reason='expired';
      else if(!configured()) reason='not_configured';
      else if(bot)reason=await bot.preflight(row,query);
      else if(!Number((await one(query,'SELECT opted_in FROM hans_calling_whatsapp_consent WHERE phone=?',[row.phone]))?.opted_in)) reason='awaiting_consent';
      if(!reason && await one(query,`SELECT call_uuid FROM hans_calling_callbacks WHERE phone=? AND call_uuid<>?
        AND whatsapp_status IN ('sending','unknown','sent','delivered','read')
        AND COALESCE(attempted_at,created_at)>DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 24 HOUR) LIMIT 1`,[row.phone,row.call_uuid])) reason='cooldown';
      if(reason) {
        await query('UPDATE hans_calling_callbacks SET whatsapp_status=? WHERE call_uuid=?',[reason,row.call_uuid]);
        return;
      }
      await query(`UPDATE hans_calling_callbacks SET whatsapp_status='sending',attempted_at=UTC_TIMESTAMP(3),error_code=NULL WHERE call_uuid=?`,[row.call_uuid]);
      try {
        const messageId=await send(row.phone,row,query);
        await query(`UPDATE hans_calling_callbacks SET whatsapp_status='sent',message_id=? WHERE call_uuid=?`,[messageId,row.call_uuid]);
      } catch(error) {
        await query('UPDATE hans_calling_callbacks SET whatsapp_status=?,error_code=? WHERE call_uuid=?',
          [error.definite?'failed':'unknown',String(error.code || 'provider_response_uncertain').slice(0,64),row.call_uuid]);
      }
    });
    // Late positive evidence removes false missed-call tasks from the open queue.
    await q(`UPDATE hans_calling_callbacks f JOIN hans_calling_inbound_calls i ON i.call_uuid=f.call_uuid
      SET f.status='done',f.resolved_at=COALESCE(f.resolved_at,UTC_TIMESTAMP(3))
      WHERE f.status='open' AND (i.answered_at IS NOT NULL OR COALESCE(i.bill_seconds,0)>0)`);
  }
  async function delivery(body) {
    for(const entry of (Array.isArray(body.entry)?body.entry:[])) for(const change of (Array.isArray(entry.changes)?entry.changes:[])) {
      const value=change.value;
      if(String(value?.metadata?.phone_number_id)!==process.env.WHATSAPP_PHONE_NUMBER_ID) continue;
      for(const item of (Array.isArray(value.statuses)?value.statuses:[])) {
        const ranks={sent:1,delivered:2,read:3};
        if(!ranks[item.status] && item.status!=='failed') continue;
        const row=await one(q,'SELECT call_uuid,whatsapp_status FROM hans_calling_callbacks WHERE message_id=?',[String(item.id).slice(0,255)]);
        if(!row) continue;
        const current=ranks[row.whatsapp_status] || 0;
        if((item.status==='failed' && current<2) || (ranks[item.status] || 0)>current)
          await q('UPDATE hans_calling_callbacks SET whatsapp_status=? WHERE call_uuid=? AND whatsapp_status=?',[item.status,row.call_uuid,row.whatsapp_status]);
      }
      // Incoming STOP is a conservative immediate opt-out; other replies remain in the connected inbox.
      for(const message of (Array.isArray(value.messages)?value.messages:[])) {
        if(message.type==='text' && /^(stop|unsubscribe|opt[ -]?out)$/i.test(message.text?.body?.trim() || ''))
          await consent(message.from,false,'Customer WhatsApp opt-out: '+String(message.id).slice(0,180),'whatsapp');
      }
    }
  }
  return {sweep,consent,delivery,whatsappReadiness:()=> (bot||createWhatsAppBotBridge(store)).readiness()};
}
