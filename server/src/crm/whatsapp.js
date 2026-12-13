import { createHmac, timingSafeEqual } from 'node:crypto';

export function whatsappConfigured() {
  return process.env.IVR_WHATSAPP_ENABLED === 'true'
    && ['WHATSAPP_PHONE_NUMBER_ID','WHATSAPP_ACCESS_TOKEN','WHATSAPP_GRAPH_VERSION',
      ...(process.env.WHATSAPP_EVENT_SOURCE==='crm_bot'?[]:['WHATSAPP_TEMPLATE_NAME'])]
      .every(key => process.env[key]?.trim());
}

export function validWhatsAppSignature(raw, signature) {
  if (!process.env.WHATSAPP_APP_SECRET || !Buffer.isBuffer(raw) || typeof signature !== 'string') return false;
  const expected = Buffer.from('sha256=' + createHmac('sha256',process.env.WHATSAPP_APP_SECRET).update(raw).digest('hex'));
  const supplied = Buffer.from(signature);
  return supplied.length === expected.length && timingSafeEqual(supplied,expected);
}

// A network timeout or 5xx can follow acceptance. Never automatically retry an ambiguous send.
export async function sendWhatsAppTemplate(phone) {
  if(!process.env.WHATSAPP_TEMPLATE_NAME?.trim())throw Object.assign(new Error('WhatsApp template is missing.'),{definite:true,code:'configuration'});
  return sendWhatsAppPayload({messaging_product:'whatsapp',to:phone.replace(/^\+/,''),type:'template',
    template:{name:process.env.WHATSAPP_TEMPLATE_NAME,language:{code:process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'en'},
      ...(process.env.WHATSAPP_BUSINESS_NAME ? {components:[{type:'body',parameters:[{type:'text',text:process.env.WHATSAPP_BUSINESS_NAME}]}]} : {})}});
}

export async function sendWhatsAppPayload(payload) {
  const id = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const version = process.env.WHATSAPP_GRAPH_VERSION?.trim();
  if (!whatsappConfigured() || !/^\d+$/.test(id) || !/^v\d+\.\d+$/.test(version))
    throw Object.assign(new Error('WhatsApp configuration is incomplete.'),{definite:true,code:'configuration'});
  const response = await fetch(`https://graph.facebook.com/${version}/${id}/messages`,{
    method:'POST',headers:{Authorization:'Bearer '+process.env.WHATSAPP_ACCESS_TOKEN,'Content-Type':'application/json'},
    body:JSON.stringify(payload),
    signal:AbortSignal.timeout(20000),redirect:'error',
  });
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw Object.assign(new Error('WhatsApp provider rejected the message.'),{
    definite:response.status>=400 && response.status<500,code:String(data.error?.code || response.status).slice(0,64),
  });
  const messageId = data.messages?.[0]?.id;
  if (typeof messageId !== 'string' || messageId.length>255) throw new Error('WhatsApp acceptance is uncertain.');
  return messageId;
}
