import assert from 'node:assert/strict';

export async function testEazybeSessions(store, base, request, cookie, adminCookie) {
  const q=store.query;
  const usersBefore=JSON.stringify(await q('SELECT * FROM users ORDER BY id'));
  const key='e'.repeat(40);process.env.EAZYBE_BRIDGE_TOKEN=key;
  const issue=(body,credential=key)=>fetch(base+'/api/integrations/eazybe/session',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential},body:JSON.stringify(body),redirect:'manual',
  });
  const consume=ticket=>fetch(base+'/integrations/eazybe/session',{
    method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:'null','Sec-Fetch-Site':'none'},body:new URLSearchParams({ticket}),redirect:'manual',
  });
  const body={workspaceId:101,verifiedMobile:'+91 98765 43210'};
  assert.equal((await fetch(base+'/api/integrations/eazybe/whatsapp')).status,401);
  const readiness=await fetch(base+'/api/integrations/eazybe/whatsapp',{headers:{Authorization:'Bearer '+key}});
  assert.equal(readiness.status,200);assert.equal((await readiness.json()).schemaReady,true);
  assert.equal((await issue(body,'wrong')).status,401);
  assert.equal((await issue(body,process.env.CRM_QUEUE_TOKEN)).status,401,'existing CRM token cannot mint app sessions');
  assert.equal((await issue({...body,workspaceId:'101'})).status,422);
  const created=await issue({...body,crmUserId:8});assert.equal(created.status,200);
  assert.equal(created.headers.get('cache-control'),'no-store');
  const {ticket}=await created.json();assert.match(ticket,/^[a-f0-9]{64}$/);
  const foreign=await fetch(base+'/integrations/eazybe/session',{
    method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:'https://evil.example','Sec-Fetch-Site':'cross-site'},
    body:new URLSearchParams({ticket}),redirect:'manual',
  });
  assert.equal(foreign.status,403,'foreign browser cannot force an app login');
  assert.equal((await q('SELECT token_hash FROM hans_calling_eazybe_tickets')).some(row=>row.token_hash===ticket),false);
  const sessions=await Promise.all([consume(ticket),consume(ticket)]);
  assert.deepEqual(sessions.map(row=>row.status).sort(),[303,401],'ticket has exactly one successful exchange');
  const appCookie=sessions.find(row=>row.status===303).headers.get('set-cookie').split(';')[0];
  assert.equal(JSON.parse((await request('/api/me',{cookie:appCookie})).data).id,7,'mobile mapping ignores arbitrary client TSE id');
  assert.equal((await request('/api/calling/leads',{cookie:appCookie})).res.status,200,'app session opens the existing dialer APIs');
  assert.equal((await request('/api/me',{cookie:adminCookie})).res.status,200,'existing admin cookie still works');
  assert.equal((await request('/api/calling/leads',{cookie:adminCookie})).res.status,403,'admin role has not been changed');
  assert.equal((await request('/api/calling/leads',{cookie})).res.status,200,'existing TSE login still works');
  assert.equal((await request('/api/integrations/crm/state',{bridge:true,origin:false})).res.status,200,'existing CRM server bridge still works');
  const expired=await (await issue(body)).json();
  await q('UPDATE hans_calling_eazybe_tickets SET expires_at=DATE_SUB(UTC_TIMESTAMP(3),INTERVAL 1 SECOND)');
  assert.equal((await consume(expired.ticket)).status,401);
  for(const number of ['09876543210','919876543210','00919876543210']) {
    const response=await issue({...body,verifiedMobile:number});assert.equal(response.status,200);
  }
  await q("INSERT INTO users(id,name,email,password,mobile,role,active_status) VALUES(900001,'Duplicate','duplicate@test.invalid','unused','+91 98765 43210',5,1)");
  assert.equal((await issue(body)).status,409,'duplicate mobile requires explicit mapping');
  await q('INSERT INTO hans_calling_eazybe_mappings(workspace_id,crm_user_id) VALUES(101,8)');
  const mapped=await issue({...body,verifiedMobile:null});assert.equal(mapped.status,200);
  const mappedSession=await consume((await mapped.json()).ticket);
  const mappedCookie=mappedSession.headers.get('set-cookie').split(';')[0];
  assert.equal(JSON.parse((await request('/api/me',{cookie:mappedCookie})).data).id,8,'explicit mapping takes priority even without mobile');
  await q('UPDATE users SET active_status=0 WHERE id=8');
  assert.equal((await issue(body)).status,403,'inactive explicit mapping must not fall back to another TSE');
  await q('UPDATE users SET active_status=1 WHERE id=8');
  const deactivated=(await (await issue(body)).json()).ticket;
  await q('UPDATE users SET active_status=0 WHERE id=8');
  assert.equal((await consume(deactivated)).status,403,'TSE revalidated at exchange');
  await q('UPDATE users SET active_status=1 WHERE id=8');
  await q('DELETE FROM users WHERE id=900001');await q('DELETE FROM hans_calling_eazybe_mappings WHERE workspace_id=101');
  assert.equal((await issue({...body,verifiedMobile:null})).status,422);
  assert.equal((await issue({...body,verifiedMobile:'+918000000001'})).status,404);
  delete process.env.EAZYBE_BRIDGE_TOKEN;
  assert.equal((await issue(body)).status,503);
  assert.equal((await request('/api/integrations/crm/state',{bridge:true,origin:false})).res.status,200,'unconfigured app bridge cannot disable CRM');
  assert.equal(JSON.stringify(await q('SELECT * FROM users ORDER BY id')),usersBefore,'CRM user records preserved');
  console.log('PASS: Eazybe explicit/mobile mapping, isolated credentials, replay/expiry/active checks and existing CRM logins/bridge.');
}
