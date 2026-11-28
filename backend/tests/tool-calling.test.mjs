import assert from 'node:assert/strict';
import test from 'node:test';
import {convert,prepare,relayStream} from '../protocol-adapters.mjs';
import {normalizeToolArguments} from '../tool-json.mjs';

const profile={upstream:'glm-5.3-flash',reasoning:'low'};
test('repairs common malformed tool argument JSON',()=>{
 for(const bad of ['{task:"review",}', '{"task":"review",}', '{"task":"review"']){
  assert.equal(JSON.parse(normalizeToolArguments(bad)).task,'review');
 }
 assert.throws(()=>normalizeToolArguments('just random text'),/JSON object|invalid/i);
});
test('validates tool JSON across all three non-stream formats',()=>{
 const provider={model:'glm-5.3-flash',choices:[{
  message:{content:null,tool_calls:[{id:'call_1',type:'function',function:{name:'spawn_agent',arguments:'{task:"review",}'}}]},
  finish_reason:'tool_calls'
 }]};
 const chat=convert('chat',structuredClone(provider),'glm-5.3-flash');
 assert.equal(JSON.parse(chat.choices[0].message.tool_calls[0].function.arguments).task,'review');
 const anthro=convert('anthropic',structuredClone(provider),'glm-5.3-flash');
 assert.equal(anthro.content[0].input.task,'review');
 const responses=convert('responses',structuredClone(provider),'glm-5.3-flash');
 assert.equal(JSON.parse(responses.output[0].arguments).task,'review');
});
test('preserves parallel subagents in one assistant turn',()=>{
 const anthro=prepare('anthropic',{model:'glm-5.3-flash',max_tokens:100,
  messages:[
   {role:'assistant',content:[{type:'tool_use',name:'spawn_agent',id:'x1',input:{task:'one'}},{type:'tool_use',name:'spawn_agent',id:'x2',input:{task:'two'}}]},
   {role:'user',content:[{type:'tool_result',tool_use_id:'x1',content:'one finished'},{type:'tool_result',tool_use_id:'x2',content:'two finished'}]}
  ]
 },profile,'');
 assert.equal(anthro.messages.length,3);
 assert.equal(anthro.messages[0].tool_calls.length,2);
 const response=prepare('responses',{model:'glm-5.3-flash',max_output_tokens:100,
  input:[
   {type:'reasoning',summary:[]},
   {type:'function_call',call_id:'y1',name:'spawn_agent',arguments:'{task:"one",}'},
   {type:'function_call',call_id:'y2',name:'spawn_agent',arguments:'{"task":"two"}'},
   {type:'function_call_output',call_id:'y1',output:'done'},
   {type:'function_call_output',call_id:'y2',output:'done'}
  ]
 },profile,'');
 assert.equal(response.messages.length,3);
 assert.equal(response.messages[0].tool_calls.length,2);
});
test('reassembles fragmented streaming tool calls in all formats',async()=>{
 const frames=[
  {id:'mock',choices:[{index:0,delta:{role:'assistant'},finish_reason:null}]},
  {id:'mock',choices:[{index:0,delta:{tool_calls:[{index:0,id:'call_1',function:{name:'spawn_agent',arguments:'{task:"do '}}]},finish_reason:null}]},
  {id:'mock',choices:[{index:0,delta:{tool_calls:[{index:0,function:{arguments:'the thing",}'}}]},finish_reason:null}]},
  {id:'mock',choices:[{index:0,delta:{},finish_reason:'tool_calls'}]},
  {id:'mock',choices:[],usage:{prompt_tokens:5,completion_tokens:7}}
 ];
 const wire=frames.map(e=>'data: '+JSON.stringify(e)+'\r\n\r\n').join('')+'data: [DONE]\r\n\r\n';
 for(const kind of ['chat','anthropic','responses']){
  let wireOut='';
  const body={async *[Symbol.asyncIterator](){for(let i=0;i<wire.length;i+=9)yield Buffer.from(wire.slice(i,i+9))}};
  const usage=await relayStream(kind,{body},{write(x){wireOut+=x},end(){}},'glm-5.3-flash');
  const events=wireOut.split('\n\n').flatMap(frame=>{
   const line=frame.split('\n').find(x=>x.startsWith('data: '));
   if(!line||line==='data: [DONE]')return [];
   return [JSON.parse(line.slice(6))];
  });
  let args;
  if(kind==='chat')args=events.flatMap(e=>e.choices?.[0]?.delta?.tool_calls||[])[0].function.arguments;
  else if(kind==='anthropic')args=events.find(e=>e.type==='content_block_delta'&&e.delta?.type==='input_json_delta').delta.partial_json;
  else args=events.find(e=>e.type==='response.function_call_arguments.done').arguments;
  assert.equal(JSON.parse(args).task,'do the thing');
  assert.equal(usage.input,5);
  assert.equal(usage.output,7);
 }
});


test('long agent sessions are not rejected at 100 messages',()=>{
 const many=Array.from({length:220},(_,i)=>({role:i%2?'assistant':'user',content:'turn-'+i}));
 const result=prepare('chat',{model:'glm-5.3-flash',messages:many,max_tokens:256},profile,'');
 assert.equal(result.messages.length,220);
 assert.equal(result.messages[219].content,'turn-219');
 assert.throws(()=>prepare('chat',{model:'glm-5.3-flash',messages:[]},profile,''),/at least one/i);
});

test('parallel tool results remain complete in long Anthropic sessions',()=>{
 const messages=Array.from({length:110},(_,i)=>({role:i%2?'assistant':'user',content:'turn-'+i}));
 messages.push({role:'assistant',content:[{type:'tool_use',id:'test-tool-1',name:'test',input:{}}]});
 messages.push({role:'user',content:[{type:'tool_result',tool_use_id:'test-tool-1',content:'ok'}]});
 const result=prepare('anthropic',{model:'glm-5.3-flash',messages,max_tokens:256},profile,'');
 assert.equal(result.messages.length,112);
 assert.equal(result.messages.at(-1).tool_call_id,'test-tool-1');
});
