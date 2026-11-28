import crypto from 'node:crypto';
import {extractCacheUsage} from './pricing.mjs';
import { normalizeToolArguments } from './tool-json.mjs';

const uid=(prefix)=>prefix+crypto.randomBytes(12).toString('hex');
function event(res,type,value,anthropic=false){
 res.write((anthropic?'event: '+type+'\n':'')+'data: '+JSON.stringify(value)+'\n\n');
}

export async function relayStream(kind,upstream,res,alias){
 const decoder=new TextDecoder();
 let pending='',input=0,output=0,content='',reasoning='',stop='stop';
 let cached_input_tokens=0,cache_reported=0;
 let startedText=false,startedReasoning=false,finishedReasoning=false,seq=0,providerId=uid('chatcmpl_'),created=Math.floor(Date.now()/1000);
 const responseId=uid('resp_'),messageId=uid('msg_'),reasoningId=uid('rs_');
 const messageOutputIndex=()=>startedReasoning?1:0;
 function finishReasoning(){
  if(!startedReasoning||finishedReasoning)return;
  if(kind==='responses'){
   const part={type:'reasoning_text',text:reasoning};
   sendResponses('response.reasoning_text.done',{item_id:reasoningId,output_index:0,content_index:0,text:reasoning});
   sendResponses('response.content_part.done',{item_id:reasoningId,output_index:0,content_index:0,part});
   sendResponses('response.output_item.done',{output_index:0,item:{id:reasoningId,type:'reasoning',status:'completed',summary:[],content:[part]}});
  }
  finishedReasoning=true;
 }
 const tools=new Map();
 const sendAnthropic=(type,payload)=>event(res,type,payload,true);
 const sendResponses=(type,payload)=>event(res,type,{type,sequence_number:++seq,...payload});

 if(kind==='anthropic'){
  sendAnthropic('message_start',{type:'message_start',
   message:{id:messageId,type:'message',role:'assistant',model:alias,
    content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:0,output_tokens:0}}});
 }else if(kind==='responses'){
  const response={id:responseId,object:'response',created_at:created,status:'in_progress',
   model:alias,output:[],error:null,incomplete_details:null};
  sendResponses('response.created',{response});
  sendResponses('response.in_progress',{response});
 }

 function bufferCall(chunk){
  const id=Number.isInteger(chunk.index)?chunk.index:tools.size;
  if(!tools.has(id))tools.set(id,{index:id,id:'',name:'',arguments:''});
  const call=tools.get(id);
  if(chunk.id)call.id=chunk.id;
  const name=chunk.function?.name||'';
  if(name){
   if(!call.name)call.name=name;
   else if(name===call.name){}
   else if(name.startsWith(call.name))call.name=name;
   else call.name+=name;
  }
  const part=chunk.function?.arguments;
  if(part!==undefined&&part!==null&&part!==''){
   const value=typeof part==='string'?part:JSON.stringify(part);
   if(value.startsWith(call.arguments))call.arguments=value;
   else call.arguments+=value;
  }
 }

 function processFrame(frame){
  const lines=frame.split('\n').filter(line=>line.startsWith('data:'));
  if(!lines.length)return;
  const text=lines.map(line=>line.slice(5).trimStart()).join('\n').trim();
  if(!text||text==='[DONE]')return;
  let payload;
  try{payload=JSON.parse(text)}
  catch{throw new Error('Upstream sent malformed SSE JSON frame')}
  if(payload.error)throw new Error('Upstream emitted a streamed API error');
  if(payload.id)providerId=payload.id;
  if(payload.created)created=payload.created;
  if(payload.usage){
   input=payload.usage.prompt_tokens||0;
   output=payload.usage.completion_tokens||0;
   const cache=extractCacheUsage(payload.usage);
   cached_input_tokens=cache.cached_input_tokens;
   cache_reported=cache.cache_reported;
  }
  const choice=payload.choices?.[0];
  if(!choice){
   if(kind==='chat'&&payload.usage)event(res,'usage',{...payload,model:alias});
   return;
  }
  if(choice.finish_reason)stop=choice.finish_reason;
  const delta=choice.delta||{};
  const textDelta=typeof delta.content==='string'?delta.content:'';
  const reasoningDelta=typeof delta.reasoning_content==='string'?delta.reasoning_content:'';
  for(const tool of delta.tool_calls||[])bufferCall(tool);
  if(reasoningDelta){
   if(kind==='responses'){
    if(!startedReasoning){
     startedReasoning=true;
     sendResponses('response.output_item.added',{output_index:0,item:{id:reasoningId,type:'reasoning',status:'in_progress',summary:[],content:[]}});
     sendResponses('response.content_part.added',{item_id:reasoningId,output_index:0,content_index:0,part:{type:'reasoning_text',text:''}});
    }
    sendResponses('response.reasoning_text.delta',{item_id:reasoningId,output_index:0,content_index:0,delta:reasoningDelta});
   }
   reasoning+=reasoningDelta;
  }
  if(textDelta){
   if(kind==='responses')finishReasoning();
   if(kind==='anthropic'){
    if(!startedText){
     startedText=true;
     sendAnthropic('content_block_start',{type:'content_block_start',index:0,content_block:{type:'text',text:''}});
    }
    sendAnthropic('content_block_delta',{type:'content_block_delta',index:0,delta:{type:'text_delta',text:textDelta}});
   }else if(kind==='responses'){
    if(!startedText){
     startedText=true;
     sendResponses('response.output_item.added',{output_index:messageOutputIndex(),item:{id:messageId,type:'message',role:'assistant',status:'in_progress',content:[]}});
     sendResponses('response.content_part.added',{item_id:messageId,output_index:messageOutputIndex(),content_index:0,part:{type:'output_text',text:'',annotations:[]}});
    }
    sendResponses('response.output_text.delta',{item_id:messageId,output_index:messageOutputIndex(),content_index:0,delta:textDelta,logprobs:[]});
   }
   content+=textDelta;
  }
  if(kind==='chat'){
   // Never leak an unfinished JSON fragment to a tool-running client.
   const cleanDelta={...delta};
   delete cleanDelta.tool_calls;
   const hasDelta=Object.keys(cleanDelta).length>0;
   if(hasDelta){
    event(res,'chat',{...payload,model:alias,choices:[{...choice,delta:cleanDelta,finish_reason:null}]});
   }
  }
 }

 for await(const chunk of upstream.body){
  pending+=decoder.decode(chunk,{stream:true});
  pending=pending.replace(/\r\n/g,'\n');
  let boundary;
  while((boundary=pending.indexOf('\n\n'))!==-1){
   const frame=pending.slice(0,boundary);
   pending=pending.slice(boundary+2);
   processFrame(frame);
  }
  if(pending.length>1048576)throw new Error('Upstream SSE frame exceeds 1 MiB');
 }
 pending+=decoder.decode();
 pending=pending.replace(/\r\n/g,'\n').trim();
 if(pending)processFrame(pending);
 if(stop==='length'&&tools.size)throw new Error('Upstream truncated tool-call JSON; cannot safely execute');

 const calls=[...tools.values()].sort((a,b)=>a.index-b.index).map(t=>{
  if(!t.name)throw new Error('Upstream tool call is missing a function name');
  return {index:t.index,id:t.id||uid('call_'),type:'function',function:{name:t.name,arguments:normalizeToolArguments(t.arguments)}};
 });

 if(kind==='chat'){
  if(calls.length){
   event(res,'chat',{id:providerId,object:'chat.completion.chunk',created,model:alias,
    choices:[{index:0,delta:{tool_calls:calls},finish_reason:null}]});
  }
  event(res,'chat',{id:providerId,object:'chat.completion.chunk',created,model:alias,
   choices:[{index:0,delta:{},finish_reason:calls.length?'tool_calls':stop}]});
  res.write('data: [DONE]\n\n');
 }else if(kind==='anthropic'){
  if(startedText)sendAnthropic('content_block_stop',{type:'content_block_stop',index:0});
  let blockIndex=startedText?1:0;
  for(const call of calls){
   const parsed=JSON.parse(call.function.arguments);
   sendAnthropic('content_block_start',{type:'content_block_start',index:blockIndex,
    content_block:{type:'tool_use',id:call.id,name:call.function.name,input:{}}});
   sendAnthropic('content_block_delta',{type:'content_block_delta',index:blockIndex,
    delta:{type:'input_json_delta',partial_json:JSON.stringify(parsed)}});
   sendAnthropic('content_block_stop',{type:'content_block_stop',index:blockIndex});
   blockIndex++;
  }
  sendAnthropic('message_delta',{type:'message_delta',
   delta:{stop_reason:calls.length?'tool_use':stop==='length'?'max_tokens':'end_turn',stop_sequence:null},
   usage:{output_tokens:output}});
  sendAnthropic('message_stop',{type:'message_stop'});
 }else if(kind==='responses'){
  finishReasoning();
  const items=[];
  if(startedReasoning)items.push({type:'reasoning',id:reasoningId,status:'completed',summary:[],content:[{type:'reasoning_text',text:reasoning}]});
  if(startedText){
   const part={type:'output_text',text:content,annotations:[]};
   sendResponses('response.output_text.done',{item_id:messageId,output_index:messageOutputIndex(),content_index:0,text:content,logprobs:[]});
   sendResponses('response.content_part.done',{item_id:messageId,output_index:messageOutputIndex(),content_index:0,part});
   const item={type:'message',id:messageId,role:'assistant',status:'completed',content:[part]};
   sendResponses('response.output_item.done',{output_index:messageOutputIndex(),item});
   items.push(item);
  }
  for(const call of calls){
   const item={type:'function_call',id:uid('fc_'),call_id:call.id,name:call.function.name,
    arguments:call.function.arguments,status:'completed'};
   const index=items.length;
   sendResponses('response.output_item.added',{output_index:index,
    item:{...item,status:'in_progress',arguments:''}});
   sendResponses('response.function_call_arguments.delta',{item_id:item.id,output_index:index,delta:item.arguments});
   sendResponses('response.function_call_arguments.done',{item_id:item.id,output_index:index,arguments:item.arguments});
   sendResponses('response.output_item.done',{output_index:index,item});
   items.push(item);
  }
  sendResponses('response.completed',{response:{
   id:responseId,object:'response',created_at:created,status:'completed',model:alias,output:items,
   error:null,incomplete_details:null,
   usage:{input_tokens:input,output_tokens:output,total_tokens:input+output},
   parallel_tool_calls:true,store:false
  }});
 }
 res.end();
 return {input,output,cached_input_tokens,cache_reported,text:content,tools:calls};
}
