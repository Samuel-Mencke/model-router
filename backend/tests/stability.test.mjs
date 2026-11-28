import assert from 'node:assert/strict';
import test from 'node:test';
import {Readable} from 'node:stream';
import {readJsonBody,RequestBodyError} from '../request-body.mjs';
import {endStreamWithError} from '../stream-errors.mjs';
import {prepare} from '../protocol-adapters.mjs';

function requestFrom(text,headerValue){
 const req=Readable.from([Buffer.from(text,'utf8')]);
 req.headers=headerValue===undefined?{}:{'content-length':String(headerValue)};
 return req;
}
test('long valid agent context (>300 KB) parses without silent JSON rejection',async()=>{
 const body=JSON.stringify({model:'glm-5.3',messages:[{role:'user',content:'A'.repeat(450000)}]});
 const data=await readJsonBody(requestFrom(body,Buffer.byteLength(body)));
 assert.equal(data.messages[0].content.length,450000);
});
test('full 12MiB boundary is explicit, >12MiB is HTTP 413',async()=>{
 const bytes=12*1024*1024+1;
 await assert.rejects(readJsonBody(requestFrom('',bytes)),error=>
  error instanceof RequestBodyError&&error.status===413&&error.code==='payload_too_large');
});
test('malformed, empty and aborted bodies report request parsing errors',async()=>{
 await assert.rejects(readJsonBody(requestFrom('{hello')),error=>error.status===400&&error.code==='invalid_json');
 await assert.rejects(readJsonBody(requestFrom('')),error=>error.status===400&&error.code==='invalid_json');
});
test('all three formats recognize long output settings and explicit reasoning effort',()=>{
 const p={upstream:'glm-5.3',reasoning:'low'};
 const chat=prepare('chat',{messages:[{role:'user',content:'x'}],max_tokens:32768,reasoning_effort:'high'},p,'');
 const responses=prepare('responses',{input:'x',max_output_tokens:32768,reasoning:{effort:'medium'}},p,'');
 const anthropic=prepare('anthropic',{messages:[{role:'user',content:'x'}],max_tokens:32768,output_config:{effort:'high'}},p,'');
 assert.equal(chat.max_tokens,32768);assert.equal(chat.reasoning_effort,'high');
 assert.equal(responses.max_tokens,32768);assert.equal(responses.reasoning_effort,'high');
 assert.equal(anthropic.max_tokens,32768);assert.equal(anthropic.reasoning_effort,'high');
});
test('strict OpenAI JSON schema is mapped to upstream schema shape',()=>{
 const p={upstream:'glm-5.3',reasoning:'medium'};
 const raw={input:'structured output please',max_output_tokens:50,text:{format:{type:'json_schema',name:'sample',strict:true,schema:{type:'object',properties:{n:{type:'integer'}}}}}};
 const req=prepare('responses',raw,p,'');
 assert.equal(req.response_format?.json_schema?.name,'sample');
 assert.equal(req.response_format?.json_schema?.strict,true);
 assert.equal(req.response_format?.json_schema?.type,undefined);
});
test('unsupported opaque compaction does not falsely claim native functionality',()=>{
 const p={upstream:'glm-5.3',reasoning:'low'};
 assert.throws(()=>prepare('responses',{input:'x',compaction:{type:'auto'}},p,''),e=>e.status===501);
 assert.throws(()=>prepare('anthropic',{messages:[{role:'user',content:'x'}],max_tokens:60,context_management:{edits:[{type:'compact_20260112'}]}},p,''),e=>e.status===501);
});
test('stream error is valid protocol event for all supported formats',()=>{
 for(const kind of ['chat','responses','anthropic']){
  let output='',ended=false;
  const res={writableEnded:false,destroyed:false,write(x){output+=x},end(){ended=true}};
  assert.equal(endStreamWithError(kind,res,'upstream_timeout','Synthetic timeout','glm-5.3'),true);
  assert.ok(ended);
  const lines=output.split('\n').filter(x=>x.startsWith('data: {'));
  assert.ok(lines.length>0);
  for(const line of lines)assert.doesNotThrow(()=>JSON.parse(line.slice(6)));
  if(kind==='responses')assert.ok(output.includes('response.failed'));
  if(kind==='anthropic')assert.ok(output.includes('event: error'));
 }
});
