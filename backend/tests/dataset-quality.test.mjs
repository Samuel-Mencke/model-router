import test from 'node:test';
import assert from 'node:assert/strict';
import {candidate,summarize} from '../dataset-quality.mjs';
const sample=(id,created,prompt,text='ok',calls=[])=>({id,created,status:200,request:{messages:[{role:'user',content:prompt}],tools:[{type:'function',function:{name:'shell'}}]},response:{text,tools:calls}});
test('deduplicates across days, includes zero days, excludes partial first and current day',()=>{
 const rows=[sample(1,'2026-11-21T22:30:00Z','A'),sample(2,'2026-11-22T12:00:00Z',' A '),sample(3,'2026-11-22T13:00:00Z','B'),sample(4,'2026-11-24T11:00:00Z','C')];
 const {stats,selected}=summarize(rows,Date.parse('2026-11-24T13:00:00Z'));
 assert.equal(stats.unique_candidates,3);assert.equal(stats.today_candidates,1);assert.equal(stats.average_daily,.5);assert.equal(stats.average_days,2);assert.deepEqual(selected,[1,3,4]);
});
test('filters invalid and unknown tool calls, accepts valid calls',()=>{
 const call=(name,args)=>({id:'c',type:'function',function:{name,arguments:args}});
 assert.equal(candidate(sample(1,'2026-11-21','A','',[call('shell','{')])),null);
 assert.equal(candidate(sample(1,'2026-11-21','A','',[call('shellshell','{}')])),null);
 assert.ok(candidate(sample(1,'2026-11-21','A','',[call('shell','{}')])));
 assert.equal(candidate(sample(1,'2026-11-21','A','')),null);
});
