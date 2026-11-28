import crypto from 'node:crypto';
import fs from 'node:fs';
const DIR=(process.env.MODEL_ROUTER_DATA_DIR || './data'), KEY_FILE=DIR+'/dataset-encryption.key';
fs.mkdirSync(DIR,{recursive:true,mode:0o700});
if(!fs.existsSync(KEY_FILE)){
 const fd=fs.openSync(KEY_FILE,'wx',0o600);
 try{fs.writeSync(fd,crypto.randomBytes(32));}finally{fs.closeSync(fd);}
}
const key=fs.readFileSync(KEY_FILE);
if(key.length!==32)throw new Error('Invalid dataset encryption key');
export function initDataset(db){
 const cols=db.prepare('PRAGMA table_info(keys)').all().map(x=>x.name);
 if(!cols.includes('dataset_optin'))db.exec('ALTER TABLE keys ADD COLUMN dataset_optin INTEGER NOT NULL DEFAULT 0');
 if(!cols.includes('dataset_consent_at'))db.exec('ALTER TABLE keys ADD COLUMN dataset_consent_at INTEGER');
 if(!cols.includes('dataset_capture_mode'))db.exec("ALTER TABLE keys ADD COLUMN dataset_capture_mode TEXT NOT NULL DEFAULT 'request'");
 // Existing opt-ins stay request-specific until explicitly switched to automatic capture.
 db.exec('CREATE TABLE IF NOT EXISTS deleted_api_key_ids(id INTEGER PRIMARY KEY, deleted INTEGER NOT NULL)');

 db.exec([
  'CREATE TABLE IF NOT EXISTS dataset_samples(id INTEGER PRIMARY KEY,key_id INTEGER NOT NULL,created INTEGER NOT NULL,protocol TEXT NOT NULL,model_alias TEXT NOT NULL,upstream TEXT NOT NULL,status INTEGER NOT NULL,input_tokens INTEGER,output_tokens INTEGER,duration_ms INTEGER,iv BLOB NOT NULL,tag BLOB NOT NULL,ciphertext BLOB NOT NULL)',
  'CREATE INDEX IF NOT EXISTS idx_dataset_samples_key_time ON dataset_samples(key_id,created DESC)',
  'CREATE INDEX IF NOT EXISTS idx_dataset_samples_time ON dataset_samples(created)'
 ].join(';'));
 // Automatic expiry disabled: no fixed sample retention period or sample count cap.
}
function cleaner(x){
 if(typeof x==='string')return x.replace(/\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}\b/g,'[REDACTED_API_KEY]').replace(/\bBearer\s+[A-Za-z0-9_.-]{20,}\b/gi,'Bearer [REDACTED]').replace(/\bAIza[0-9A-Za-z_-]{30,}\b/g,'[REDACTED_CREDENTIAL]');
 if(Array.isArray(x))return x.map(cleaner);
 if(x&&typeof x==='object'){const result={};for(const [k,v] of Object.entries(x)){result[k]=/^(password|secret|authorization|api_key|access_token|refresh_token|private_key)$/i.test(k)?'[REDACTED]':cleaner(v);}return result;}
 return x;
}
function encrypt(data){
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 const text=Buffer.from(JSON.stringify(cleaner(data)),'utf8');
 return {iv,tag:null,payload:null,...(()=>{const payload=Buffer.concat([cipher.update(text),cipher.final()]);return {tag:cipher.getAuthTag(),payload};})()};
}
function decrypt(row){
 const decipher=crypto.createDecipheriv('aes-256-gcm',key,row.iv);
 decipher.setAuthTag(row.tag);
 return JSON.parse(Buffer.concat([decipher.update(row.ciphertext),decipher.final()]).toString('utf8'));
}
export function saveOptedInSample(db,{client,profile,protocol,request,response,usage,status,duration,consent}){
 if(!client?.dataset_optin||!consent||status!==200||!request||!response)return false;
 const item=encrypt({schema_version:1,created_at:new Date().toISOString(),model:profile.alias,upstream:profile.upstream,protocol,request,response,usage:{input_tokens:usage?.input||0,output_tokens:usage?.output||0},consent:typeof consent==='string'?consent:'request-header'});
 db.prepare('INSERT INTO dataset_samples(key_id,created,protocol,model_alias,upstream,status,input_tokens,output_tokens,duration_ms,iv,tag,ciphertext) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(client.id,Date.now(),protocol,profile.alias,profile.upstream,status,usage?.input||0,usage?.output||0,duration,item.iv,item.tag,item.payload);
 return true;
}
export function datasetStats(db){
 const total=db.prepare('SELECT COUNT(*) AS samples,COALESCE(SUM(LENGTH(ciphertext)),0) AS encrypted_bytes FROM dataset_samples').get();
 const byKey=db.prepare('SELECT key_id,COUNT(*) AS samples FROM dataset_samples GROUP BY key_id ORDER BY key_id').all();
 const byModel=db.prepare('SELECT model_alias,COUNT(*) AS samples FROM dataset_samples GROUP BY model_alias ORDER BY samples DESC').all();
 const earliest=db.prepare('SELECT MIN(created) AS created FROM dataset_samples').get().created;
 const at=Date.now();
 const elapsed=Math.max(3600000,at-(earliest??at));
 const intervals=[3600000,10800000,21600000,43200000,86400000,172800000,604800000,2592000000];
 const stepMs=intervals.find(ms=>elapsed/ms<=84)||Math.ceil(elapsed/(84*86400000))*86400000;
 const firstBucket=Math.floor((earliest??at)/stepMs),lastBucket=Math.floor(at/stepMs);
 const series=db.prepare('SELECT CAST(created / ? AS INTEGER) AS bucket,key_id,COUNT(*) AS samples FROM dataset_samples GROUP BY bucket,key_id ORDER BY bucket ASC').all(stepMs);
 return {retention_days:null,retention_policy:'no_automatic_expiration',automatic_cleanup:false,
  encrypted:true,opt_in_only:true,samples:total.samples,encrypted_bytes:total.encrypted_bytes,by_key:byKey,
  by_model:byModel,timeline:{step_ms:stepMs,first_bucket:firstBucket,last_bucket:lastBucket,rows:series}};
}
export function* datasetObjects(db,filterKey){
 const stmt=filterKey
  ?db.prepare('SELECT * FROM dataset_samples WHERE key_id=? ORDER BY created,id')
  :db.prepare('SELECT * FROM dataset_samples ORDER BY created,id');
 const it=filterKey?stmt.iterate(filterKey):stmt.iterate();
 for(const row of it){
  yield {id:row.id,key_id:row.key_id,created:new Date(row.created).toISOString(),
   status:row.status,latency_ms:row.duration_ms,...decrypt(row)};
 }
}
export function* exportDatasetRows(db,filterKey){
 for(const row of datasetObjects(db,filterKey))yield JSON.stringify(row)+'\n';
}
// Retained for programmatic small exports; HTTP uses row-by-row streaming.
export function exportDataset(db,filterKey){
 return [...exportDatasetRows(db,filterKey)].join('');
}
export function deleteDataset(db,filterKey){
 const r=filterKey?db.prepare('DELETE FROM dataset_samples WHERE key_id=?').run(filterKey):db.prepare('DELETE FROM dataset_samples').run();
 return r.changes;
}
// Kept as a compatibility export for existing startup code. No background
// deletion is ever scheduled. Explicit delete requests remain available.
export function scheduleDatasetCleanup(_db) {}
