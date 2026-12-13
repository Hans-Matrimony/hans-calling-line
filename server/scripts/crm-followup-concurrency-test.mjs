import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createFollowupService} from '../src/crm/followups.js';

export async function testCrmDuringFollowup(store,service,providerCalls,request) {
  const q=store.query,phone='+919666660010',inbound=randomUUID();
  const before=JSON.stringify(await q('SELECT * FROM user_request_leads ORDER BY id'));
  await q(`INSERT INTO users(id,name,email,password,mobile,role,active_status)
    SELECT 10,'Concurrent CRM TSE','concurrent@test.invalid',password,'9876543218',5,1 FROM users WHERE id=7`);
  await q(`INSERT INTO hans_calling_inbound_calls(call_uuid,from_number,to_number,crm_user_id,destination,status,ended_at)
    VALUES(?,?,?,10,'+919000000010','ended',DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 60 SECOND))`,[inbound,phone,process.env.FROM_NUMBER_INDIA]);
  let entered,release;
  const sending=new Promise(resolve=>{entered=resolve;});
  const blocked=new Promise(resolve=>{release=resolve;});
  const worker=createFollowupService(store,{configured:()=>true,send:async recipient=>{
    assert.equal(recipient,phone);entered();await blocked;return 'wamid.concurrent-test';
  }});
  await worker.consent(phone,true,'Controlled concurrency test permission',10);
  const sweep=worker.sweep();
  let timer;
  try {
    await Promise.race([sending,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Follow-up worker did not enter mocked send')),10000);})]);
    clearTimeout(timer);
    // Exercise the same authenticated server-to-server API used by Laravel, while a send holds its lock.
    const bridge=async(path,body)=>{
      const result=await request('/api/integrations/crm/'+path,{bridge:true,bridgeUserId:10,origin:false,...(body?{body}:{})});
      assert.equal(result.res.status,200,result.data);return JSON.parse(result.data);
    };
    const check=async()=>{
      const owner=randomUUID();
      await bridge('credentials',{owner});
      const session=await bridge('audio',{owner});
      await service.event('conference','audio',session.id,{CallUUID:'concurrent-audio',ConferenceAction:'enter',ConferenceName:'crm-'+session.id,ConferenceMemberID:'1'});
      const body={owner,sessionId:session.id,key:randomUUID(),manualPhone:'+919555550010'};
      const count=()=>providerCalls.filter(call=>call.path==='Call/' && call.method==='POST').length;
      const initial=count();
      const [first,retry]=await Promise.all([bridge('call',body),bridge('call',body),...Array.from({length:10},()=>bridge('state'))]);
      assert.equal(first.id,retry.id);assert.equal(count(),initial+1,'Concurrent retries place one customer call');
      await service.event('answer','call',first.id,{CallUUID:'concurrent-customer'});
      const state=await bridge('state');assert.ok(state.call.answered_at);
      await bridge('stop',{owner,sessionId:session.id});
      assert.ok((await bridge('state')).call.ended_at);
    };
    await Promise.race([check(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('CRM calling blocked behind a WhatsApp send')),10000);})]);
    clearTimeout(timer);
    assert.equal(before,JSON.stringify(await q('SELECT * FROM user_request_leads ORDER BY id')));
  } finally {clearTimeout(timer);release();await sweep;}
  console.log('PASS: CRM bridge credentials/audio/call/state/stop remain responsive during a blocked WhatsApp send; concurrent retries dial once and CRM lead history is preserved.');
}
