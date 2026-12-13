import assert from 'node:assert/strict';
import { randomUUID, createHmac } from 'node:crypto';
import { createFollowupService } from '../src/crm/followups.js';
import { createInboundService } from '../src/crm/inbound.js';
import { validWhatsAppSignature } from '../src/crm/whatsapp.js';

export async function testIvrFollowups(store,service,request,cookie,adminCookie) {
  const q=store.query;
  let sent=[];
  const worker=createFollowupService(store,{configured:()=>true,send:async phone=>{
    sent.push(phone);
    if(phone==='+919888880003')throw new Error('uncertain timeout');
    if(phone==='+919888880009')throw Object.assign(new Error('not on WhatsApp'),{definite:true,code:'131026'});
    return 'wamid.'+randomUUID();
  }});
  async function seed(phone,owner=7,{answered=false,cause='NO_ANSWER',ended=true}={}) {
    const id=randomUUID();
    await q(`INSERT INTO hans_calling_inbound_calls(call_uuid,from_number,to_number,crm_user_id,destination,status,answered_at,ended_at,hangup_cause,created_at)
      VALUES(?,?,?,?,'+919000000007','ended',IF(?,UTC_TIMESTAMP(3),NULL),IF(?,DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 60 SECOND),NULL),?,DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 2 MINUTE))`,
      [id,phone,process.env.FROM_NUMBER_INDIA,owner,answered?1:0,ended?1:0,cause]);
    return id;
  }
  const task=async id=>(await q('SELECT * FROM hans_calling_callbacks WHERE call_uuid=?',[id]))[0];
  const phone='+919888880001',id=await seed(phone);
  await worker.sweep();assert.equal((await task(id)).whatsapp_status,'awaiting_consent');assert.equal(sent.length,0);
  assert.equal((await request('/api/ivr/callbacks/'+id+'/consent',{cookie,body:{optedIn:true,evidence:'Recorded IVR consent reference test-1'}})).res.status,200);
  await Promise.all([worker.sweep(),worker.sweep()]);
  assert.equal(sent.filter(p=>p===phone).length,1,'Concurrent workers send only once');
  assert.equal((await task(id)).whatsapp_status,'sent');
  const repeated=await seed(phone);await worker.sweep();
  assert.equal((await task(repeated)).whatsapp_status,'cooldown');assert.equal(sent.filter(p=>p===phone).length,1);
  const answered=await seed('+919888880002',7,{answered:true});await worker.sweep();assert.equal(await task(answered),undefined);
  const uncertain=await seed('+919888880003');await worker.consent('+919888880003',true,'Recorded IVR consent test-3',7);
  await worker.sweep();await worker.sweep();assert.equal((await task(uncertain)).whatsapp_status,'unknown');
  assert.equal(sent.filter(p=>p==='+919888880003').length,1,'Unknown acceptance must not redeliver');
  const revoked=await seed('+919888880010');await worker.consent('+919888880010',true,'Recorded consent reference 10',7);
  await worker.consent('+919888880010',false,'Customer requested no WhatsApp',7);await worker.sweep();
  assert.equal((await task(revoked)).whatsapp_status,'awaiting_consent');assert.ok(!sent.includes('+919888880010'));
  const rejected=await seed('+919888880009');await worker.consent('+919888880009',true,'Recorded consent reference 9',7);
  await worker.sweep();await worker.sweep();assert.equal((await task(rejected)).whatsapp_status,'failed');
  assert.equal(sent.filter(p=>p==='+919888880009').length,1,'Permanent failures must not loop');
  const interrupted=await seed('+919888880011');await worker.sweep();
  await q("UPDATE hans_calling_callbacks SET whatsapp_status='sending',attempted_at=DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 6 MINUTE) WHERE call_uuid=?",[interrupted]);
  await worker.sweep();assert.equal((await task(interrupted)).whatsapp_status,'unknown');assert.ok(!sent.includes('+919888880011'));
  const closed=await seed('+919888880004');await worker.sweep();
  assert.equal((await request('/api/ivr/callbacks/'+closed+'/resolve',{cookie,body:{}})).res.status,200);
  await worker.consent('+919888880004',true,'Recorded consent test-4',7);await worker.sweep();
  assert.equal((await task(closed)).whatsapp_status,'cancelled');assert.ok(!sent.includes('+919888880004'));
  const late=await seed('+919888880005');await worker.sweep();
  const inbound=createInboundService(store);
  await inbound.event('complete',late,{DialALegUUID:late,DialStatus:'completed',DialBLegBillDuration:'0'});
  await worker.sweep();assert.equal((await task(late)).status,'done');assert.equal((await task(late)).whatsapp_status,'cancelled');
  const foreign=await seed('+919888880006',8);await worker.sweep();
  assert.equal((await request('/api/ivr/callbacks/'+foreign+'/resolve',{cookie,body:{}})).res.status,404);
  assert.equal((await request('/api/ivr/callbacks/'+foreign+'/consent',{cookie,body:{optedIn:true,evidence:'Not my customer'}})).res.status,404);
  const unassigned=await seed('+919888880007',null);await worker.sweep();
  assert.equal((await request('/api/ivr/callbacks/'+unassigned+'/assign',{cookie,body:{userId:7}})).res.status,403);
  assert.equal((await request('/api/ivr/callbacks/'+unassigned+'/assign',{cookie:adminCookie,body:{userId:7}})).res.status,200);
  const listing=JSON.parse((await request('/api/ivr/inbound',{cookie})).data);
  assert.ok(listing.calls.some(row=>row.call_uuid===unassigned),'Assigned fallback call is visible to TSE');
  assert.ok(!listing.calls.some(row=>row.call_uuid===foreign),'Foreign incoming calls are hidden');
  const recovered=await seed('+919888880008',7,{ended:false,cause:null});
  const recover=createInboundService(store,async()=>({end_time:'2026-12-11 12:00:00',bill_duration:50}));
  await recover.sweep();await q('UPDATE hans_calling_inbound_calls SET ended_at=DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 60 SECOND) WHERE call_uuid=?',[recovered]);
  await worker.sweep();assert.equal((await task(recovered)).whatsapp_status,'needs_review','Parent IVR billing is not an agent answer');
  // Other tests intentionally leave uncertain audio reserved. Use an independent TSE here.
  await q(`INSERT INTO users(id,name,email,password,mobile,role,active_status)
    SELECT 9,'IVR Test','ivr@test.invalid',password,'9876543219',5,1 FROM users WHERE id=7`);
  await q('UPDATE hans_calling_callbacks SET crm_user_id=9 WHERE call_uuid=?',[id]);
  const owner=randomUUID();await service.credentials(9,owner);const audio=await service.startAudio(9,owner);
  await service.event('conference','audio',audio.id,{CallUUID:'ivr-audio',ConferenceAction:'enter',ConferenceName:'crm-'+audio.id,ConferenceMemberID:'1'});
  await assert.rejects(service.startCall(9,{owner,sessionId:audio.id,key:randomUUID(),callbackId:foreign}),e=>e.status===422);
  const body={owner,sessionId:audio.id,key:randomUUID(),callbackId:id,phone:'+19999999999'};
  const call=await service.startCall(9,body);assert.equal(call.phone,phone);assert.equal(call.request_id,-5);
  assert.equal((await service.startCall(9,body)).id,call.id,'Callback retry must not redial');
  await service.stopOwned(9,{owner,sessionId:audio.id});
  const message=(await task(id)).message_id;
  process.env.WHATSAPP_PHONE_NUMBER_ID='123456';process.env.WHATSAPP_APP_SECRET='test-only-secret';
  const event=status=>({entry:[{changes:[{value:{metadata:{phone_number_id:'123456'},statuses:[{id:message,status}]}}]}]});
  await worker.delivery(event('read'));await worker.delivery(event('delivered'));await worker.delivery(event('sent'));
  assert.equal((await task(id)).whatsapp_status,'read','Out-of-order delivery cannot regress');
  await worker.delivery({entry:[{changes:[{value:{metadata:{phone_number_id:'123456'},messages:[{type:'text',from:phone,text:{body:'STOP'},id:'stop-1'}]}}]}]});
  assert.equal(Number((await q('SELECT opted_in FROM hans_calling_whatsapp_consent WHERE phone=?',[phone]))[0].opted_in),0);
  const raw=Buffer.from(JSON.stringify(event('read')));
  const signature='sha256='+createHmac('sha256',process.env.WHATSAPP_APP_SECRET).update(raw).digest('hex');
  assert.ok(validWhatsAppSignature(raw,signature));assert.ok(!validWhatsAppSignature(Buffer.from('{}'),signature));
  const signedBody={object:'whatsapp_business_account',...event('read')};
  const signedHeader='sha256='+createHmac('sha256',process.env.WHATSAPP_APP_SECRET).update(JSON.stringify(signedBody)).digest('hex');
  assert.equal((await request('/webhooks/whatsapp',{body:signedBody,whatsappSignature:signedHeader,origin:false})).res.status,200);
  assert.equal((await request('/webhooks/whatsapp',{body:event('sent')})).res.status,403);
  for(let i=0;i<101;i++)await seed('+919777'+String(i).padStart(6,'0'));
  const behindBacklog=await seed('+919888880099');
  await worker.consent('+919888880099',true,'Recorded consent after backlog',7);
  for(let i=0;i<3;i++)await worker.sweep();
  assert.equal((await task(behindBacklog)).whatsapp_status,'sent','Blocked tasks must not starve eligible calls beyond the first page');
  console.log('PASS: IVR missed-call processing, consent, concurrent workers, cooldown, ambiguous sends, late answers, callback ownership, fallback assignment, recovery, authoritative callback dialling, delivery order and signed WhatsApp callbacks.');
}
