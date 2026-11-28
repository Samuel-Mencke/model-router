const ZAI_QUOTA_URL='https://api.z.ai/api/monitor/usage/quota/limit';
const SUCCESS_TTL_MS=60000;
const ERROR_TTL_MS=20000;
let cached=null;
let cachedUntil=0;
let pending=null;

const finite=x=>typeof x==='number'&&Number.isFinite(x);
const validTime=x=>{
 const n=Number(x);
 return Number.isFinite(n)&&n>946684800000&&n<4102444800000?n:null;
};
const percent=x=>finite(x)?Math.min(100,Math.max(0,Number(x))):null;

export function parseQuotaResponse(payload,at=Date.now()){
 if(!payload||typeof payload!=='object'||payload.success===false)throw Error('invalid_quota_response');
 const data=payload.data;
 if(!data||typeof data!=='object'||!Array.isArray(data.limits))throw Error('missing_quota_limits');
 const pick=(unit,number)=>data.limits.find(x=>
  x&&Number(x.unit)===unit&&Number(x.number)===number&&
  (x.type==='TOKENS_LIMIT'||x.type==='CREDIT_LIMIT'||x.type==='TIME_LIMIT'));
 const five=pick(3,5);
 if(!five)throw Error('five_hour_window_missing');
 const normalize=item=>{
  const usage=finite(item.currentValue)?item.currentValue:finite(item.used)?item.used:null;
  const limit=finite(item.usage)?item.usage:finite(item.limit)?item.limit:null;
  const computed=usage!==null&&limit!==null&&limit>0?usage/limit*100:null;
  const used=percent(item.percentage??computed);
  if(used===null)throw Error('quota_percentage_missing');
  return {
   used_percent:Math.round(used*100)/100,
   remaining_percent:Math.round((100-used)*100)/100,
   resets_at:validTime(item.nextResetTime??item.reset_at),
   unit:'percent'
  };
 };
 const weekly=pick(6,1);
 return {
  available:true,source:'zai_coding_plan',plan:typeof data.level==='string'?data.level:null,
  five_hour:normalize(five),
  weekly:weekly?normalize(weekly):null,
  fetched_at:at
 };
}
export function unavailableQuota(error='provider_unavailable'){
 return {available:false,source:'zai_coding_plan',five_hour:null,weekly:null,
  fetched_at:Date.now(),error};
}
export async function queryQuota(key,{fetcher=fetch,now=Date.now}={}){
 if(!key)return unavailableQuota('not_configured');
 const at=now();
 const response=await fetcher(ZAI_QUOTA_URL,{
  headers:{Authorization:'Bearer '+key,Accept:'application/json'},
  signal:AbortSignal.timeout(10000)
 });
 if(!response.ok)throw Error('quota_http_'+response.status);
 const body=await response.json();
 return parseQuotaResponse(body,at);
}
export async function getQuota(key,{force=false}={}){
 const now=Date.now();
 if(!force&&cached&&cachedUntil>now)return cached;
 if(pending)return pending;
 pending=(async()=>{
  try{
   const result=await queryQuota(key);
   cached=result;cachedUntil=Date.now()+SUCCESS_TTL_MS;
   return result;
  }catch(e){
   // Never log bearer keys or raw provider bodies.
   console.error('zai_quota_error',e instanceof Error?e.message.split(':')[0]:'unknown');
   cached=unavailableQuota('provider_unavailable');
   cachedUntil=Date.now()+ERROR_TTL_MS;
   return cached;
  }finally{pending=null;}
 })();
 return pending;
}
