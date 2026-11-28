import assert from 'node:assert/strict';
import test from 'node:test';
import {resolveReasoning} from '../reasoning.mjs';
import {prepare} from '../protocol-adapters.mjs';
import {subagentGuidance} from '../subagent-policy.mjs';

const profiles=[
 {alias:'glm-5.3',upstream:'glm-5.3',reasoning:'medium'},
 {alias:'glm-5.3-flash',upstream:'glm-5.3-flash',reasoning:'none'},
];
const inputs={
 chat:{messages:[{role:'user',content:'Answer 2+2'}],max_tokens:80},
 responses:{input:'Answer 2+2',max_output_tokens:80},
 anthropic:{messages:[{role:'user',content:'Answer 2+2'}],max_tokens:80}
};
test('low high max from request overrides profile for all protocols and models',()=>{
 for(const profile of profiles)for(const kind of Object.keys(inputs))for(const level of ['low','high','max']){
  const raw={...inputs[kind],reasoning_effort:level};
  const resolved=resolveReasoning(raw,profile);
  const prompt=subagentGuidance({...profile,reasoning:resolved.effective});
  const request=prepare(kind,raw,profile,prompt);
  assert.equal(request.reasoning_effort,level,kind+' '+level);
  assert.deepEqual(request.thinking,{type:'enabled'});
  assert.ok(request.messages[0].content.includes('Reasoning effort: '+level));
 }
});
test('OpenAI Responses reasoning.effort and Anthropic output_config.effort map properly',()=>{
 const profile=profiles[0];
 const inputsToCheck=[
  ['responses',{...inputs.responses,reasoning:{effort:'high'}},'high'],
  ['responses',{...inputs.responses,reasoning:{effort:'low'}},'low'],
  ['anthropic',{...inputs.anthropic,output_config:{effort:'max'}},'max'],
  ['chat',{...inputs.chat,reasoning_effort:'max'},'max']
 ];
 for(const [kind,data,effort] of inputsToCheck){
  const res=resolveReasoning(data,profile);
  assert.equal(res.effective,effort);
  assert.equal(prepare(kind,data,profile,'').reasoning_effort,effort);
 }
});
test('legacy medium and xhigh map safely; profile none means provider default max',()=>{
 const p=profiles[0];
 const medium=resolveReasoning({reasoning_effort:'medium'},p);
 assert.equal(medium.effective,'high');
 assert.equal(medium.normalized,true);
 assert.equal(resolveReasoning({reasoning_effort:'xhigh'},p).effective,'max');
 assert.equal(resolveReasoning({},p).effective,'high');
 assert.equal(resolveReasoning({},profiles[1]).effective,'max');
});
test('invalid effort, explicit disabled thinking, and conflicting fields fail with 400',()=>{
 const p=profiles[0];
 for(const data of [
  {reasoning_effort:'none'},{reasoning_effort:'minimal'},
  {reasoning_effort:'off'},{reasoning_effort:'ultra'},
  {reasoning_effort:5},{thinking:{type:'disabled'}},
  {reasoning_effort:'low',reasoning:{effort:'high'}},
 ]){
  assert.throws(()=>resolveReasoning(data,p),error=>error.status===400);
 }
});
test('clear_thinking is forwarded without interfering with reasoning effort',()=>{
 const profile=profiles[0];
 const input={...inputs.chat,thinking:{type:'enabled',clear_thinking:false},reasoning_effort:'max'};
 const request=prepare('chat',input,profile,'');
 assert.equal(request.thinking.clear_thinking,false);
 assert.equal(request.reasoning_effort,'max');
});
