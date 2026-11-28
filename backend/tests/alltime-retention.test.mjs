import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {initDataset,saveOptedInSample,datasetStats,exportDataset} from '../dataset-store.mjs';
import {getUsageSeries,getUsageRequests} from '../usage-series.mjs';

test('saved samples older than 30 days survive startup and export',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE keys(id INTEGER PRIMARY KEY,label TEXT,active INTEGER)');
  db.exec("INSERT INTO keys(id,label,active) VALUES(41,'QA Key',1)");
  initDataset(db);
  const saved=saveOptedInSample(db,{
   client:{id:41,dataset_optin:1},profile:{alias:'glm-5.3',upstream:'glm-5.3'},
   protocol:'chat',request:{messages:[{role:'user',content:'QA example'}]},
   response:{text:'QA reply'},usage:{input:5,output:2},status:200,duration:10,
   consent:'request-header'
  });
  assert.ok(saved);
  const old=Date.now()-90*86400000;
  db.prepare('UPDATE dataset_samples SET created=?').run(old);
  initDataset(db);
  assert.equal(datasetStats(db).samples,1);
  assert.equal(datasetStats(db).retention_days,null);
  assert.equal(datasetStats(db).automatic_cleanup,false);
  const line=JSON.parse(exportDataset(db).trim());
  assert.equal(line.response.text,'QA reply');
  assert.equal(db.prepare('SELECT created FROM dataset_samples').get().created,old);
 }finally{db.close()}
});
test('24-hour and all-time views aggregate all historical rows and respect key filter',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE keys(id INTEGER PRIMARY KEY,label TEXT,active INTEGER,last_request_started INTEGER,last_used INTEGER)');
  db.exec('CREATE TABLE usage(id INTEGER PRIMARY KEY,key_id INTEGER,profile TEXT,upstream TEXT,status INTEGER,input_tokens INTEGER,output_tokens INTEGER,cached_input_tokens INTEGER DEFAULT 0,cache_reported INTEGER DEFAULT 0,ms INTEGER,created INTEGER)');
  const now=Date.now();
  db.prepare("INSERT INTO keys(id,label,active,last_request_started,last_used) VALUES(1,'first',1,?,?)").run(now,now);
  db.prepare("INSERT INTO keys(id,label,active,last_request_started,last_used) VALUES(2,'second',1,?,?)").run(now,now);
  const add=db.prepare('INSERT INTO usage(key_id,profile,upstream,status,input_tokens,output_tokens,ms,created) VALUES(?,?,?,?,?,?,?,?)');
  add.run(1,'glm-5.3','glm-5.3',200,1000,400,200,now-40*86400000);
  add.run(1,'glm-5.3','glm-5.3',200,1000,400,200,now-12*3600000);
  add.run(2,'glm-5.3-flash','glm-5.3-flash',200,300,200,300,now-3*3600000);
  const all=getUsageSeries(db,new URLSearchParams('range=all&keys=all'),new Map());
  assert.equal(all.summary.requests,3);
  assert.ok(all.end_bucket-all.first_bucket+1<=123);
  assert.equal(all.summary.cost_usd,all.all_time.cost_usd);
  assert.ok(all.rows.length>0);
  const last24=getUsageSeries(db,new URLSearchParams('range=day&keys=all'),new Map());
  assert.equal(last24.summary.requests,2);
  assert.equal(last24.step_seconds,900);
  assert.equal(last24.end_bucket-last24.first_bucket+1,96);
  const filtered=getUsageSeries(db,new URLSearchParams('range=all&keys=1'),new Map());
  assert.equal(filtered.summary.requests,2);
  assert.equal(filtered.by_key.length,1);
  assert.equal(getUsageRequests(db,new URLSearchParams('range=all&keys=1')).items.length,2);
 }finally{db.close()}
});
