const RETENTION_MS=14*86400000;
export function initDiagnostics(db){
 db.exec([
  'CREATE TABLE IF NOT EXISTS api_failures (id INTEGER PRIMARY KEY,key_id INTEGER NOT NULL,path TEXT NOT NULL,model TEXT,status INTEGER NOT NULL,code TEXT NOT NULL,created INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS idx_api_failures_created ON api_failures(created DESC)',
  'CREATE INDEX IF NOT EXISTS idx_api_failures_key_created ON api_failures(key_id,created DESC)'
 ].join(';'));
 purgeDiagnostics(db);
}
export function logFailure(db,{keyId,path,model,status,code}){
 if(!Number.isSafeInteger(Number(keyId))||Number(keyId)<1)return;
 const route=typeof path==='string'?path.slice(0,120):'/v1/unknown';
 const alias=typeof model==='string'?model.slice(0,80):null;
 const safeCode=typeof code==='string'&&/^[a-z0-9_:-]{1,64}$/i.test(code)?code:'unexpected_error';
 db.prepare('INSERT INTO api_failures(key_id,path,model,status,code,created) VALUES(?,?,?,?,?,?)')
  .run(Number(keyId),route,alias,Number(status),safeCode,Date.now());
}
export function purgeDiagnostics(db){
 return db.prepare('DELETE FROM api_failures WHERE created<?').run(Date.now()-RETENTION_MS).changes;
}
export function diagnostics(db){
 const since=Date.now()-86400000;
 return {
  retention_days:14,
  includes_prompts:false,
  summary:db.prepare('SELECT status,code,COUNT(*) count FROM api_failures WHERE created>=? GROUP BY status,code ORDER BY count DESC LIMIT 30').all(since),
  by_key:db.prepare('SELECT key_id,status,code,COUNT(*) count FROM api_failures WHERE created>=? GROUP BY key_id,status,code ORDER BY count DESC LIMIT 40').all(since),
  recent:db.prepare('SELECT key_id,path,model,status,code,created FROM api_failures ORDER BY created DESC LIMIT 50').all(),
  checked_at:Date.now()
 };
}
export function startDiagnosticsCleanup(db){
 const timer=setInterval(()=>purgeDiagnostics(db),6*3600000);
 timer.unref();
}
