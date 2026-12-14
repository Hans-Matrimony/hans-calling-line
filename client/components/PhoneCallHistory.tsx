'use client';
import { useState } from 'react';
import { Phone, PhoneOff, User, Play, ChevronDown, Calendar } from './icons';
import { API } from '../lib/api';
import { parseCrmDate, formatCrmDate } from '../lib/crmDates';

export type HistoryCall = {id:string;lead_name:string;phone:string;status:string;created_at:string;answered_at:string|null;ended_at:string|null;bill_seconds:number|null;recording_id:string|null;hangup_cause:string|null};
const instant=parseCrmDate;
const day=(value:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(value);
const clock=(value:string)=>instant(value)?formatCrmDate(value,{hour:'numeric',minute:'2-digit'}):'—';
const fullDate=(value:string)=>formatCrmDate(value,{dateStyle:'medium',timeStyle:'short'});
const duration=(call:HistoryCall)=>{
  const answered=instant(call.answered_at),ended=instant(call.ended_at);
  const seconds=call.bill_seconds ?? (answered&&ended?Math.max(0,Math.floor((ended.getTime()-answered.getTime())/1000)):null);
  if(seconds===null)return call.ended_at?'Duration pending':'In progress';
  return seconds>=3600?Math.floor(seconds/3600)+'h '+Math.floor(seconds%3600/60)+'m':seconds>=60?Math.floor(seconds/60)+'m '+seconds%60+'s':seconds+'s';
};
const result=(call:HistoryCall)=>{
  if(!call.ended_at)return call.answered_at?'Connected':call.status==='ringing'?'Ringing':'Connecting';
  if(call.answered_at)return 'Outgoing · '+duration(call);
  const cause=String(call.hangup_cause || '').toLowerCase();
  if(cause.includes('busy'))return 'Busy';
  if(cause.includes('cancel'))return 'Cancelled';
  if(cause.includes('no_answer')||cause.includes('no answer'))return 'Not answered';
  return call.status==='failed'?'Call failed':'Not answered';
};
const mobile=(phone:string)=>{
  const digits=phone.replace(/\D/g,'');
  const value=digits.length===12&&digits.startsWith('91')?digits.slice(2):digits;
  return /^[6-9]\d{9}$/.test(value)?value:null;
};

export default function PhoneCallHistory({calls,total,loading,ready,callActive,preview=false,page,onPage,onViewAll,onRedial,onRecording,onFilter,filtersOpen=false}:{
  calls:HistoryCall[];total:number;loading:boolean;ready:boolean;callActive:boolean;preview?:boolean;page:number;
  onPage:(page:number)=>void;onViewAll:()=>void;onRedial:(call:HistoryCall,mobile:string)=>void;onRecording:(call:HistoryCall)=>void;
  onFilter?:()=>void;filtersOpen?:boolean;
}) {
  const [expanded,setExpanded]=useState<string|null>(null);
  const today=day(new Date()),yesterday=day(new Date(Date.now()-86400000));
  const groups=new Map<string,HistoryCall[]>();
  for(const call of (preview?calls.slice(0,6):calls)) {
    const date=instant(call.created_at),key=date?day(date):'unavailable';
    const label=!date?'Date unavailable':key===today?'Today':key===yesterday?'Yesterday':new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',weekday:'long',day:'numeric',month:'short',year:'numeric'}).format(date);
    groups.set(label,[...(groups.get(label)||[]),call]);
  }
  return <section className="ph-history" aria-label="Call history">
    <div className="ph-title"><div><h2>{preview?'Recent calls':'Recents'}</h2><p>{total.toLocaleString('en-IN')} outgoing {total===1?'call':'calls'}{loading?' · Updating…':''}</p></div>{preview?<button type="button" className="btn btn-mini" onClick={onViewAll}>View all calls</button>:onFilter&&<button type="button" className={'btn btn-mini ph-filter'+(filtersOpen?' on':'')} aria-expanded={filtersOpen} aria-controls="history-filters" onClick={onFilter}><Calendar/>Filter</button>}</div>
    {!calls.length&&<div className="crm-empty"><Phone/><strong>{loading?'Loading calls…':'No calls in this period'}</strong><span>Your IVR calls will appear here.</span></div>}
    {[...groups].map(([label,rows])=><div className="ph-day" key={label}><h3>{label}</h3><ul>{rows.map(call=>{
      const number=mobile(call.phone),unanswered=Boolean(call.ended_at&&!call.answered_at),open=expanded===call.id;
      const name=call.lead_name&&!/^(Outgoing call|Manual call|Requested lead)$/i.test(call.lead_name)?call.lead_name:call.phone;
      return <li className={'ph-entry'+(unanswered?' ph-unanswered':'')} key={call.id}>
        <div className="ph-row"><span className="ph-avatar" aria-hidden="true">{name!==call.phone?name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join('').toUpperCase():<User/>}</span>
          <button type="button" className="ph-summary" aria-label={'Call details for '+call.phone} aria-expanded={open} aria-controls={'call-detail-'+call.id} onClick={()=>setExpanded(open?null:call.id)}>
            <strong title={name}>{name}</strong><span className="ph-result">{unanswered?<PhoneOff/>:<Phone/>}{result(call)}</span>{name!==call.phone&&<span className="ph-number">{call.phone}</span>}
          </button>
          <div className="ph-right"><time dateTime={instant(call.created_at)?.toISOString()}>{clock(call.created_at)}</time><button type="button" className="ph-redial" aria-label={'Call '+call.phone} title="Call again" disabled={!number||!ready||callActive} onClick={()=>number&&onRedial(call,number)}><Phone/></button></div>
          <button type="button" className="ph-expand" aria-label={(open?'Hide':'Show')+' call details for '+call.phone} aria-expanded={open} onClick={()=>setExpanded(open?null:call.id)}><ChevronDown/></button>
        </div>
        {open&&<div className="ph-detail" id={'call-detail-'+call.id}>
          <dl>{name!==call.phone&&<div><dt>Name</dt><dd>{name}</dd></div>}<div><dt>Number</dt><dd>{call.phone}</dd></div><div><dt>Called at</dt><dd>{fullDate(call.created_at)} IST</dd></div><div><dt>Result</dt><dd>{result(call)}</dd></div>{call.answered_at&&<div><dt>Duration</dt><dd>{duration(call)}</dd></div>}</dl>
          {call.recording_id?<a className="btn btn-mini" href={API+'/api/crm-recordings/'+call.id} aria-label={'Play recording for '+(call.lead_name||call.phone)} onClick={event=>{event.preventDefault();onRecording(call);}}><Play/>Play recording</a>:<p className="crm-caption">{call.ended_at?'Recording unavailable':'Recording pending'}</p>}
        </div>}
      </li>;
    })}</ul></div>)}
    {!preview&&<div className="ph-pagination"><span>Page {page+1}</span><div className="crm-actions"><button className="btn btn-mini" disabled={page===0||loading} onClick={()=>onPage(page-1)}>Previous</button><button className="btn btn-mini" disabled={calls.length<100||loading} onClick={()=>onPage(page+1)}>Next</button></div></div>}
  </section>;
}
