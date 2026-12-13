import assert from 'node:assert/strict';
import {createCallingService} from '../src/crm/service.js';

export async function testRecordingRecovery(store,service,callId,provider) {
  const q=store.query;
  const [call]=await q('SELECT * FROM hans_calling_calls WHERE id=?',[callId]);
  await assert.rejects(service.event('recording','call',callId,{call_uuid:'wrong-provider-call',recording_id:'wrong-recording'}),e=>e.status===409);
  await service.event('recording','call',callId,{call_uuid:call.call_uuid,recording_id:'recording-lowercase'});
  assert.equal((await q('SELECT recording_id FROM hans_calling_calls WHERE id=?',[callId]))[0].recording_id,'recording-lowercase');
  await q('UPDATE hans_calling_calls SET recording_id=NULL,recording_started=1 WHERE id=?',[callId]);
  let matching=false;
  const recovery=createCallingService(store,async(path,...args)=>{
    if(path.startsWith('Recording/?')) {
      const query=new URLSearchParams(path.split('?')[1]);assert.equal(query.get('call_uuid'),call.call_uuid);
      return {objects:[{call_uuid:'another-customer-call',recording_id:'never-link-this'},...(matching?[{call_uuid:call.call_uuid,recording_id:'recovered-recording'}]:[])]};
    }
    return provider(path,...args);
  });
  await recovery.sweep();assert.equal((await q('SELECT recording_id FROM hans_calling_calls WHERE id=?',[callId]))[0].recording_id,null,'never link another call recording');
  matching=true;await recovery.sweep();
  assert.equal((await q('SELECT recording_id FROM hans_calling_calls WHERE id=?',[callId]))[0].recording_id,'recovered-recording');
  const [after]=await q('SELECT crm_user_id,request_id,status,ended_at FROM hans_calling_calls WHERE id=?',[callId]);
  assert.equal(after.crm_user_id,call.crm_user_id);assert.equal(after.request_id,call.request_id);assert.equal(after.status,call.status);assert.equal(after.ended_at,call.ended_at);
  console.log('PASS: lowercase recording callbacks, provider-call identity checks and missing recording metadata recovery without changing call ownership/outcome.');
}
