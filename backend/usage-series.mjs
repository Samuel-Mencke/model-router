import {calculateCostMicros,pricingCatalog} from './pricing.mjs';

const PERIODS=Object.freeze({
 live:{stepSeconds:1,buckets:60,label:'60 seconds'},
 hour:{stepSeconds:60,buckets:60,label:'1 hour'},
 day:{stepSeconds:900,buckets:96,label:'24 hours'},
 week:{stepSeconds:3600,buckets:168,label:'7 days'},
 fortnight:{stepSeconds:3600,buckets:336,label:'14 days'},
 all:{stepSeconds:null,buckets:null,label:'All time'}
});

const ALL_STEPS=[60,300,900,1800,3600,7200,10800,21600,43200,86400,172800,604800,2592000];
const historyCache=new Map();
function parseWindow(db,search){
 const range=search.get('range')||'hour';
 const config=PERIODS[range];
 if(!config)throw new Error('Invalid usage range');
 const raw=search.get('keys')||'all';
 let keyIds=null;
 if(raw==='none')keyIds=[];
 else if(raw!=='all'){
  if(!/^\d+(?:,\d+)*$/.test(raw)||raw.length>350)throw new Error('Invalid key filter');
  keyIds=Array.from(new Set(raw.split(',').map(Number)));
  if(keyIds.length>80||keyIds.some(id=>!Number.isSafeInteger(id)||id<1))throw new Error('Invalid key filter');
 }
 const now=Date.now();
 const condition=keyIds===null?'':keyIds.length?' AND key_id IN ('+keyIds.map(()=>'?').join(',')+')':' AND 1=0';
 const args=keyIds||[];
 let stepSeconds=config.stepSeconds;
 let firstSeen=null;
 if(range==='all'){
  firstSeen=db.prepare('SELECT MIN(created) as first_seen FROM usage WHERE 1=1'+condition).get(...args)?.first_seen??null;
  // Use 60–130 points at most, regardless of whether the history spans days or years.
  const span=Math.max(now-(firstSeen??now-86400000),3600000);
  stepSeconds=ALL_STEPS.find(step=>span/(step*1000)<=120)||
    Math.ceil(span/(120*86400000))*86400;
 }
 const stepMs=stepSeconds*1000;
 const endBucket=Math.floor(now/stepMs);
 const firstBucket=range==='all'
  ?Math.floor((firstSeen??(now-86400000))/stepMs)
  :endBucket-config.buckets+1;
 const sinceMs=firstBucket*stepMs;
 return {range,config,now,stepSeconds,stepMs,endBucket,firstBucket,sinceMs,condition,args,selectedKeys:keyIds};
}
function keys(db){
 const active=db.prepare('SELECT id,label,active,last_request_started,last_used FROM keys ORDER BY id ASC').all().map(x=>({...x,active:!!x.active}));
 const deleted=db.prepare("SELECT u.key_id AS id,'Gelöschter Key #' || u.key_id AS label,0 AS active,"+
  "NULL AS last_request_started,MAX(u.created) AS last_used FROM usage u LEFT JOIN keys k ON u.key_id=k.id "+
  "WHERE k.id IS NULL AND u.key_id IS NOT NULL GROUP BY u.key_id").all();
 return [...active,...deleted].sort((a,b)=>a.id-b.id);
}
function rows(db,win){
 const raw=db.prepare(
  'SELECT CAST(created / ? AS INTEGER) bucket,key_id,upstream,COUNT(*) requests,'+
  'COALESCE(SUM(input_tokens),0) input_tokens,COALESCE(SUM(output_tokens),0) output_tokens,'+
  'SUM(CASE WHEN status>=500 THEN 1 ELSE 0 END) failures,'+
  'SUM(CASE WHEN status=499 THEN 1 ELSE 0 END) cancelled,'+
  'SUM(CASE WHEN status=200 THEN ms ELSE 0 END) successful_duration,'+
  'SUM(CASE WHEN status=200 THEN 1 ELSE 0 END) successes,'+
  'SUM(CASE WHEN status=200 THEN input_tokens ELSE 0 END) billable_input_tokens,'+
  'SUM(CASE WHEN status=200 THEN output_tokens ELSE 0 END) billable_output_tokens,'+
  'SUM(CASE WHEN status=200 THEN cached_input_tokens ELSE 0 END) billable_cached_input_tokens,'+
  'SUM(CASE WHEN status=200 AND cache_reported=0 THEN 1 ELSE 0 END) unknown_cache_requests '+
  'FROM usage WHERE created>=?'+win.condition+' GROUP BY bucket,key_id,upstream ORDER BY bucket ASC'
 ).all(win.stepMs,win.sinceMs,...win.args);
 const groups=new Map(),byModel=new Map();
 for(const x of raw){
  const costMicros=calculateCostMicros({
   upstream:x.upstream,input_tokens:x.billable_input_tokens,
   output_tokens:x.billable_output_tokens,cached_input_tokens:x.billable_cached_input_tokens,status:200
  });
  const id=x.bucket+':'+x.key_id;
  if(!groups.has(id))groups.set(id,{
   bucket:x.bucket,key_id:x.key_id,requests:0,input_tokens:0,output_tokens:0,
   failures:0,cancelled:0,successful_duration:0,successes:0,
   cached_input_tokens:0,unknown_cache_requests:0,cost_micro:0
  });
  const y=groups.get(id);
  for(const field of ['requests','input_tokens','output_tokens','failures','cancelled','successful_duration','successes'])
   y[field]+=x[field]||0;
  y.cached_input_tokens+=x.billable_cached_input_tokens||0;
  y.unknown_cache_requests+=x.unknown_cache_requests||0;
  y.cost_micro+=costMicros;
  if(!byModel.has(x.upstream))byModel.set(x.upstream,{
   upstream:x.upstream,requests:0,input_tokens:0,output_tokens:0,cached_input_tokens:0,cost_micro:0
  });
  const model=byModel.get(x.upstream);
  model.requests+=x.requests;
  model.input_tokens+=x.input_tokens;
  model.output_tokens+=x.output_tokens;
  model.cached_input_tokens+=x.billable_cached_input_tokens||0;
  model.cost_micro+=costMicros;
 }
 return {rows:[...groups.values()].map(x=>({...x,cost_usd:x.cost_micro/1e6})),
  by_model:[...byModel.values()].map(x=>({...x,cost_usd:x.cost_micro/1e6,cost_micro:undefined}))};
}
function cachedData(db,win){
 const lastId=db.prepare('SELECT COALESCE(MAX(id),0) AS last_id FROM usage').get().last_id;
 const key=String(win.selectedKeys===null?'all':win.selectedKeys.join(','))+
  ':'+lastId+':'+win.stepMs+':'+win.firstBucket+':'+win.endBucket;
 const cached=historyCache.get(key);
 if(cached&&win.now-cached.created<30000)return cached;
 const data=rows(db,win);
 if(historyCache.size>24)historyCache.clear();
 historyCache.set(key,{created:win.now,...data});
 return data;
}
function allTimeValue(db,win,lastId){
 const key='total:'+(win.selectedKeys===null?'all':win.selectedKeys.join(','))+':'+lastId;
 const cached=historyCache.get(key);
 if(cached&&win.now-cached.created<30000)return cached.value;
 const history=db.prepare('SELECT upstream,SUM(input_tokens) input_tokens,SUM(output_tokens) output_tokens,'+
  'SUM(cached_input_tokens) cached_input_tokens FROM usage WHERE status=200'+win.condition+
  ' GROUP BY upstream').all(...win.args);
 const micro=history.reduce((sum,row)=>sum+calculateCostMicros({...row,status:200}),0);
 const value={cost_usd:micro/1e6};
 if(historyCache.size>24)historyCache.clear();
 historyCache.set(key,{value,created:win.now});
 return value;
}
export function getUsageSeries(db,search,inFlight){
 const win=parseWindow(db,search),results=win.range==='all'?cachedData(db,win):rows(db,win),items=results.rows;
 const summary={requests:0,input_tokens:0,output_tokens:0,failures:0,cancelled:0,successes:0,
  successful_duration:0,cached_input_tokens:0,unknown_cache_requests:0,cost_micro:0,
  in_flight:0,avg_ms:null};
 const perKey=new Map();
 for(const row of items){
  for(const field of ['requests','input_tokens','output_tokens','failures','cancelled','successes',
    'successful_duration','cached_input_tokens','unknown_cache_requests','cost_micro'])
   summary[field]+=row[field]||0;
  if(!perKey.has(row.key_id))perKey.set(row.key_id,{key_id:row.key_id,requests:0,
   input_tokens:0,output_tokens:0,failures:0,cached_input_tokens:0,cost_micro:0});
  const k=perKey.get(row.key_id);
  for(const field of ['requests','input_tokens','output_tokens','failures','cached_input_tokens','cost_micro'])k[field]+=row[field]||0;
 }
 const accepted=win.selectedKeys===null?null:new Set(win.selectedKeys);
 const activeRequests=[...inFlight.values()].filter(x=>accepted===null||accepted.has(x.key_id))
  .map(x=>({key_id:x.key_id,profile:x.profile,protocol:x.protocol,started:x.started,elapsed_ms:Math.max(0,win.now-x.started)}))
  .sort((a,b)=>a.started-b.started);
 summary.in_flight=activeRequests.length;
 const keyActivity=keys(db).filter(k=>accepted===null||accepted.has(k.id))
  .map(k=>({key_id:k.id,label:k.label,active_key:k.active,
   last_started:k.last_request_started||null,last_completed:k.last_used||null,
   in_flight:activeRequests.filter(x=>x.key_id===k.id).length}));
 summary.avg_ms=summary.successes?Math.round(summary.successful_duration/summary.successes):null;
 delete summary.successful_duration;
 summary.cost_usd=summary.cost_micro/1e6;
 delete summary.cost_micro;
 const recent=db.prepare(
  'SELECT id,key_id,profile,upstream,status,input_tokens,output_tokens,cached_input_tokens,cache_reported,ms,created FROM usage '+
  'WHERE created>=?'+win.condition+' ORDER BY created DESC,id DESC LIMIT 100'
 ).all(win.sinceMs,...win.args).map(row=>({...row,cost_usd:calculateCostMicros(row)/1e6}));
 return {
  range:win.range,step_seconds:win.stepSeconds,first_bucket:win.firstBucket,end_bucket:win.endBucket,
  generated_at:win.now,keys:keys(db),selected_keys:win.selectedKeys,summary,
  all_time:win.range==='all'?{cost_usd:summary.cost_usd}:
   allTimeValue(db,win,db.prepare('SELECT COALESCE(MAX(id),0) AS last_id FROM usage').get().last_id),
  rows:items,
  pricing:pricingCatalog(),by_model:results.by_model,key_activity:keyActivity,active_requests:activeRequests,
  by_key:[...perKey.values()].map(k=>({
   key_id:k.key_id,requests:k.requests,input_tokens:k.input_tokens,output_tokens:k.output_tokens,
   failures:k.failures,cached_input_tokens:k.cached_input_tokens,cost_usd:k.cost_micro/1e6
  })),
  recent,more_recent:summary.requests>recent.length
 };
}
export function getUsageRequests(db,search){
 const win=parseWindow(db,search);
 const offsetRaw=search.get('offset')||'0';
 if(!/^\d+$/.test(offsetRaw))throw new Error('Invalid offset');
 const offset=Number(offsetRaw);
 if(!Number.isSafeInteger(offset)||offset>100000)throw new Error('Offset out of range');
 const limit=100;
 const page=db.prepare('SELECT id,key_id,profile,upstream,status,input_tokens,output_tokens,cached_input_tokens,cache_reported,ms,created FROM usage '+
  'WHERE created>=?'+win.condition+' ORDER BY created DESC,id DESC LIMIT ? OFFSET ?')
  .all(win.sinceMs,...win.args,limit,offset)
  .map(row=>({...row,cost_usd:calculateCostMicros(row)/1e6}));
 return {range:win.range,items:page,next_offset:page.length===limit?offset+limit:null};
}
