import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {datasetObjects} from './dataset-store.mjs';

const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'});
const day=ms=>dayFormat.format(new Date(ms));
const canonical=x=>typeof x==='string'?x.normalize('NFKC').trim().replace(/\s+/gu,' '):JSON.stringify(x);
function validCall(call, names){
 const f=call?.function;
 if(!f||!names.has(f.name)||typeof f.arguments!=='string')return false;
 try{const a=JSON.parse(f.arguments);return !!a&&typeof a==='object'&&!Array.isArray(a)}catch{return false}
}
export function candidate(o){
 if(o.status!==200||!Array.isArray(o.request?.messages))return null;
 const messages=o.request.messages;
 const last=[...messages].reverse().find(m=>m?.role==='user');
 const prompt=canonical(last?.content);
 if(!prompt||prompt==='[]'||prompt==='null'||prompt==='""')return null;
 const response=o.response?.choices?.[0]?.message||o.response;
 const text=typeof response?.text==='string'?response.text:typeof response?.content==='string'?response.content:'';
 const calls=response?.tools??response?.tool_calls??[];
 if(!Array.isArray(calls)||(!text.trim()&&!calls.length))return null;
 const tools=Array.isArray(o.request.tools)?o.request.tools:[];
 const names=new Set(tools.map(t=>t?.function?.name));
 if(calls.some(t=>!validCall(t,names)))return null;
 if(!calls.length&&/^(?:error:|internal server error|rate limit exceeded|upstream error|invalid tool arguments)\b/i.test(text.trim()))return null;
 const digest=crypto.createHash('sha256').update(prompt).digest('hex');
 return {digest,messages,tools,target:{role:'assistant',content:text||null,...(calls.length?{tool_calls:calls.map(({id,type,function:f})=>({id,type,function:f}))}:{})}};
}
export function summarize(rows, now=Date.now()){
 const seen=new Set(),counts=new Map(),raw=new Map(),selected=[];
 let first=null,total=0,eligible=0;
 for(const line of rows){
  const o=typeof line==='string'?JSON.parse(line):line;
  const d=day(o.created);first??=d;total++;raw.set(d,(raw.get(d)||0)+1);
  const c=candidate(o);if(!c)continue;eligible++;
  if(seen.has(c.digest))continue;
  seen.add(c.digest);counts.set(d,(counts.get(d)||0)+1);selected.push(o.id);
 }
 const today=day(now),days=[];
 if(first){
  const start=Date.parse(first+'T00:00:00Z'),end=Date.parse(today+'T00:00:00Z');
  for(let t=start;t<=end;t+=86400000){
   const date=new Date(t).toISOString().slice(0,10);
   days.push({date,candidates:counts.get(date)||0,samples:raw.get(date)||0});
  }
 }
 const recent=days.filter(d=>d.date!==today&&d.date!==first).slice(-7);
 const sum=(arr,k)=>arr.reduce((s,d)=>s+d[k],0);
 return {selected,stats:{total,eligible_steps:eligible,unique_candidates:seen.size,today_candidates:counts.get(today)||0,today_samples:raw.get(today)||0,
  average_daily:recent.length?sum(recent,'candidates')/recent.length:null,average_daily_samples:recent.length?sum(recent,'samples')/recent.length:null,
  average_days:recent.length,days:days.slice(-30),timezone:'Europe/Berlin',updated_at:new Date(now).toISOString()}};
}
if(process.argv[2]==='stats'||process.argv[2]==='export'){
 const db=new DatabaseSync((process.env.MODEL_ROUTER_DATA_DIR || './data')+'/console.sqlite',{readOnly:true});
 db.exec('PRAGMA busy_timeout=5000');
 try{
  if(process.argv[2]==='stats')console.log(JSON.stringify(summarize(datasetObjects(db)).stats));
  else{
   const seen=new Set();
   for(const o of datasetObjects(db)){
    const c=candidate(o);
    if(!c||seen.has(c.digest))continue;seen.add(c.digest);
    const out=JSON.stringify({messages:[...c.messages,c.target],...(c.tools.length?{tools:c.tools}:{}),metadata:{sample_id:o.id,model:o.model,created:o.created,target_message_index:c.messages.length,quality:'heuristic_candidate'}})+'\n';
    if(!process.stdout.write(out))await new Promise(resolve=>process.stdout.once('drain',resolve));
   }
  }
 }finally{db.close()}
}
