import https from 'node:https';
import http from 'node:http';
import {Resolver} from 'node:dns/promises';
import {performance} from 'node:perf_hooks';
const ROOT=process.env.MODEL_ROUTER_ORIGIN?.split(',')[0] || 'http://localhost:3000', ZAI='https://api.z.ai/api/paas/v4';
const period=15000,providerPeriod=60000,retention=14*86400000;
const resolver=new Resolver();resolver.setServers(['1.1.1.1','8.8.8.8']);
let running=false,started=0,finished=0,providerChecked=0;
let cachedDNS={address:null,until:0,promise:null};
const agent=new https.Agent({keepAlive:true,maxSockets:12,maxFreeSockets:10,keepAliveMsecs:60000});
async function publicAddress(){
 if(cachedDNS.address&&Date.now()<cachedDNS.until)return cachedDNS.address;
 if(!cachedDNS.promise)cachedDNS.promise=resolver.resolve4(new URL(ROOT).hostname)
  .then(x=>{if(!x.length)throw Error('DNS unavailable');cachedDNS.address=x[0];cachedDNS.until=Date.now()+120000;return x[0]})
  .finally(()=>{cachedDNS.promise=null});
 return cachedDNS.promise;
}
const checks=[
 {id:'dashboard',label:'Dashboard',path:'/',method:'GET',url:ROOT+'/',group:'Console',expect:200},
 {id:'health',label:'Health',path:'/health',method:'GET',url:ROOT+'/health',group:'API',expect:200},
 {id:'models',label:'Models',path:'/v1/models',method:'GET',url:ROOT+'/v1/models',group:'API',expect:401},
 {id:'model-detail',label:'Model Detail',path:'/v1/models/glm-5.3-flash',method:'GET',url:ROOT+'/v1/models/glm-5.3-flash',group:'API',expect:401},
 {id:'chat',label:'Chat Completions',path:'/v1/chat/completions',method:'POST',url:ROOT+'/v1/chat/completions',group:'API',expect:401},
 {id:'responses',label:'Responses',path:'/v1/responses',method:'POST',url:ROOT+'/v1/responses',group:'API',expect:401},
 {id:'messages',label:'Anthropic Messages',path:'/v1/messages',method:'POST',url:ROOT+'/v1/messages',group:'API',expect:401},
 {id:'token-count',label:'Token Count',path:'/v1/messages/count_tokens',method:'POST',url:ROOT+'/v1/messages/count_tokens',group:'API',expect:401},
 {id:'session',label:'Admin Session',path:'/admin-api/session',method:'GET',url:ROOT+'/admin-api/session',group:'Console',expect:401},
 {id:'provider',label:'Z.ai Provider',path:'/models',method:'GET',url:ZAI+'/models',group:'Provider',expect:200}
];
function init(db){
 db.exec("CREATE TABLE IF NOT EXISTS status_checks(id INTEGER PRIMARY KEY, hostname TEXT NOT NULL, level TEXT NOT NULL, http_code INTEGER, latency_ms INTEGER, detail TEXT, checked INTEGER NOT NULL)");
 db.exec("CREATE INDEX IF NOT EXISTS idx_status_checks_host_time ON status_checks(hostname,checked DESC)");
 db.exec("CREATE TABLE IF NOT EXISTS status_incidents(id INTEGER PRIMARY KEY, hostname TEXT NOT NULL, started INTEGER NOT NULL, ended INTEGER, detail TEXT)");
 db.exec("CREATE INDEX IF NOT EXISTS idx_status_incidents_host ON status_incidents(hostname,started DESC)");
}
async function probe(t){
 try{
  let lookup;
  if(t.id!=='provider' && new URL(ROOT).protocol==='https:' && !['localhost','127.0.0.1'].includes(new URL(ROOT).hostname)){
   const ip=await publicAddress();
   lookup=(_host,opts,cb)=>opts.all?cb(null,[{address:ip,family:4}]):cb(null,ip,4);
  }
  // Measure HTTP response latency, not DNS resolver delay.
  const start=performance.now();
  const result=await new Promise((resolve,reject)=>{
   const headers={'User-Agent':'GLM-API-Monitor/2.0','Cache-Control':'no-cache'};
   if(t.id==='provider'){
    if(!process.env.ZAI_API_KEY)return reject(new Error('Provider credentials missing'));
    headers.Authorization='Bearer '+process.env.ZAI_API_KEY;
   }
   if(t.method==='POST')headers['Content-Type']='application/json';
   const opts={method:t.method,headers,timeout:7000,...(t.url.startsWith('https:')?{agent}:{})};
   if(lookup)opts.lookup=lookup;
   const req=(t.url.startsWith('https:')?https:http).request(t.url,opts,res=>{
    const code=res.statusCode;
    res.resume();
    resolve({code,latency:Math.round(performance.now()-start)});
   });
   req.on('timeout',()=>req.destroy(Object.assign(new Error('Timeout'),{code:'ETIMEDOUT'})));
   req.on('error',reject);
   if(t.method==='POST')req.write('{}');
   req.end();
  });
  return {hostname:t.id,level:result.code===t.expect?'up':result.code>=500||result.code===404?'down':'warning',http_code:result.code,latency_ms:result.latency,checked:Date.now(),detail:result.code===t.expect?'':'HTTP '+result.code+' (erwartet '+t.expect+')'};
 }catch(e){
  return {hostname:t.id,level:'down',http_code:null,latency_ms:null,checked:Date.now(),detail:e.code==='ETIMEDOUT'?'Timeout':'Verbindung fehlgeschlagen'};
 }
}
function save(db,row){
 db.prepare('INSERT INTO status_checks(hostname,level,http_code,latency_ms,detail,checked) VALUES(?,?,?,?,?,?)').run(row.hostname,row.level,row.http_code,row.latency_ms,row.detail,row.checked);
 const last=db.prepare('SELECT level FROM status_checks WHERE hostname=? ORDER BY id DESC LIMIT 2').all(row.hostname);
 const active=db.prepare('SELECT id FROM status_incidents WHERE hostname=? AND ended IS NULL ORDER BY started DESC LIMIT 1').get(row.hostname);
 if(last.length===2&&last.every(x=>x.level==='down')){
  if(!active)db.prepare('INSERT INTO status_incidents(hostname,started,detail) VALUES(?,?,?)').run(row.hostname,row.checked,row.detail);
 }else if(row.level!=='down'&&active)db.prepare('UPDATE status_incidents SET ended=? WHERE id=?').run(row.checked,active.id);
}
export async function runChecks(db,opts={}){
 if(running)return false;
 running=true;started=Date.now();
 try{
  const picked=checks.filter(x=>x.id!=='provider'||opts.force||Date.now()-providerChecked>=providerPeriod);
  if(picked.some(x=>x.id==='provider'))providerChecked=Date.now();
  const observations=await Promise.all(picked.map(probe));
  observations.forEach(x=>save(db,x));
  db.prepare('DELETE FROM status_checks WHERE checked<?').run(Date.now()-retention);
  db.prepare('DELETE FROM status_incidents WHERE started<? AND ended IS NOT NULL').run(Date.now()-retention);
  finished=Date.now();
  return true;
 }catch(e){console.error('status_monitor_error',e.message);return false}
 finally{running=false;}
}
export function getStatus(db){
 const ids=checks.map(x=>x.id);
 const services=checks.map(t=>{
  const recent=db.prepare('SELECT level,http_code,latency_ms,detail,checked FROM status_checks WHERE hostname=? ORDER BY id DESC LIMIT 1').get(t.id);
  const history=db.prepare('SELECT level,latency_ms AS ms,checked AS at FROM status_checks WHERE hostname=? ORDER BY id DESC LIMIT 48').all(t.id).reverse();
  const aggregated=db.prepare("SELECT COUNT(*) AS samples,SUM(CASE WHEN level='down' THEN 1 ELSE 0 END) AS failures,ROUND(AVG(latency_ms)) AS avg_ms FROM status_checks WHERE hostname=? AND checked>=?").get(t.id,Date.now()-86400000);
  return {hostname:t.id,label:t.label,path:t.path,method:t.method,url:t.url,group:t.group,expected_code:t.expect,
   level:recent?.level||'pending',http_code:recent?.http_code??null,latency_ms:recent?.latency_ms??null,
   detail:recent?.detail||'',checked:recent?.checked||null,
   uptime_24h:aggregated.samples?Math.round((1-(aggregated.failures||0)/aggregated.samples)*10000)/100:null,
   avg_ms:aggregated.avg_ms??null,history};
 });
 const select=ids.map(()=>'?').join(',');
 const sql='SELECT hostname,started,ended,detail FROM status_incidents WHERE hostname IN ('+select+') AND started>? ORDER BY started DESC LIMIT 35';
 const incidents=db.prepare(sql).all(...ids,Date.now()-retention);
 const latency=services.filter(x=>x.group==='API'&&x.latency_ms!==null);
 return {summary:{
  total:services.length,up:services.filter(x=>x.level==='up').length,warning:services.filter(x=>x.level==='warning').length,
  down:services.filter(x=>x.level==='down').length,pending:services.filter(x=>x.level==='pending').length,
  avg_latency_ms:latency.length?Math.round(latency.reduce((a,b)=>a+b.latency_ms,0)/latency.length):null,
  checks_running:running,last_run:finished||null,next_run:started+period},services,incidents};
}
export function startStatusMonitor(db){init(db);setTimeout(()=>runChecks(db),750).unref();setInterval(()=>runChecks(db),period).unref();}
