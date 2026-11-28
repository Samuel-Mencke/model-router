import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {initDiagnostics,logFailure,diagnostics,purgeDiagnostics} from '../api-diagnostics.mjs';

test('failure diagnostics retain only metadata, not prompt content or API keys',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  initDiagnostics(db);
  logFailure(db,{keyId:4,path:'/v1/chat/completions',model:'glm-5.3',status:413,code:'payload_too_large',secret:'sk-PRIVATE'});
  const report=diagnostics(db);
  assert.equal(report.summary[0].count,1);
  assert.equal(report.by_key[0].key_id,4);
  assert.equal(report.recent[0].code,'payload_too_large');
  assert.equal(report.includes_prompts,false);
  assert.ok(!JSON.stringify(report).includes('sk-PRIVATE'));
  assert.ok(!db.prepare('PRAGMA table_info(api_failures)').all().some(c=>/content|prompt|secret|response/i.test(c.name)));
 }finally{db.close()}
});
