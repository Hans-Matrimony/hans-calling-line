'use client';
import { useEffect, useState } from 'react';
import { api, post } from '../lib/api';
import { Phone, Refresh } from './icons';
import { formatCrmDate } from '../lib/crmDates';

type Call={call_uuid:string;from_number:string;to_number:string;tse_name:string|null;crm_user_id:number|null;status:string;
  created_at:string;answered_at:string|null;ended_at:string|null;bill_seconds:number|null;
  callback_status:string|null;whatsapp_status:string|null;error_code:string|null;opted_in:number|null};
const date=(value:string)=>formatCrmDate(value);
export default function InboundCalls({admin,ready}:{admin:boolean;ready:boolean}) {
  const [calls,setCalls]=useState<Call[]>([]),[page,setPage]=useState(0),[refresh,setRefresh]=useState(0);
  const [error,setError]=useState(''),[loading,setLoading]=useState(true),[busy,setBusy]=useState(''),[enabled,setEnabled]=useState(false);
  const [agents,setAgents]=useState<{id:number;name:string}[]>([]);
  useEffect(()=>{
    let live=true;
    const load=async()=>{try {
      const result=await api<{calls:Call[];agents:{id:number;name:string}[];whatsappEnabled:boolean}>('/api/ivr/inbound?page='+page);
      if(live){setCalls(result.calls);setAgents(result.agents);setEnabled(result.whatsappEnabled);setError('');}
    }catch(e){if(live)setError((e as Error).message);}finally{if(live)setLoading(false);}};
    setLoading(true);load();const timer=setInterval(load,10000);
    return()=>{live=false;clearInterval(timer);};
  },[page,refresh]);
  async function action(row:Call,operation:string,body:unknown) {
    setBusy(row.call_uuid);try{await post('/api/ivr/callbacks/'+encodeURIComponent(row.call_uuid)+'/'+operation,body);setRefresh(n=>n+1);}
    catch(e){setError((e as Error).message);}finally{setBusy('');}
  }
  function consent(row:Call,optedIn:boolean) {
    const evidence=window.prompt(optedIn?'Enter the consent source and evidence, e.g. recorded IVR permission or a dated customer request. A missed call alone is not consent.':'Record the source of this customer’s opt-out:');
    if(evidence!==null)void action(row,'consent',{optedIn,evidence});
  }
  const labels:Record<string,string>={queued:'Queued',awaiting_consent:'Consent needed',not_configured:'Not configured',cooldown:'Already acknowledged',sending:'Sending',sent:'Sent',delivered:'Delivered',read:'Read',failed:'Failed',unknown:'Check provider',cancelled:'Cancelled',expired:'Expired',needs_review:'Call outcome needs review'};
  return <section className="panel crm-report-panel ivr-calls" aria-label="Incoming calls and callbacks">
    <div className="panel-head"><div><h2 className="crm-panel-title">Incoming calls & callbacks</h2><p className="crm-caption">Missed calls appear after final call processing. Incoming calls ring the configured staff mobile.</p></div><button className="btn" disabled={loading} onClick={()=>setRefresh(n=>n+1)}><Refresh/>Refresh</button></div>
    {!enabled&&<p className="crm-caption">Automatic WhatsApp acknowledgement is awaiting server configuration. Callback tracking remains available.</p>}
    {error&&<p className="crm-error" role="alert">{error}</p>}
    {!!calls.length&&<div className="ad-scroll"><table className="ad-tbl crm-table"><thead><tr><th>Date (IST)</th><th>Customer</th>{admin&&<th>Assigned to</th>}<th>Call result</th><th>WhatsApp</th><th>Callback</th><th>Actions</th></tr></thead><tbody>
      {calls.map(row=>{
        const answered=Boolean(row.answered_at)||Number(row.bill_seconds)>0;
        return <tr key={row.call_uuid}><td data-label="Date (IST)" className="crm-date">{date(row.created_at)}</td><td data-label="Customer" className="mono">{row.from_number}</td>{admin&&<td data-label="Assigned to"><span className="crm-table-text" title={row.tse_name||undefined}>{row.tse_name || 'Unassigned / fallback'}</span></td>}
          <td data-label="Call result">{answered?'Answered':row.ended_at?'Missed':'Ringing'}</td><td data-label="WhatsApp">{row.whatsapp_status?labels[row.whatsapp_status] || row.whatsapp_status:'—'}{row.error_code&&<details className="crm-diagnostic"><summary>Error details</summary><p>{row.error_code}</p></details>}</td>
          <td data-label="Callback">{row.callback_status==='done'?'Completed':row.callback_status==='open'?'Pending':answered?'—':'Processing'}</td><td data-label="Actions"><div className="crm-actions">
            {row.callback_status==='open'&&<>{!admin&&<button className="btn btn-blue" disabled={!ready || busy===row.call_uuid} onClick={()=>window.HansCalling?.call({requestId:0,name:'Missed call callback',phone:row.from_number,leadType:-1,callbackId:row.call_uuid})}><Phone/>Call back</button>}
              {admin&&<select aria-label={'Assign callback for '+row.from_number} value={row.crm_user_id || ''} disabled={busy===row.call_uuid} onChange={event=>void action(row,'assign',{userId:Number(event.target.value)})}><option value="" disabled>Assign TSE</option>{agents.map(agent=><option key={agent.id} value={agent.id}>{agent.name}</option>)}</select>}
              <button className="btn btn-mini" disabled={busy===row.call_uuid} onClick={()=>void action(row,'resolve',{})}>Mark done</button>
              <button className="btn btn-mini" disabled={busy===row.call_uuid} onClick={()=>consent(row,!Number(row.opted_in))}>{Number(row.opted_in)?'Record opt-out':'Record consent'}</button></>}
          </div></td></tr>;
      })}
    </tbody></table></div>}
    {!calls.length&&<div className="crm-empty"><Phone/><strong>{loading?'Loading incoming calls…':'No incoming calls yet'}</strong><span>Calls to your connected IVR number will appear here.</span></div>}
    <div className="ad-tfoot"><span>Page {page+1}</span><div className="crm-actions"><button className="btn" disabled={page===0 || loading} onClick={()=>setPage(n=>n-1)}>Previous</button><button className="btn" disabled={calls.length<100 || loading} onClick={()=>setPage(n=>n+1)}>Next</button></div></div>
  </section>;
}
