import { createStore } from './store.js';
import { createCrmApp } from './app.js';
const store=createStore();
const {app,service,followups,inbound}=createCrmApp(store);
await store.query('SELECT id FROM hans_calling_sessions LIMIT 1');
const server=app.listen(Number(process.env.PORT || 3001),()=>console.log('Hans calling: CRM MySQL mode'));
const timer=setInterval(()=>service.sweep().catch(e=>console.error('[crm-worker]',e.code || e.name)),10000);
let following=false;
const followupTimer=setInterval(async ()=>{
  if(following)return;following=true;
  try {await inbound.sweep();await followups.sweep();} catch(e) {console.error('[ivr-followups]',e.code || e.name);} finally {following=false;}
},10000);
followupTimer.unref();
timer.unref();
for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{
  clearInterval(timer);clearInterval(followupTimer); server.close(()=>store.close().then(()=>process.exit(0)));
});
