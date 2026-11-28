import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initDataset,datasetStats} from '../dataset-store.mjs';

test('sample timeline is computed solely from metadata without decrypting request bodies',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE keys(id INTEGER PRIMARY KEY,label TEXT)');
  initDataset(db);
  const now=Date.now();
  const statement=db.prepare('INSERT INTO dataset_samples(key_id,created,protocol,model_alias,upstream,status,iv,tag,ciphertext) VALUES(?,?,?,?,?,?,?,?,?)');
  const blob=Buffer.alloc(12,1);
  statement.run(4,now-3600000,'chat','glm-5.3','glm-5.3',200,blob,blob,Buffer.from('encrypted1'));
  statement.run(5,now-2000000,'chat','glm-5.3-flash','glm-5.3-flash',200,blob,blob,Buffer.from('encrypted2'));
  statement.run(5,now-1000000,'chat','glm-5.3-flash','glm-5.3-flash',200,blob,blob,Buffer.from('encrypted3'));
  const stats=datasetStats(db);
  assert.equal(stats.samples,3);
  assert.equal(stats.by_key.reduce((sum,row)=>sum+row.samples,0),3);
  assert.equal(stats.timeline.rows.reduce((sum,row)=>sum+row.samples,0),3);
  assert.equal(stats.by_model.reduce((sum,row)=>sum+row.samples,0),3);
  assert.ok(stats.timeline.last_bucket-stats.timeline.first_bucket<100);
  assert.equal(stats.retention_days,null);
 }finally{db.close();}
});
