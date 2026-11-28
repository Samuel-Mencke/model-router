import assert from 'node:assert/strict';
import test from 'node:test';
import {convert,relayStream} from '../protocol-adapters.mjs';

const provider={
 id:'chatcmpl_mock',model:'glm-5.3-flash',created:1790000000,
 choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:'Result 12',reasoning_content:'I multiply three and four.'}}],
 usage:{prompt_tokens:19,completion_tokens:27}
};
test('Responses non-stream includes reasoning as raw reasoning_text, never mislabeled as summary',()=>{
 const converted=convert('responses',structuredClone(provider),'glm-5.3-flash');
 assert.equal(converted.object,'response');
 assert.equal(converted.output[0].type,'reasoning');
 assert.equal(converted.output[0].content[0].type,'reasoning_text');
 assert.equal(converted.output[0].content[0].text,'I multiply three and four.');
 assert.deepEqual(converted.output[0].summary,[]);
 assert.equal(converted.output[1].type,'message');
 assert.equal(converted.output[1].content[0].text,'Result 12');
});
test('Chat non-stream keeps native reasoning_content',()=>{
 const converted=convert('chat',structuredClone(provider),'glm-5.3-flash');
 assert.equal(converted.choices[0].message.reasoning_content,'I multiply three and four.');
});
test('Responses stream emits valid reasoning_text before answer with correct output indices',async()=>{
 const frames=[
  {id:'chunk1',choices:[{index:0,delta:{role:'assistant'},finish_reason:null}]},
  {id:'chunk1',choices:[{index:0,delta:{reasoning_content:'I multiply '},finish_reason:null}]},
  {id:'chunk1',choices:[{index:0,delta:{reasoning_content:'three and four.'},finish_reason:null}]},
  {id:'chunk1',choices:[{index:0,delta:{content:'Result 12'},finish_reason:null}]},
  {id:'chunk1',choices:[{index:0,delta:{},finish_reason:'stop'}]},
  {id:'chunk1',choices:[],usage:{prompt_tokens:19,completion_tokens:27}},
 ];
 const wire=frames.map(x=>'data: '+JSON.stringify(x)+'\r\n\r\n').join('')+'data: [DONE]\r\n\r\n';
 const body={async *[Symbol.asyncIterator](){for(let i=0;i<wire.length;i+=13)yield Buffer.from(wire.slice(i,i+13));}};
 let output='',ended=false;
 await relayStream('responses',{body},{write(x){output+=x;},end(){ended=true}},'glm-5.3-flash');
 const messages=output.split('\n\n').flatMap(f=>{
  const data=f.split('\n').find(x=>x.startsWith('data: '));
  if(!data||data.includes('[DONE]'))return [];
  return [JSON.parse(data.slice(6))];
 });
 const deltas=messages.filter(x=>x.type==='response.reasoning_text.delta');
 assert.equal(deltas.map(x=>x.delta).join(''),'I multiply three and four.');
 assert.ok(messages.find(x=>x.type==='response.reasoning_text.done'));
 const response=messages.find(x=>x.type==='response.completed').response;
 assert.equal(response.output.length,2);
 assert.equal(response.output[0].type,'reasoning');
 assert.equal(response.output[1].type,'message');
 assert.equal(response.output[0].content[0].text,'I multiply three and four.');
 assert.equal(response.output[1].content[0].text,'Result 12');
 const textDelta=messages.find(x=>x.type==='response.output_text.delta');
 assert.equal(textDelta.output_index,1);
 assert.ok(ended);
});
test('No reasoning from low model does not fabricate a reasoning item',async()=>{
 const frames=[
  {choices:[{index:0,delta:{content:'OK'},finish_reason:null}]},
  {choices:[{index:0,delta:{},finish_reason:'stop'}]},
 ];
 let payload='';
 const body={async *[Symbol.asyncIterator](){yield Buffer.from(frames.map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')+'data: [DONE]\n\n')}};
 await relayStream('responses',{body},{write(x){payload+=x},end(){}},'glm-5.3-flash');
 const completed=payload.split('\n\n').filter(x=>x.includes('response.completed')).map(x=>JSON.parse(x.split('data: ')[1]))[0];
 assert.deepEqual(completed.response.output.map(x=>x.type),['message']);
});
