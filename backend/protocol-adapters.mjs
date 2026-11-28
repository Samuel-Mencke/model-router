import crypto from 'node:crypto';
import {normalizeToolArguments} from './tool-json.mjs';
import {resolveReasoning} from './reasoning.mjs';
export {normalizeToolArguments} from './tool-json.mjs';
export {relayStream} from './stream-relay.mjs';

const uid=(prefix)=>prefix+crypto.randomBytes(12).toString('hex');
function normalizeToolCalls(calls) {
 return (calls||[]).map(t=>{
  if(!t?.function?.name)throw new Error('Provider tool-call has no function name');
  return {...t,type:'function',id:t.id||uid('call_'),function:{
   ...t.function,arguments:normalizeToolArguments(t.function.arguments)
  }};
 });
}
function invalid(message){const e=new Error(message);e.status=400;return e;}
function textParts(value){
 if(typeof value==='string')return value;
 if(!Array.isArray(value))return '';
 return value.filter(x=>x&&['text','input_text','output_text'].includes(x.type)).map(x=>x.text||'').join('\n');
}
function normalizeMessages(messages){
 if(!Array.isArray(messages)||!messages.length)throw invalid('messages must contain at least one item');
 return messages;
}
function toOpenAITools(tools){
 if(!tools)return undefined;
 if(!Array.isArray(tools))throw invalid('tools must be an array');
 return tools.map(t=>{
  if(!t||!['function','custom'].includes(t.type))throw invalid('Only function tools are supported');
  if(t.type==='custom')throw invalid('Custom tool type is not supported');
  return {type:'function',function:{name:t.name,description:t.description||'',parameters:t.parameters||{type:'object',properties:{}}}};
 });
}
function fromResponses(input){
 if(typeof input==='string')return [{role:'user',content:input}];
 if(!Array.isArray(input)||!input.length)throw invalid('Responses input must be text or a nonempty message array');
 const out=[];
 for(const msg of input){
  if(msg.type==='function_call_output'){
   out.push({role:'tool',tool_call_id:msg.call_id,content:typeof msg.output==='string'?msg.output:JSON.stringify(msg.output)});
   continue;
  }
  if(msg.type==='function_call'){
   const call={id:msg.call_id||uid('call_'),type:'function',function:{name:msg.name,arguments:normalizeToolArguments(msg.arguments)}};
   const last=out[out.length-1];
   if(last?.role==='assistant'&&Array.isArray(last.tool_calls))last.tool_calls.push(call);
   else out.push({role:'assistant',content:null,tool_calls:[call]});
   continue;
  }
  if(['reasoning','item_reference'].includes(msg.type))continue;
  if(!['user','assistant','system','developer'].includes(msg.role))throw invalid('Unsupported Responses input item');
  let content=msg.content;
  if(Array.isArray(content)) {
   const items=[];
   for(const part of content){
    if(['input_text','output_text','text'].includes(part.type))items.push({type:'text',text:part.text||''});
    else if(part.type==='input_image'){
     if(typeof part.image_url!=='string')throw invalid('Only image_url image inputs are supported');
     items.push({type:'image_url',image_url:{url:part.image_url}});
    } else throw invalid('Unsupported Responses content block: '+String(part.type));
   }
   content=items;
  }
  out.push({role:msg.role,content});
 }
 return out;
}
function anthroContent(blocks,role){
 if(typeof blocks==='string')return [{role,content:blocks}];
 if(!Array.isArray(blocks))throw invalid('Invalid Anthropic message content');
 const content=[];
 const toolCalls=[];
 const toolResults=[];
 for(const block of blocks){
  if(block.type==='text'){
   content.push({type:'text',text:block.text||''});
  }else if(block.type==='tool_result'){
   if(role!=='user')throw invalid('tool_result is only valid in a user message');
   if(!block.tool_use_id)throw invalid('tool_result missing tool_use_id');
   toolResults.push({
    role:'tool',
    tool_call_id:block.tool_use_id,
    content:textParts(block.content)||JSON.stringify(block.content??'')
   });
  }else if(block.type==='tool_use'){
   if(role!=='assistant')throw invalid('tool_use is only valid in an assistant message');
   toolCalls.push({
    id:block.id||uid('toolu_'),
    type:'function',
    function:{name:block.name,arguments:JSON.stringify(block.input||{})}
   });
  }else if(block.type==='image'){
   if(block.source?.type!=='base64')throw invalid('Only Anthropic base64 images are supported');
   content.push({type:'image_url',image_url:{
    url:'data:'+block.source.media_type+';base64,'+block.source.data
   }});
  }else if(['thinking','redacted_thinking'].includes(block.type)){
   continue;
  }else{
   throw invalid('Unsupported Anthropic content block: '+String(block.type));
  }
 }
 const messageContent=content.length===1&&content[0].type==='text'?content[0].text:content;
 if(role==='assistant'){
  return [{role:'assistant',content:messageContent.length?messageContent:null,
   ...(toolCalls.length?{tool_calls:toolCalls}:{})}];
 }
 const messages=[...toolResults];
 if(content.length||!toolResults.length)messages.push({role:'user',content:messageContent});
 return messages;
}
export function prepare(kind,body,profile,prompt){
 if(!body||typeof body!=='object'||Array.isArray(body))throw invalid('Expected JSON request object');
 if(kind==='responses'&&(body.compaction||body.context_management?.edits?.some?.(x=>String(x.type).includes('compact')))){
  const e=invalid('Native OpenAI opaque compaction state cannot be created by this GLM gateway; use client-side compaction');e.status=501;throw e;
 }
 if(kind==='anthropic'&&(body.compaction||body.context_management?.edits?.some?.(x=>String(x.type).includes('compact')))){
  const e=invalid('Native Anthropic signed compaction blocks are not available through GLM; use client-side compaction');e.status=501;throw e;
 }
 if(kind==='responses'&&(body.previous_response_id||body.conversation||body.background||body.input_audio||body.audio))
  throw invalid('Stateful conversations, background jobs and audio are not supported by this gateway');
 let messages,system=(prompt||''),maxTokens,options={};
 if(kind==='chat'){
  messages=normalizeMessages(body.messages);
  maxTokens=body.max_tokens??body.max_completion_tokens??2048;
  for(const k of ['temperature','top_p','tools','tool_choice','response_format','stop','presence_penalty','frequency_penalty'])if(body[k]!==undefined)options[k]=body[k];
 }else if(kind==='responses'){
  messages=fromResponses(body.input);
  if(body.instructions)system+='\n'+textParts(body.instructions);
  maxTokens=body.max_output_tokens??2048;
  if(body.tools)options.tools=toOpenAITools(body.tools);
  if(body.tool_choice){
   const choice=body.tool_choice;
   options.tool_choice=choice?.type==='function'&&choice?.name
    ?{type:'function',function:{name:choice.name}}:choice;
  }
  for(const k of ['temperature','top_p'])if(body[k]!==undefined)options[k]=body[k];
  if(body.text?.format?.type==='json_schema'){
   const f=body.text.format;
   options.response_format={type:'json_schema',json_schema:{name:f.name||'response',schema:f.schema,strict:f.strict??true}};
  }
 }else if(kind==='anthropic'){
  if(!Array.isArray(body.messages)||body.messages.length<1)throw invalid('messages are required');
  if(body.system)system+='\n'+textParts(body.system);
  messages=[];
  for(const m of body.messages){
   if(!['user','assistant'].includes(m.role))throw invalid('Invalid Anthropic message role');
   messages.push(...anthroContent(m.content,m.role));
  }
  maxTokens=body.max_tokens;
  if(body.tools){
   if(!Array.isArray(body.tools))throw invalid('tools must be an array');
   options.tools=body.tools.map(t=>({type:'function',function:{name:t.name,description:t.description||'',parameters:t.input_schema||{type:'object',properties:{}}}}));
  }
  const choice=body.tool_choice;
  if(choice?.type==='any')options.tool_choice='required';
  else if(choice?.type==='tool')options.tool_choice={type:'function',function:{name:choice.name}};
  else if(choice?.type==='none')options.tool_choice='none';
  else if(choice?.type==='auto')options.tool_choice='auto';
  if(body.temperature!==undefined)options.temperature=body.temperature;
  if(body.top_p!==undefined)options.top_p=body.top_p;
  if(body.stop_sequences)options.stop=body.stop_sequences;
 }else throw invalid('Unknown protocol');
 // Some Anthropic/OpenAI coding clients request 16k–32k output tokens.
 // The gateway no longer imposes an artificial 8192-token limit.
 if(typeof maxTokens==='string' && /^[0-9]+$/.test(maxTokens.trim()))maxTokens=Number(maxTokens);
 if(maxTokens===null||maxTokens===undefined)maxTokens=2048;
 if(!Number.isSafeInteger(maxTokens)||maxTokens<1)throw invalid('max_tokens must be a positive integer');
 // GLM provider limits may vary by model/tier; pass valid sizes to the provider
 // and surface a provider error if the model cannot satisfy its limit.
 if(maxTokens>131072)throw invalid('max_tokens exceeds maximum supported request value (131072)');
 const request={...options,model:profile.upstream,
  messages:[...(system.trim()?[{role:'system',content:system.trim()}]:[]),...messages],
  max_tokens:maxTokens,stream:body.stream===true};
 // GLM-5.3 and GLM-5.3-FLASH always think; the true supported levels are low/high/max.
 // API request-level effort overrides the model's saved default.
 const resolved=resolveReasoning(body,profile);
 request.thinking=resolved.thinking;
 request.reasoning_effort=resolved.effective;
 if(request.stream)request.stream_options={include_usage:true};
 return request;
}
const usageFrom=(d)=>({input_tokens:d?.prompt_tokens||0,output_tokens:d?.completion_tokens||0});
function convertTools(message){
 return normalizeToolCalls(message.tool_calls).map(t=>({
  type:'tool_use',id:t.id,name:t.function.name,
  input:JSON.parse(t.function.arguments)
 }));
}
export function finishReason(reason,tools=false){
 if(tools||reason==='tool_calls')return 'tool_use';
 if(reason==='length')return 'max_tokens';
 return 'end_turn';
}
function mkResponse(data,alias){
 const id=uid('resp_'),ts=Math.floor(Date.now()/1000);
 const content=data.choices?.[0]?.message?.content||'';
 const rawReasoning=data.choices?.[0]?.message?.reasoning_content||'';
 const toolCalls=normalizeToolCalls(data.choices?.[0]?.message?.tool_calls);
 const output=[];
 // This is raw GLM reasoning, not an OpenAI-generated reasoning *summary*.
 if(rawReasoning)output.push({type:'reasoning',id:uid('rs_'),status:'completed',
  summary:[],content:[{type:'reasoning_text',text:rawReasoning}]});
 if(content)output.push({type:'message',id:uid('msg_'),status:'completed',role:'assistant',content:[{type:'output_text',text:content,annotations:[]}]});
 for(const tool of toolCalls)output.push({type:'function_call',id:uid('fc_'),call_id:tool.id||uid('call_'),name:tool.function?.name,arguments:tool.function?.arguments||'{}',status:'completed'});
 const input=data.usage?.prompt_tokens||0, out=data.usage?.completion_tokens||0;
 return {id,object:'response',created_at:ts,status:'completed',model:alias,output,output_text:content,
  error:null,incomplete_details:null,instructions:null,parallel_tool_calls:true,store:false,
  usage:{input_tokens:input,output_tokens:out,total_tokens:input+out,
   input_tokens_details:{cached_tokens:data.usage?.prompt_tokens_details?.cached_tokens||0},
   output_tokens_details:{reasoning_tokens:data.usage?.completion_tokens_details?.reasoning_tokens||0}}};
}
function mkAnthropic(data,alias){
 const msg=data.choices?.[0]?.message||{},u=usageFrom(data.usage);
 const content=[...(msg.content?[{type:'text',text:msg.content}]:[]),...convertTools(msg)];
 return {id:uid('msg_'),type:'message',role:'assistant',model:alias,
  content,stop_reason:finishReason(data.choices?.[0]?.finish_reason,Boolean(msg.tool_calls?.length)),stop_sequence:null,
  usage:{...u,cache_creation_input_tokens:0,cache_read_input_tokens:0}};
}
export function convert(kind,data,alias){
 if(kind==='responses')return mkResponse(data,alias);
 if(kind==='anthropic')return mkAnthropic(data,alias);
 const first=data.choices?.[0]?.message;
 if(first?.tool_calls?.length)first.tool_calls=normalizeToolCalls(first.tool_calls);
 if(data.model)data.model=alias;
 return data;
}
