import http from 'node:http';
import {execFile,spawn} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { startStatusMonitor, getStatus, runChecks } from './status-monitor.mjs';
import {prepare, convert, relayStream} from './protocol-adapters.mjs';
import {initDataset, saveOptedInSample, datasetStats, exportDatasetRows, deleteDataset, scheduleDatasetCleanup} from './dataset-store.mjs';
import {getUsageSeries,getUsageRequests} from './usage-series.mjs';
import {subagentGuidance} from './subagent-policy.mjs';
import {resolveReasoning} from './reasoning.mjs';
import {readJsonBody} from './request-body.mjs';
import {endStreamWithError} from './stream-errors.mjs';
import {initDiagnostics,logFailure,diagnostics,startDiagnosticsCleanup} from './api-diagnostics.mjs';
import {extractCacheUsage,calculateCostMicros,pricingCatalog} from './pricing.mjs';
import {getQuota} from './zai-quota.mjs';

const PORT=Number(process.env.PORT || 10554),HOST='127.0.0.1';
const ROOT=(process.env.MODEL_ROUTER_DATA_DIR || './data');
const PROVIDER='https://api.z.ai/api/paas/v4';
const UPKEY=process.env.ZAI_API_KEY;
if(!UPKEY)throw new Error('ZAI_API_KEY missing');
const admin=JSON.parse(fs.readFileSync(ROOT+'/admin.json','utf8'));
const PROMPT_DIR=ROOT+'/prompts';
fs.mkdirSync(PROMPT_DIR,{recursive:true,mode:0o700});
const db=new DatabaseSync(ROOT+'/console.sqlite');
db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000');
db.exec([
'CREATE TABLE IF NOT EXISTS profiles(id INTEGER PRIMARY KEY, alias TEXT UNIQUE NOT NULL, upstream TEXT NOT NULL, prompt TEXT NOT NULL, enabled INTEGER DEFAULT 1, reasoning TEXT DEFAULT "low", updated INTEGER NOT NULL)',
'CREATE TABLE IF NOT EXISTS keys(id INTEGER PRIMARY KEY, label TEXT NOT NULL, prefix TEXT NOT NULL, digest TEXT UNIQUE NOT NULL, active INTEGER DEFAULT 1, created INTEGER NOT NULL, last_used INTEGER)',
'CREATE TABLE IF NOT EXISTS usage(id INTEGER PRIMARY KEY, key_id INTEGER, profile TEXT, upstream TEXT, status INTEGER, input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0, ms INTEGER, created INTEGER)',
'CREATE INDEX IF NOT EXISTS usage_date ON usage(created)',
'CREATE INDEX IF NOT EXISTS usage_key ON usage(key_id,created)',
'CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, expires INTEGER)'
].join(';'));
initDataset(db);
scheduleDatasetCleanup(db);
initDiagnostics(db);
startDiagnosticsCleanup(db);
const usageCols=db.prepare('PRAGMA table_info(usage)').all().map(x=>x.name);
if(!usageCols.includes('cached_input_tokens'))db.exec('ALTER TABLE usage ADD COLUMN cached_input_tokens INTEGER NOT NULL DEFAULT 0');
if(!usageCols.includes('cache_reported'))db.exec('ALTER TABLE usage ADD COLUMN cache_reported INTEGER NOT NULL DEFAULT 0');
const now=()=>Date.now();
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const validAlias=s=>typeof s==='string'&&s.length>=2&&s.length<=80&&s===s.trim()&&/^[\p{L}\p{N}][\p{L}\p{N}._ -]*$/u.test(s);
const validUp=s=>['glm-5.3','glm-5.3-flash','glm-5.4'].includes(s);
const initialIds=[['glm-5.3','glm-5.3'],['glm-5.4','glm-5.4'],['glm-5.3-flash','glm-5.3-flash'],['glm-5.3-uncensored','glm-5.3'],['glm-5.3-flash-uncensored','glm-5.3-flash']];
if(!db.prepare('SELECT COUNT(*) n FROM profiles').get().n){
 const promptFile=ROOT+'/system-prompt.txt';
 const prompt=fs.existsSync(promptFile)?fs.readFileSync(promptFile,'utf8'):'';
 const q=db.prepare('INSERT INTO profiles(alias,upstream,prompt,reasoning,updated) VALUES(?,?,?,?,?)');
 for(const [alias,upstream] of initialIds)q.run(alias,upstream,prompt,alias.includes('flash')?'low':'medium',now());
}
if(!db.prepare('SELECT COUNT(*) n FROM keys').get().n){
 const old=fs.existsSync(ROOT+'/clients.json')?JSON.parse(fs.readFileSync(ROOT+'/clients.json','utf8')):{clients:{}};
 const q=db.prepare('INSERT INTO keys(label,prefix,digest,created) VALUES(?,?,?,?)');
 for(const [name,v]of Object.entries(old.clients))q.run(name,'sk-'+name.toLowerCase()+'-',v.sha256,now());
}
const attempts=new Map(),minutes=new Map(),inFlight=new Map();
let nextFlightId=0;
startStatusMonitor(db);
const send=(res,status,payload,headers={})=>{if(!res.writableEnded){res.writeHead(status,{
 'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
 'X-Content-Type-Options':'nosniff',
 ...(res.isPublicApi?{'Access-Control-Allow-Origin':'*','Access-Control-Expose-Headers':'X-Reasoning-Effort,X-Reasoning-Source,X-Reasoning-Normalized'}:{}),...headers
});res.end(JSON.stringify(payload));}};
const err=(r,s,code,msg)=>{
 if(r.isPublicApi&&r.gatewayKeyId){
  try{logFailure(db,{keyId:r.gatewayKeyId,path:r.gatewayRoute,model:r.gatewayModel,status:s,code});}
  catch(e){console.error('diagnostic_insert_failed',e.name)}
 }
 if(r.anthropicApi){
  const type=s===401?'authentication_error':s===403?'permission_error':s===404?'not_found_error':s===429?'rate_limit_error':s>=500?'api_error':'invalid_request_error';
  return send(r,s,{type:'error',error:{type,message:msg}});
 }
 return send(r,s,{error:{code,type:'api_error',message:msg}});
};
const body=readJsonBody;
const cookies=req=>Object.fromEntries((req.headers.cookie||'').split(';').map(x=>x.trim().split('=')).filter(x=>x.length===2));
const session=req=>{const token=cookies(req).glm_session;if(!token||!/^[a-f0-9]{64}$/.test(token))return false;const s=db.prepare('SELECT expires FROM sessions WHERE hash=?').get(hash(token));return !!(s&&s.expires>now());};
const sameOrigin=req=>(process.env.MODEL_ROUTER_ORIGIN || 'http://localhost:3000').split(',').map(s=>s.trim()).includes(req.headers.origin);
function promptPath(id){return PROMPT_DIR+'/'+Number(id)+'.txt';}
function promptFor(model){
 const path=promptPath(model.id);
 return fs.existsSync(path)?fs.readFileSync(path,'utf8'):model.prompt;
}
for(const model of db.prepare('SELECT id,prompt FROM profiles').all()){
 const p=promptPath(model.id);
 if(!fs.existsSync(p))fs.writeFileSync(p,model.prompt,{mode:0o600,flag:'wx'});
}
const allProfiles=()=>db.prepare('SELECT id,alias,upstream,prompt,enabled,reasoning,updated FROM profiles ORDER BY id').all().map(x=>({...x,prompt:promptFor(x),enabled:!!x.enabled}));
if(!db.prepare('PRAGMA table_info(keys)').all().some(x=>x.name==='last_request_started'))
 db.exec('ALTER TABLE keys ADD COLUMN last_request_started INTEGER');
