const ALLOWED=new Set(['low','high','max']);
const ALIASES=Object.freeze({medium:'high',xhigh:'max'});

export class ReasoningError extends Error {
 constructor(message){super(message);this.name='ReasoningError';this.status=400}
}
function readEffort(body){
 const supplied=[
  ['reasoning_effort',body.reasoning_effort],
  ['reasoning.effort',body.reasoning?.effort],
  ['output_config.effort',body.output_config?.effort],
 ].filter(([,value])=>value!==undefined&&value!==null);
 if(supplied.length>1){
  const variants=new Set(supplied.map(([,x])=>x));
  if(variants.size>1)throw new ReasoningError('Conflicting reasoning effort fields; specify one consistent value');
 }
 return supplied[0]||null;
}
function normalizeEffort(value,source){
 if(typeof value!=='string')throw new ReasoningError(source+' must be a reasoning level string');
 if(ALLOWED.has(value))return {effective:value,normalized:false};
 if(ALIASES[value])return {effective:ALIASES[value],normalized:true};
 if(['none','minimal','off','disabled'].includes(value)){
  throw new ReasoningError('GLM-5.3 always uses reasoning. Choose low, high, or max instead of '+value);
 }
 throw new ReasoningError('Unsupported reasoning effort '+value+'. Supported: low, high, max (medium maps to high; xhigh maps to max)');
}
export function resolveReasoning(body,profile){
 const thinking=body.thinking;
 if(thinking!==undefined&&thinking!==null){
  if(typeof thinking!=='object'||Array.isArray(thinking))
   throw new ReasoningError('thinking must be an object with type enabled');
  if(thinking.type!==undefined&&!['enabled','adaptive'].includes(thinking.type))
   throw new ReasoningError('GLM-5.3 thinking cannot be disabled; choose reasoning_effort: low instead');
  if(thinking.clear_thinking!==undefined&&typeof thinking.clear_thinking!=='boolean')
   throw new ReasoningError('thinking.clear_thinking must be boolean');
 }
 const choice=readEffort(body);
 if(choice){
  const result=normalizeEffort(choice[1],choice[0]);
  return {requested:choice[1],effective:result.effective,
   source:'request',normalized:result.normalized,
   thinking:{type:'enabled',...(thinking?.clear_thinking!==undefined?{clear_thinking:thinking.clear_thinking}:{})}};
 }
 const configured=profile?.reasoning;
 if(configured&&configured!=='none'&&configured!=='default'){
  const result=normalizeEffort(configured,'model default');
  return {requested:null,effective:result.effective,source:'profile',normalized:result.normalized,
   thinking:{type:'enabled',...(thinking?.clear_thinking!==undefined?{clear_thinking:thinking.clear_thinking}:{})}};
 }
 return {requested:null,effective:'max',source:'provider-default',normalized:false,
  thinking:{type:'enabled',...(thinking?.clear_thinking!==undefined?{clear_thinking:thinking.clear_thinking}:{})}};
}
