import test from 'node:test';
import assert from 'node:assert/strict';
import { sendWhatsAppTemplate, sendWhatsAppPayload, whatsappConfigured } from '../src/crm/whatsapp.js';

test('official template payload; definite rejection versus uncertain acceptance',async()=>{
  const savedFetch=globalThis.fetch;
  const keys=['IVR_WHATSAPP_ENABLED','WHATSAPP_GRAPH_VERSION','WHATSAPP_PHONE_NUMBER_ID','WHATSAPP_ACCESS_TOKEN','WHATSAPP_TEMPLATE_NAME','WHATSAPP_BUSINESS_NAME'];
  const saved=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
  Object.assign(process.env,{IVR_WHATSAPP_ENABLED:'true',WHATSAPP_GRAPH_VERSION:'v99.0',WHATSAPP_PHONE_NUMBER_ID:'123456',
    WHATSAPP_ACCESS_TOKEN:'test-only-token',WHATSAPP_TEMPLATE_NAME:'missed_call',WHATSAPP_BUSINESS_NAME:'Test Business'});
  try {
    globalThis.fetch=async(url,options)=>{
      assert.equal(url,'https://graph.facebook.com/v99.0/123456/messages');
      const body=JSON.parse(options.body);
      assert.equal(body.to,'919888880001');assert.equal(body.type,'template');
      assert.equal(body.template.name,'missed_call');
      assert.equal(body.template.components[0].parameters[0].text,'Test Business');
      return Response.json({messages:[{id:'wamid.test'}]});
    };
    assert.equal(await sendWhatsAppTemplate('+919888880001'),'wamid.test');
    globalThis.fetch=async()=>Response.json({error:{code:131026}},{status:400});
    await assert.rejects(sendWhatsAppTemplate('+919888880001'),error=>error.definite && error.code==='131026');
    globalThis.fetch=async()=>Response.json({error:{}},{status:503});
    await assert.rejects(sendWhatsAppTemplate('+919888880001'),error=>!error.definite);
    globalThis.fetch=async()=>{throw new Error('timeout');};
    await assert.rejects(sendWhatsAppTemplate('+919888880001'),error=>!error.definite);
  } finally {
    globalThis.fetch=savedFetch;
    for(const key of keys)if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];
  }
});

test('existing CRM inbox can send an in-window text acknowledgement without a template',async()=>{
  const savedFetch=globalThis.fetch;
  const keys=['IVR_WHATSAPP_ENABLED','WHATSAPP_GRAPH_VERSION','WHATSAPP_PHONE_NUMBER_ID','WHATSAPP_ACCESS_TOKEN','WHATSAPP_TEMPLATE_NAME','WHATSAPP_EVENT_SOURCE'];
  const saved=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
  Object.assign(process.env,{IVR_WHATSAPP_ENABLED:'true',WHATSAPP_GRAPH_VERSION:'v99.0',WHATSAPP_PHONE_NUMBER_ID:'123456',WHATSAPP_ACCESS_TOKEN:'test-only-token',WHATSAPP_EVENT_SOURCE:'crm_bot'});
  delete process.env.WHATSAPP_TEMPLATE_NAME;
  try {
    assert.ok(whatsappConfigured());
    const payload={messaging_product:'whatsapp',to:'919888880001',type:'text',text:{body:'We will call you back shortly.',preview_url:false},biz_opaque_callback_data:'test-request'};
    globalThis.fetch=async(_url,options)=>{assert.deepEqual(JSON.parse(options.body),payload);return Response.json({messages:[{id:'wamid.text'}]});};
    assert.equal(await sendWhatsAppPayload(payload),'wamid.text');
    await assert.rejects(sendWhatsAppTemplate('+919888880001'),error=>error.definite&&error.code==='configuration');
  } finally {globalThis.fetch=savedFetch;for(const key of keys)if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}
});
