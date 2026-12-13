'use client';
import { useEffect, useRef, useState } from 'react';
import { Delete, Keypad, Phone } from './icons';

const keys=[['1',''],['2','ABC'],['3','DEF'],['4','GHI'],['5','JKL'],['6','MNO'],['7','PQRS'],['8','TUV'],['9','WXYZ'],['*',''],['0','+'],['#','']];
const normalize=(text:string)=>{
  const number=text.replace(/[^\d+*#]/g,'');
  const indian=number.match(/^\+?91([6-9]\d{9})$/);
  return indian?indian[1]:number;
};

export default function PhoneDialer({value,onChange,onDial,ready}:{value:string;onChange:(value:string)=>void;onDial:()=>void;ready:boolean}) {
  const [editing,setEditing]=useState(false);
  const input=useRef<HTMLInputElement>(null);
  const holdTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const held=useRef(false);
  const valid=/^[6-9]\d{9}$/.test(value);
  const stopHold=()=>{if(holdTimer.current)clearTimeout(holdTimer.current);holdTimer.current=null;};
  const startHold=(action?:()=>void)=>{
    stopHold();held.current=false;
    if(action)holdTimer.current=setTimeout(()=>{held.current=true;action();},500);
  };
  useEffect(()=>()=>{if(holdTimer.current)clearTimeout(holdTimer.current);},[]);
  const toggleKeyboard=()=>{
    if(editing){input.current?.blur();setEditing(false);}
    else {
      setEditing(true);
      // Focus during the user's tap so Android can show its keyboard for paste/edit.
      if(input.current){input.current.readOnly=false;input.current.inputMode='tel';input.current.focus();}
    }
  };
  return <section className="phone-dialer" aria-label="Dial a number" data-editing={editing}>
    <form onSubmit={event=>{event.preventDefault();if(ready&&valid){input.current?.blur();onDial();}}}>
      <div className="pd-readout">
        <span className="pd-country">India <span aria-hidden="true">·</span> +91</span>
        <label className="pd-sr-only" htmlFor="customer-mobile">Customer mobile</label>
        <input ref={input} id="customer-mobile" aria-label="Customer mobile" type="tel" inputMode={editing?'tel':'none'} readOnly={!editing} autoComplete="off" enterKeyHint="go" value={value}
          placeholder="Enter number" aria-describedby="dial-number-help"
          onChange={event=>onChange(normalize(event.target.value))}
          onPaste={event=>{event.preventDefault();onChange(normalize(event.clipboardData.getData('text')));}}
          onKeyDown={event=>{
            if(editing)return;
            if(/^[0-9*#+]$/.test(event.key)){event.preventDefault();onChange(normalize(value+event.key));}
            else if(event.key==='Backspace'){event.preventDefault();onChange(value.slice(0,-1));}
          }}/>
        <div className="pd-entry-actions">
          <button type="button" className="pd-type" aria-label={editing?'Show dialpad':'Type or paste number'} onClick={toggleKeyboard}><Keypad/><span>{editing?'Dialpad':'Type / paste'}</span></button>
          <button type="button" className="pd-delete" aria-label="Delete last digit" title="Hold to clear number" disabled={!value}
            onPointerDown={()=>startHold(()=>onChange(''))} onPointerUp={stopHold} onPointerLeave={()=>{stopHold();held.current=false;}} onPointerCancel={()=>{stopHold();held.current=false;}}
            onContextMenu={event=>event.preventDefault()} onClick={()=>{if(!held.current)onChange(value.slice(0,-1));held.current=false;}}><Delete/></button>
        </div>
      </div>
      <div className="pd-keypad" role="group" aria-label="Phone keypad" hidden={editing}>
        {keys.map(([digit,letters])=><button key={digit} type="button" className="pd-key" aria-label={digit==='*'?'Star':digit==='#'?'Hash':digit} title={digit==='0'?'Hold for +':undefined}
          onPointerDown={()=>startHold(digit==='0'?()=>onChange(normalize(value+'+')):undefined)} onPointerUp={stopHold} onPointerLeave={()=>{stopHold();held.current=false;}} onPointerCancel={()=>{stopHold();held.current=false;}}
          onContextMenu={event=>event.preventDefault()} onClick={()=>{if(!held.current)onChange(normalize(value+digit));held.current=false;}}>
          <span className={'pd-digit'+(digit==='*'?' pd-star':'')}>{digit}</span><span className="pd-letters" aria-hidden="true">{letters||'\u00a0'}</span>
        </button>)}
      </div>
      <div className="pd-call-row"><button type="submit" className="pd-call" aria-label="Call" title={ready?'Call':'Loading dialer'} disabled={!ready||!valid}><Phone/></button></div>
      <p id="dial-number-help" className="pd-hint" aria-live="polite">{!ready?'Loading dialer...':value&&!valid&&(/[+*#]/.test(value)||value.length>10)?'Enter a 10-digit Indian mobile number.':'Keep this screen open during your call.'}</p>
    </form>
  </section>;
}
