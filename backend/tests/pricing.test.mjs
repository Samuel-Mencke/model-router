import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {calculateCostMicros,extractCacheUsage,pricingCatalog} from '../pricing.mjs';
import {getUsageSeries,getUsageRequests} from '../usage-series.mjs';

const approx=(a,b)=>assert.ok(Math.abs(a-b)<0.000003,'Value '+a+' does not match '+b);
test('official Z.ai API-list rates per million input, cached and output tokens',()=>{
 const p=pricingCatalog();
 assert.equal(p.currency,'USD');
 assert.equal(p.not_invoice,true);
 assert.deepEqual(p.per_million_tokens['glm-5.3'],{input:1.4,cached_input:0.26,output:4.4});
 assert.deepEqual(p.per_million_tokens['glm-5.3-flash'],{input:0.15,cached_input:0.03,output:0.5});
 approx(calculateCostMicros({upstream:'glm-5.3',input_tokens:1000000,output_tokens:1000000,status:200})/1e6,5.8);
 approx(calculateCostMicros({upstream:'glm-5.3-flash',input_tokens:1000000,output_tokens:1000000,status:200})/1e6,0.65);
});
test('cache-hit input is only priced once, at the lower cached rate',()=>{
 approx(calculateCostMicros({upstream:'glm-5.3',input_tokens:1000000,cached_input_tokens:500000,output_tokens:100000,status:200})/1e6,1.27);
 approx(calculateCostMicros({upstream:'glm-5.3-flash',input_tokens:1000000,cached_input_tokens:1000000,output_tokens:0,status:200})/1e6,0.03);
 assert.deepEqual(extractCacheUsage({prompt_tokens:400,prompt_tokens_details:{cached_tokens:350}}),{cached_input_tokens:350,cache_reported:1});
 assert.deepEqual(extractCacheUsage({prompt_tokens:400}),{cached_input_tokens:0,cache_reported:0});
 assert.deepEqual(extractCacheUsage({prompt_tokens:400,prompt_cache_hit_tokens:500}),{cached_input_tokens:400,cache_reported:1});
});
test('failed requests, unknown models and negative tokens never contribute a fabricated charge',()=>{
 assert.equal(calculateCostMicros({upstream:'glm-5.3',input_tokens:1000000,output_tokens:100,status:499}),0);
 assert.equal(calculateCostMicros({upstream:'glm-5.3',input_tokens:1000000,output_tokens:100,status:502}),0);
 assert.equal(calculateCostMicros({upstream:'unknown',input_tokens:1000000,output_tokens:100,status:200}),0);
 assert.equal(calculateCostMicros({upstream:'glm-5.3',input_tokens:-5,output_tokens:-10,status:200}),0);
});
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE keys(id INTEGER PRIMARY KEY,label TEXT,active INTEGER,last_request_started INTEGER,last_used INTEGER)');
 db.exec('CREATE TABLE usage(id INTEGER PRIMARY KEY,key_id INTEGER,profile TEXT,upstream TEXT,status INTEGER,input_tokens INTEGER,output_tokens INTEGER,cached_input_tokens INTEGER DEFAULT 0,cache_reported INTEGER DEFAULT 0,ms INTEGER,created INTEGER)');
 const now=Date.now();
 db.prepare('INSERT INTO keys VALUES(?,?,?,?,?)').run(4,'SamTheDev',1,now-1000,now);
 db.prepare('INSERT INTO keys VALUES(?,?,?,?,?)').run(5,'y4',1,now-1000,now);
 const add=db.prepare('INSERT INTO usage(key_id,profile,upstream,status,input_tokens,output_tokens,cached_input_tokens,cache_reported,ms,created) VALUES(?,?,?,?,?,?,?,?,?,?)');
 add.run(4,'glm-5.3-uncensored','glm-5.3',200,1000000,1000000,0,0,100,now-3000);
 add.run(4,'glm-5.3-flash-uncensored','glm-5.3-flash',200,1000000,1000000,1000000,1,150,now-2000);
 add.run(5,'glm-5.3','glm-5.3',200,1000000,100000,500000,1,120,now-1000);
 add.run(5,'glm-5.3','glm-5.3',499,1000000,100000,0,0,300,now);
 return db;
}
test('time buckets aggregate two upstream models for same key without dropping data',()=>{
 const db=fixture();
 try{
  const series=getUsageSeries(db,new URLSearchParams('range=hour&keys=all'),new Map());
  approx(series.summary.cost_usd,5.8+0.53+1.27);
  const a=series.by_key.find(x=>x.key_id===4),b=series.by_key.find(x=>x.key_id===5);
  approx(a.cost_usd,6.33);
  approx(b.cost_usd,1.27);
  assert.equal(series.summary.unknown_cache_requests,1);
  approx(series.by_model.find(x=>x.upstream==='glm-5.3-flash').cost_usd,0.53);
  const filtered=getUsageSeries(db,new URLSearchParams('range=hour&keys=5'),new Map());
  approx(filtered.summary.cost_usd,1.27);
  assert.equal(filtered.summary.requests,2);
  assert.ok(filtered.recent.every(x=>x.key_id===5));
  const requests=getUsageRequests(db,new URLSearchParams('range=hour&keys=4'));
  approx(requests.items.reduce((sum,x)=>sum+x.cost_usd,0),6.33);
 }finally{db.close()}
});
