import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {getUsageSeries} from '../usage-series.mjs';
import {subagentGuidance} from '../subagent-policy.mjs';

function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE keys(id INTEGER PRIMARY KEY,label TEXT,active INTEGER,last_request_started INTEGER,last_used INTEGER)');
 db.exec('CREATE TABLE usage(id INTEGER PRIMARY KEY,key_id INTEGER,profile TEXT,upstream TEXT,status INTEGER,input_tokens INTEGER,output_tokens INTEGER,cached_input_tokens INTEGER DEFAULT 0,cache_reported INTEGER DEFAULT 0,ms INTEGER,created INTEGER)');
 const now=Date.now();
 db.prepare('INSERT INTO keys VALUES(?,?,?,?,?)').run(4,'SamTheDev',1,now-1500,now-10000);
 db.prepare('INSERT INTO keys VALUES(?,?,?,?,?)').run(5,'y4',1,now-1100,now-9000);
 db.prepare('INSERT INTO usage(key_id,profile,upstream,status,input_tokens,output_tokens,ms,created) VALUES(?,?,?,?,?,?,?,?)')
   .run(4,'glm-5.3','glm-5.3',200,11,7,2000,now-10000);
 db.prepare('INSERT INTO usage(key_id,profile,upstream,status,input_tokens,output_tokens,ms,created) VALUES(?,?,?,?,?,?,?,?)')
   .run(5,'glm-5.3','glm-5.3',200,10,5,2100,now-9000);
 const inflight=new Map([[1,{key_id:4,profile:'glm-5.3',protocol:'chat',started:now-1500}]]);
 return {db,inflight};
}

test('per-key live tracking shows only actual active requests',()=>{
 const {db,inflight}=fixture();
 try{
  const all=getUsageSeries(db,new URLSearchParams('range=hour&keys=all'),inflight);
  assert.equal(all.summary.in_flight,1);
  const sam=all.key_activity.find(x=>x.key_id===4);
  const yusuf=all.key_activity.find(x=>x.key_id===5);
  assert.equal(sam.in_flight,1);
  assert.equal(yusuf.in_flight,0);
  assert.ok(sam.last_started && sam.last_completed);
  assert.equal(all.active_requests[0].profile,'glm-5.3');

  const onlyYusuf=getUsageSeries(db,new URLSearchParams('range=hour&keys=5'),inflight);
  assert.equal(onlyYusuf.summary.in_flight,0);
  assert.equal(onlyYusuf.key_activity.length,1);
  assert.equal(onlyYusuf.key_activity[0].key_id,5);
 }finally{db.close()}
});

test('injected subagent guidance inherits each profile without exposing credentials',()=>{
 for(const alias of ['glm-5.3','glm-5.3-uncensored','glm-5.3-flash']){
  const policy=subagentGuidance({alias,upstream:'glm-5.3',reasoning:'high'});
  assert.ok(policy.includes('Model ID: '+alias));
  assert.ok(policy.includes('Reasoning effort: high'));
  assert.ok(policy.includes((process.env.MODEL_ROUTER_ORIGIN?.split(',')[0] || 'http://localhost:3000')+'/v1'));
  assert.ok(policy.includes('NEVER copy'));
  assert.ok(policy.includes('cannot select provider/model/reasoning'));
 }
});