const allKeys=()=>db.prepare('SELECT k.id,k.label,k.prefix,k.active,k.dataset_optin,k.dataset_capture_mode,k.created,k.last_used,k.last_request_started,COUNT(u.id) requests,COALESCE(SUM(u.input_tokens),0) input_tokens,COALESCE(SUM(u.output_tokens),0) output_tokens FROM keys k LEFT JOIN usage u ON k.id=u.key_id GROUP BY k.id ORDER BY k.id DESC').all().map(x=>({...x,active:!!x.active}));
let modelList={validUntil:0,ids:['glm-5.3','glm-5.3-flash','glm-5.4']};
async function available(){
 if(modelList.validUntil>now())return modelList.ids;
 const r=await fetch(PROVIDER+'/models',{headers:{Authorization:'Bearer '+UPKEY},signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('model_catalog_http_'+r.status);
 const j=await r.json();
 const ids=(j.data||[]).map(x=>x.id).filter(validUp);
 if(!ids.length)throw Error('empty_model_catalog');
 modelList={validUntil:now()+300000,ids};return ids;
}
const qualityWorker=new URL('./dataset-quality.mjs',import.meta.url).pathname;
let qualityCache=null,qualityPending=null,qualityVersion=0,qualityExportActive=false;
function invalidateQuality(){qualityVersion++;qualityCache=null;qualityPending=null;}
function qualityStats(){
 if(qualityCache&&Date.now()-qualityCache.at<300000)return Promise.resolve(qualityCache.data);
 if(qualityPending)return qualityPending;
 const version=qualityVersion;
 const promise=new Promise((resolve,reject)=>{
  execFile('/usr/bin/nice',['-n','10',process.execPath,qualityWorker,'stats'],{timeout:120000,maxBuffer:1024*1024},(error,stdout)=>{
   if(error)return reject(error);
   try{const data=JSON.parse(stdout);if(version===qualityVersion)qualityCache={at:Date.now(),data};resolve(data)}catch(e){reject(e)}
  });
 });
 qualityPending=promise;
 promise.then(()=>{if(qualityPending===promise)qualityPending=null},()=>{if(qualityPending===promise)qualityPending=null});
 return promise;
}
async function adminRoute(req,res,path){
 if(path==='/admin-api/login'&&req.method==='POST'){
  const ip=(req.headers['cf-connecting-ip']||req.socket.remoteAddress||'unknown').slice(0,70);
  let a=attempts.get(ip)||{since:now(),count:0};
  if(now()-a.since>900000)a={since:now(),count:0};
  attempts.set(ip,a);
  if(a.count>=8)return err(res,429,'login_limited','Too many attempts');
  if(!sameOrigin(req))return err(res,403,'invalid_origin','Forbidden');
  let x;try{x=await body(req,4000);}catch{return err(res,400,'invalid_json','Invalid JSON');}
  const pass=typeof x.password==='string'?x.password:'';
  if(pass.length>256)return err(res,401,'invalid_password','Invalid password');
  const check=crypto.scryptSync(pass,Buffer.from(admin.salt,'hex'),64,{N:16384,r:8,p:1});
  if(!crypto.timingSafeEqual(check,Buffer.from(admin.hash,'hex'))){a.count++;return err(res,401,'invalid_password','Invalid password');}
  a.count=0;
  db.prepare('DELETE FROM sessions WHERE expires<?').run(now());
  const token=crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(hash,expires) VALUES(?,?)').run(hash(token),now()+43200000);
  return send(res,200,{ok:true},{'Set-Cookie':'glm_session='+token+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200'});
 }
 if(!session(req))return err(res,401,'not_authenticated','Login required');
 if(['POST','PATCH','DELETE'].includes(req.method)&&!sameOrigin(req))return err(res,403,'invalid_origin','Forbidden');
 if(path==='/admin-api/session'&&req.method==='GET')return send(res,200,{ok:true});
 if(path==='/admin-api/logout'&&req.method==='POST'){
  const token=cookies(req).glm_session;
  if(token)db.prepare('DELETE FROM sessions WHERE hash=?').run(hash(token));
  return send(res,200,{ok:true},{'Set-Cookie':'glm_session=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});
 }
 if(path==='/admin-api/dataset'&&req.method==='GET')return send(res,200,datasetStats(db));
 if(path==='/admin-api/dataset/quality'&&req.method==='GET'){
  try{return send(res,200,await qualityStats())}catch(e){console.error('dataset_quality_error',e.name);return err(res,503,'quality_unavailable','Training statistics unavailable')}
 }
 if(path==='/admin-api/dataset/export-candidates'&&req.method==='GET'){
  if(qualityExportActive)return err(res,429,'export_busy','Another training export is running');
  qualityExportActive=true;
  const worker=spawn('/usr/bin/nice',['-n','10',process.execPath,qualityWorker,'export'],{stdio:['ignore','pipe','ignore']});
  worker.on('error',()=>{qualityExportActive=false;if(!res.headersSent)err(res,500,'export_failed','Export unavailable');else res.destroy()});
  worker.on('close',code=>{qualityExportActive=false;if(code===0){if(!res.destroyed)res.end()}else if(!res.destroyed)res.destroy()});
  res.on('close',()=>{if(!worker.killed)worker.kill()});
  res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no','Content-Disposition':'attachment; filename="training-candidates.jsonl"'});
  worker.stdout.pipe(res,{end:false});
  return;
 }
 if(path==='/admin-api/dataset/export'&&req.method==='GET'){
  const value=new URL(req.url,'http://localhost').searchParams.get('key_id');
  if(value!==null&&!/^[0-9]+$/.test(value))return err(res,400,'invalid_filter','Invalid key');
  try{
   res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no','Content-Disposition':'attachment; filename="training-dataset.jsonl"'});
   for(const line of exportDatasetRows(db,value===null?undefined:Number(value))){
    if(res.destroyed)break;
    if(!res.write(line)){
     await new Promise(resolve=>{
      const done=()=>{res.off('drain',done);res.off('close',done);resolve()};
      res.once('drain',done);res.once('close',done);
     });
    }
   }
   if(!res.destroyed)return res.end();
   return;
  }catch(e){
   console.error('dataset_export_error',e.name);
   if(!res.headersSent)return err(res,500,'export_failed','Export unavailable');
   return res.destroy();
  }
 }
 if(path==='/admin-api/dataset'&&req.method==='DELETE'){
  const value=new URL(req.url,'http://localhost').searchParams.get('key_id');
  if(value!==null&&!/^[0-9]+$/.test(value))return err(res,400,'invalid_filter','Invalid key');
  const deleted=deleteDataset(db,value===null?undefined:Number(value));
  invalidateQuality();
  return send(res,200,{ok:true,deleted});
 }
 if(path==='/admin-api/profiles'&&req.method==='GET')return send(res,200,{profiles:allProfiles()});
 if(path==='/admin-api/keys'&&req.method==='GET')return send(res,200,{keys:allKeys()});
 if(path==='/admin-api/provider-models'&&req.method==='GET'){
  try{return send(res,200,{models:await available()});}
  catch{return err(res,502,'provider_unavailable','Provider catalog unavailable');}
 }
 if(path==='/admin-api/quota'&&req.method==='GET')
  return send(res,200,await getQuota(UPKEY));
 if(path==='/admin-api/pricing'&&req.method==='GET')return send(res,200,pricingCatalog());
 if(path==='/admin-api/diagnostics'&&req.method==='GET')return send(res,200,diagnostics(db));
 if(path==='/admin-api/status'&&req.method==='GET')return send(res,200,getStatus(db));
 if(path==='/admin-api/status/refresh'&&req.method==='POST'){
   runChecks(db).catch(e=>console.error('status_refresh_failed',e.name));
   return send(res,202,{ok:true});
 }
 if(path==='/admin-api/usage/series'&&req.method==='GET'){
  try{return send(res,200,getUsageSeries(db,new URL(req.url,'http://localhost').searchParams,inFlight));}
  catch(e){return err(res,400,'invalid_filter',e.message||'Invalid usage filter');}
 }
 if(path==='/admin-api/usage/requests'&&req.method==='GET'){
  try{return send(res,200,getUsageRequests(db,new URL(req.url,'http://localhost').searchParams));}
  catch(e){return err(res,400,'invalid_filter',e.message||'Invalid usage filter');}
 }
 if(path==='/admin-api/stats'&&req.method==='GET'){
  const total=db.prepare('SELECT COUNT(*) requests,COALESCE(SUM(input_tokens),0) input_tokens,COALESCE(SUM(output_tokens),0) output_tokens FROM usage').get();
  const groups=db.prepare('SELECT upstream,status,SUM(input_tokens) input_tokens,SUM(output_tokens) output_tokens,SUM(cached_input_tokens) cached_input_tokens,SUM(cache_reported) cache_reported FROM usage WHERE status=200 GROUP BY upstream,status').all();
  total.cost_usd=groups.reduce((sum,row)=>sum+calculateCostMicros(row),0)/1e6;
  const byDay=db.prepare('SELECT CAST(created/86400000 AS INTEGER) day,COUNT(*) requests,COALESCE(SUM(input_tokens),0) input_tokens,COALESCE(SUM(output_tokens),0) output_tokens FROM usage WHERE created>? GROUP BY day ORDER BY day').all(now()-14*86400000);
  const byModel=db.prepare('SELECT profile,COUNT(*) requests,COALESCE(SUM(input_tokens),0) input_tokens,COALESCE(SUM(output_tokens),0) output_tokens FROM usage GROUP BY profile ORDER BY requests DESC LIMIT 20').all();
  const since=now()-300000;
  const bySecond=db.prepare('SELECT CAST(created/1000 AS INTEGER) second,COUNT(*) requests,COALESCE(SUM(input_tokens),0) input_tokens,COALESCE(SUM(output_tokens),0) output_tokens FROM usage WHERE created>=? GROUP BY second ORDER BY second').all(since);
  const latest=db.prepare('SELECT profile,status,ms,input_tokens,output_tokens,created FROM usage ORDER BY created DESC LIMIT 25').all();
  const performance=db.prepare('SELECT COUNT(*) requests,ROUND(AVG(CASE WHEN status=200 THEN ms END)) avg_ms,ROUND(100.0*SUM(CASE WHEN status>=500 THEN 1 ELSE 0 END)/NULLIF(SUM(CASE WHEN status!=499 THEN 1 ELSE 0 END),0),2) error_percent,SUM(CASE WHEN status=499 THEN 1 ELSE 0 END) cancelled FROM usage WHERE created>=?').get(since);
  return send(res,200,{total,byDay,byModel,bySecond,latest,performance,generated_at:now(),in_flight:inFlight.size,active_requests:[...inFlight.values()].slice(-25),keys:allKeys()});
 }
 if(path==='/admin-api/profiles'&&req.method==='POST'){
  let x;try{x=await body(req);}catch(e){return err(res,e.status||400,e.code||'invalid_json',e.message||'Invalid JSON');}
  if(!validAlias(x.alias))return err(res,400,'invalid_alias','Model ID: 2–80 characters, letters, numbers, spaces, dot, dash or underscore');
  if(!validUp(x.upstream))return err(res,400,'invalid_upstream','Select GLM 5.3, GLM 5.3 Flash or GLM 5.4');
  if(typeof x.prompt!=='string'||Buffer.byteLength(x.prompt)>64000)return err(res,400,'invalid_prompt','System prompt exceeds 64 KB');
  if(!['low','medium','high','max','none'].includes(x.reasoning))return err(res,400,'invalid_reasoning','Invalid reasoning setting');
  try{const r=db.prepare('INSERT INTO profiles(alias,upstream,prompt,reasoning,updated) VALUES(?,?,?,?,?)').run(x.alias,x.upstream,x.prompt,x.reasoning,now());fs.writeFileSync(promptPath(r.lastInsertRowid),x.prompt,{mode:0o600,flag:'wx'});return send(res,201,{id:Number(r.lastInsertRowid)});}
  catch(e){console.error('profile_create_failed',e.code||e.name);return err(res,e.code?.startsWith('SQLITE_CONSTRAINT')?409:500,'save_failed',e.code?.startsWith('SQLITE_CONSTRAINT')?'Model ID already exists':'Unable to create profile');}
 }
 const pm=path.match(/^\/admin-api\/profiles\/(\d+)$/);
 if(pm&&req.method==='PATCH'){
  let x;try{x=await body(req);}catch(e){return err(res,e.status||400,e.code||'invalid_json',e.message||'Invalid JSON');}
  if(!validAlias(x.alias))return err(res,400,'invalid_alias','Model ID: 2–80 characters, letters, numbers, spaces, dot, dash or underscore');
  if(!validUp(x.upstream))return err(res,400,'invalid_upstream','Select GLM 5.3, GLM 5.3 Flash or GLM 5.4');
  if(typeof x.prompt!=='string'||Buffer.byteLength(x.prompt)>64000)return err(res,400,'invalid_prompt','System prompt exceeds 64 KB');
  if(typeof x.enabled!=='boolean')return err(res,400,'invalid_state','Invalid enabled setting');
  if(!['low','medium','high','max','none'].includes(x.reasoning))return err(res,400,'invalid_reasoning','Invalid reasoning setting');
  try{const result=db.prepare('UPDATE profiles SET alias=?,upstream=?,prompt=?,reasoning=?,enabled=?,updated=? WHERE id=?').run(x.alias,x.upstream,x.prompt,x.reasoning,x.enabled?1:0,now(),Number(pm[1]));if(!result.changes)return err(res,404,'not_found','Profile not found');fs.writeFileSync(promptPath(pm[1]),x.prompt,{mode:0o600});return send(res,200,{ok:true});}
  catch(e){console.error('profile_update_failed',e.code||e.name);return err(res,e.code?.startsWith('SQLITE_CONSTRAINT')?409:500,'save_failed',e.code?.startsWith('SQLITE_CONSTRAINT')?'Model ID already exists':'Unable to save profile');}
 }
 if(pm&&req.method==='DELETE'){
  db.prepare('DELETE FROM profiles WHERE id=?').run(Number(pm[1]));
  try{fs.unlinkSync(promptPath(pm[1]));}catch(e){if(e.code!=='ENOENT')throw e;}
  return send(res,200,{ok:true});
 }
 if(path==='/admin-api/keys'&&req.method==='POST'){
  let x;try{x=await body(req,5000);}catch(e){return err(res,e.status||400,e.code||'invalid_json',e.message||'Invalid JSON');}
  if(typeof x.label!=='string'||x.label.trim().length<1||x.label.length>64)return err(res,400,'invalid_label','Invalid label');
  const key='sk-glm-'+crypto.randomBytes(32).toString('base64url');
  // Avoid reusing deleted key IDs, even if no associated usage remains.
  const next=db.prepare('SELECT COALESCE(MAX(id),0)+1 AS id FROM (SELECT id FROM keys UNION ALL SELECT id FROM deleted_api_key_ids UNION ALL SELECT key_id AS id FROM usage WHERE key_id IS NOT NULL)').get().id;
  const r=db.prepare('INSERT INTO keys(id,label,prefix,digest,created) VALUES(?,?,?,?,?)').run(next,x.label.trim(),key.slice(0,14),hash(key),now());
  return send(res,201,{key,id:Number(r.lastInsertRowid)});
 }
 const km=path.match(/^\/admin-api\/keys\/(\d+)$/);
 if(km&&req.method==='PATCH'){
  let x;try{x=await body(req,5000);}catch(e){return err(res,e.status||400,e.code||'invalid_json',e.message||'Invalid JSON');}
  if(typeof x.active==='boolean'){
   db.prepare('UPDATE keys SET active=? WHERE id=?').run(x.active?1:0,Number(km[1]));
   return send(res,200,{ok:true});
  }
  if(typeof x.dataset_optin==='boolean'){
   if(x.dataset_optin&&x.dataset_consent_confirmed!==true)
    return err(res,400,'consent_required','Explicit consent confirmation required');
   const result=db.prepare("UPDATE keys SET dataset_optin=?,dataset_capture_mode='request',dataset_consent_at=? WHERE id=?")
     .run(x.dataset_optin?1:0,x.dataset_optin?now():null,Number(km[1]));
   if(!result.changes)return err(res,404,'key_not_found','API key not found');
   return send(res,200,{ok:true,dataset_optin:x.dataset_optin,dataset_capture_mode:'request'});
  }
  if(typeof x.dataset_capture_mode==='string'){
   if(!['request','automatic'].includes(x.dataset_capture_mode))
    return err(res,400,'invalid_capture_mode','Invalid capture mode');
   const found=db.prepare('SELECT active,dataset_optin FROM keys WHERE id=?').get(Number(km[1]));
   if(!found)return err(res,404,'key_not_found','API key not found');
   if(x.dataset_capture_mode==='automatic'){
    if(!found.active||!found.dataset_optin)return err(res,400,'opt_in_required','Enable dataset collection for this API key first');
    if(x.dataset_consent_confirmed!==true)return err(res,400,'consent_required','Confirm that all users whose data will be recorded were informed and consented');
   }
   db.prepare('UPDATE keys SET dataset_capture_mode=?,dataset_consent_at=? WHERE id=?')
    .run(x.dataset_capture_mode,x.dataset_capture_mode==='automatic'?now():null,Number(km[1]));
   return send(res,200,{ok:true,dataset_capture_mode:x.dataset_capture_mode});
  }
  return err(res,400,'invalid_key','Missing key update value');
 }
 if(km&&req.method==='DELETE'){
  const id=Number(km[1]);
  const existing=db.prepare('SELECT id FROM keys WHERE id=?').get(id);
  if(!existing)return err(res,404,'key_not_found','API key not found');
  // Remove the actual credential and related content samples; keep anonymous usage counters.
  let removed=0;
  db.exec('BEGIN IMMEDIATE');
  try{
   removed=db.prepare('DELETE FROM dataset_samples WHERE key_id=?').run(id).changes;
   invalidateQuality();
   db.prepare('INSERT OR IGNORE INTO deleted_api_key_ids(id,deleted) VALUES(?,?)').run(id,now());
   db.prepare('DELETE FROM keys WHERE id=?').run(id);
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  return send(res,200,{ok:true,deleted:true,deleted_samples:removed,usage_preserved:true});
 }
 return err(res,404,'not_found','Not found');
}
function tokenFrom(req){
 const m=/^Bearer ([a-zA-Z0-9_-]+)$/.exec(req.headers.authorization||'');
 const token=m?.[1]||req.headers['x-api-key'];
 if(typeof token!=='string'||!/^[-_a-zA-Z0-9]{16,256}$/.test(token))return null;
 const k=db.prepare('SELECT id,label,active,dataset_optin,dataset_capture_mode FROM keys WHERE digest=?').get(hash(token));
 return k?.active?k:null;
}
const PER_MINUTE_LIMIT=60;
const DAILY_LIMIT=5000;
function quota(k){
 const minute=Math.floor(now()/60000),id=k.id+':'+minute;
 const x=minutes.get(id)||0;
 if(x>=PER_MINUTE_LIMIT)return {ok:false,retryAfter:60-Math.floor(now()/1000)%60};
 const start=Math.floor(now()/86400000)*86400000;
 if(db.prepare('SELECT COUNT(*) n FROM usage WHERE key_id=? AND created>=?').get(k.id,start).n>=DAILY_LIMIT)
  return {ok:false,retryAfter:Math.max(1,Math.ceil((start+86400000-now())/1000))};
 minutes.set(id,x+1);
 if(minutes.size>500)minutes.clear();
 return {ok:true};
}
function record(k,p,status,start,input=0,output=0,cache={}){
 const cached=Math.max(0,Math.min(input,Number(cache.cached_input_tokens)||0));
 const reported=cache.cache_reported?1:0;
 db.prepare('INSERT INTO usage(key_id,profile,upstream,status,input_tokens,output_tokens,cached_input_tokens,cache_reported,ms,created) VALUES(?,?,?,?,?,?,?,?,?,?)')
  .run(k.id,p.alias,p.upstream,status,input,output,cached,reported,now()-start,now());
 db.prepare('UPDATE keys SET last_used=? WHERE id=?').run(now(),k.id);
}
async function apiRoute(req,res,path){
 res.gatewayRoute=path;
 const key=tokenFrom(req);
 if(!key)return err(res,401,'invalid_api_key','Invalid API key');
 res.gatewayKeyId=key.id;
 const modelMatch=path.match(/^\/v1\/models\/(.+)$/);
 const modelDescriptor=p=>({
  id:p.alias,object:'model',created:Math.floor(p.updated/1000),owned_by:'glm-console',
  // GLM 5.4 limits are not yet documented.
  ...(p.upstream==='glm-5.4'?{}:{context_window:1048576,max_context_tokens:1048576,max_output_tokens:131072}),
  supports_reasoning:true,reasoning_efforts:['low','high','max']
 });
 if(req.method==='GET'&&path==='/v1/models')
  return send(res,200,{object:'list',data:allProfiles().filter(x=>x.enabled).map(modelDescriptor)});
 if(req.method==='GET'&&modelMatch){
  const model=db.prepare('SELECT alias,upstream,updated FROM profiles WHERE alias=? AND enabled=1').get(decodeURIComponent(modelMatch[1]));
  return model?send(res,200,modelDescriptor(model))
   :err(res,404,'model_not_found','Unknown model');
 }
 if(path==='/v1/responses/compact'){
  if(req.method!=='POST')return err(res,405,'method_not_allowed','POST required');
  return err(res,501,'unsupported_compaction','This GLM gateway cannot generate OpenAI opaque compaction items. Configure client-side context summarization instead.');
 }
 if(path==='/v1/messages/count_tokens'){
  if(req.method!=='POST')return err(res,405,'method_not_allowed','POST required');
  let data;
  try{data=await body(req)}catch(e){return err(res,e.status||400,e.code||'invalid_json',e.message||'Invalid JSON')}
  if(!Array.isArray(data?.messages))return err(res,400,'invalid_messages','messages array required');
  const model=db.prepare('SELECT * FROM profiles WHERE alias=? AND enabled=1').get(data.model||'glm-5.3-flash');
  if(!model)return err(res,404,'model_not_found','Unknown model');
  const serialized=JSON.stringify({system:promptFor(model),messages:data.messages,tools:data.tools||[]});
  const nonAscii=(serialized.match(/[^\x00-\x7F]/g)||[]).length;
  const estimate=Math.max(1,Math.ceil((serialized.length-nonAscii)/3.5+nonAscii/1.6));
  return send(res,200,{input_tokens:estimate,approximate:true});
 }
 const kinds={'/v1/chat/completions':'chat','/v1/responses':'responses','/v1/messages':'anthropic'};
 const kind=kinds[path];
 if(!kind||req.method!=='POST')return err(res,404,'not_found','Unsupported endpoint');
 // Record arrival even when parsing/validation/quota later rejects the request.
 // This field contains no prompt, response or credential.
 db.prepare('UPDATE keys SET last_request_started=? WHERE id=?').run(now(),key.id);
 const allowance=quota(key);
 if(!allowance.ok){
  res.setHeader('Retry-After',String(allowance.retryAfter));
  return err(res,429,'rate_limit','Rate limit exceeded; retry after '+allowance.retryAfter+' seconds');
 }
 let payload;
 try{payload=await body(req);}catch(e){return err(res,e.status||400,e.code||'invalid_json',e.message||'Invalid JSON')}
 const alias=payload?.model||'glm-5.3-flash';
 const profile=db.prepare('SELECT * FROM profiles WHERE alias=? AND enabled=1').get(alias);
 res.gatewayModel=typeof alias==='string'?alias:null;
 if(!profile)return err(res,404,'model_not_found','Unknown or disabled model');
 let request,resolvedReasoning;
 try{
  resolvedReasoning=resolveReasoning(payload,profile);
  request=prepare(kind,payload,profile,promptFor(profile)+'\n\n'+
   subagentGuidance({...profile,reasoning:resolvedReasoning.effective}));
 }catch(e){return err(res,e.status||400,'invalid_reasoning_or_request',e.message||'Invalid request')}
 // Reasoning metadata is visible without changing native response JSON structures.
 res.setHeader('X-Reasoning-Effort',resolvedReasoning.effective);
 res.setHeader('X-Reasoning-Source',resolvedReasoning.source);
 if(resolvedReasoning.normalized)res.setHeader('X-Reasoning-Normalized','true');
 const began=now();
 // Recording requires BOTH key owner opt-in AND consent on this specific request.
 const datasetConsent=key.dataset_optin===1&&(
  key.dataset_capture_mode==='automatic'||req.headers['x-dataset-consent']==='true'
 );
 const datasetConsentSource=key.dataset_capture_mode==='automatic'?'key-opt-in-automatic':'request-header';
 const flight=++nextFlightId;
 inFlight.set(flight,{key_id:key.id,profile:profile.alias,started:began,protocol:kind});
 let logged=false;
 const log=(status,input=0,output=0,cache={})=>{
  if(!logged){logged=true;inFlight.delete(flight);record(key,profile,status,began,input,output,cache);}
 };
 const controller=new AbortController();
 // Long tool runs and large contexts can take minutes to produce the final tool call.
 // Streaming requests stay alive via SSE comments while the provider sends data.
 const upstreamLimitMs=request.stream?600000:180000;
 const timeout=setTimeout(()=>controller.abort(new Error('upstream_timeout')),upstreamLimitMs);
 timeout.unref();
 res.once('close',()=>{
  if(!logged&&!res.writableEnded){
   controller.abort(new Error('client_disconnected'));
   log(499);
  }
 });
 try{
  const upstream=await fetch(PROVIDER+'/chat/completions',{
   method:'POST',headers:{Authorization:'Bearer '+UPKEY,'Content-Type':'application/json'},
   body:JSON.stringify(request),signal:controller.signal
  });
  if(!upstream.ok){
   log(upstream.status);
   return err(res,upstream.status===429?429:upstream.status===400?400:502,'provider_error','Provider returned HTTP '+upstream.status);
  }
  if(request.stream){
   res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','X-Accel-Buffering':'no','Connection':'keep-alive','Access-Control-Allow-Origin':'*','Access-Control-Expose-Headers':'X-Reasoning-Effort,X-Reasoning-Source,X-Reasoning-Normalized'});
   res.write(': connected\n\n');
   const heartbeat=setInterval(()=>{
    if(!res.destroyed&&!res.writableEnded)res.write(': keepalive\n\n');
   },15000);
   heartbeat.unref();
   try{
    const usage=await relayStream(kind,upstream,res,profile.alias);
    if(datasetConsent){
     try{saveOptedInSample(db,{client:key,profile,protocol:kind,request:payload,
      response:{text:usage.text||'',tools:usage.tools||[]},usage,
      status:200,duration:now()-began,consent:datasetConsentSource});}
     catch(e){console.error('dataset_logging_failed',e.name)}
    }
    log(200,usage.input,usage.output,usage);
   }catch(e){
    if(res.destroyed)return;
    const timedOut=controller.signal.aborted&&controller.signal.reason?.message==='upstream_timeout';
    const errorCode=timedOut?'upstream_timeout':'stream_invalid';
    console.error('stream_adapter_error',errorCode,e.name);
    try{logFailure(db,{keyId:key.id,path,model:profile.alias,status:timedOut?504:502,code:errorCode})}
    catch(error){console.error('diagnostic_insert_failed',error.name)}
    log(timedOut?504:502);
    endStreamWithError(kind,res,errorCode,timedOut?'Provider generation exceeded the timeout':'Provider stream failed validation; retry the request',profile.alias);
   }finally{
    clearInterval(heartbeat);
   }
   return;
  }
  const data=await upstream.json();
  const usage=data.usage||{};
  let result;
  try{result=convert(kind,data,profile.alias);}
  catch(e){
   console.error('invalid_provider_tool_arguments',e.name,profile.upstream,kind);
   log(502,usage.prompt_tokens||0,usage.completion_tokens||0);
   return err(res,502,'invalid_tool_arguments','Provider returned a malformed tool call; retry the request');
  }
  if(datasetConsent){
   try{saveOptedInSample(db,{client:key,profile,protocol:kind,request:payload,response:result,
    usage:{input:usage.prompt_tokens||0,output:usage.completion_tokens||0},
    status:200,duration:now()-began,consent:datasetConsentSource});}
   catch(e){console.error('dataset_logging_failed',e.name)}
  }
  log(200,usage.prompt_tokens||0,usage.completion_tokens||0,extractCacheUsage(usage));
  return send(res,200,result);
 }catch(e){
  if(!res.destroyed){
   const timedOut=controller.signal.aborted&&controller.signal.reason?.message==='upstream_timeout';
   const errorCode=timedOut?'upstream_timeout':'provider_unavailable';
   console.error('provider_error',errorCode,e.name,profile.upstream,kind);
   log(timedOut?504:502);
   if(!res.headersSent)return err(res,timedOut?504:502,errorCode,timedOut?'Provider generation exceeded timeout':'Provider unavailable');
   endStreamWithError(kind,res,errorCode,'Provider connection interrupted',profile.alias);
  }
 }finally{clearTimeout(timeout);}
}

const server=http.createServer(async(req,res)=>{
 try{
  const path=new URL(req.url,'http://localhost').pathname;
  if(path==='/health')return send(res,200,{status:'ok'});
  if(path.startsWith('/admin-api/'))return await adminRoute(req,res,path);
  if(path.startsWith('/v1/')){
   res.isPublicApi=true;
   res.anthropicApi=path==='/v1/messages'||path==='/v1/messages/count_tokens';
   if(req.method==='OPTIONS'){
    res.writeHead(204,{'Access-Control-Allow-Origin':'*',
     'Access-Control-Allow-Methods':'GET,POST,OPTIONS',
     'Access-Control-Allow-Headers':'Authorization,Content-Type,x-api-key,x-dataset-consent,anthropic-version,anthropic-beta,anthropic-dangerous-direct-browser-access,openai-organization,openai-project',
     'Access-Control-Expose-Headers':'X-Reasoning-Effort,X-Reasoning-Source,X-Reasoning-Normalized',
     'Access-Control-Max-Age':'86400','Cache-Control':'public,max-age=86400'});
    return res.end();
   }
   return await apiRoute(req,res,path);
  }
  return err(res,404,'not_found','Not found');
 }catch(e){console.error('error',e.message);return err(res,500,'server_error','Internal error');}
});
server.requestTimeout=300000;
server.listen(PORT,HOST,()=>console.log('GLM Admin API listening '+HOST+':'+PORT));
