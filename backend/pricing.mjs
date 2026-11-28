export const PRICE_SOURCE='https://docs.z.ai/guides/overview/pricing';
export const PRICE_CURRENCY='USD';
export const PRICES=Object.freeze({
 'glm-5.3':Object.freeze({input:1.40,cached_input:0.26,output:4.40}),
 'glm-5.3-flash':Object.freeze({input:0.15,cached_input:0.03,output:0.50})
});
const safeInt=value=>Number.isSafeInteger(value)&&value>0?value:0;

export function extractCacheUsage(usage){
 const nested=usage?.prompt_tokens_details||usage?.input_tokens_details||{};
 const candidate=[
  nested.cached_tokens, nested.cache_read_input_tokens,
  usage?.prompt_cache_hit_tokens,usage?.cached_input_tokens,
  usage?.input_cached_tokens
 ].find(x=>Number.isSafeInteger(x)&&x>=0);
 const input=safeInt(usage?.prompt_tokens??usage?.input_tokens);
 return {cached_input_tokens:candidate===undefined?0:Math.min(input,candidate),
  cache_reported:candidate===undefined?0:1};
}
export function calculateCostMicros(row){
 if(row?.status!==undefined&&Number(row.status)!==200)return 0;
 const price=PRICES[row?.upstream];
 if(!price)return 0;
 const input=safeInt(row.input_tokens),output=safeInt(row.output_tokens);
 const cached=Math.min(input,safeInt(row.cached_input_tokens));
 // Unit conversion: USD per 1,000,000 tokens -> micro-USD per token.
 return Math.round((input-cached)*price.input+cached*price.cached_input+output*price.output);
}
export function priceBreakdown(row){
 const model=PRICES[row?.upstream];
 if(!model)return null;
 const input=safeInt(row.input_tokens),output=safeInt(row.output_tokens);
 const cached=Math.min(input,safeInt(row.cached_input_tokens));
 return {cost_usd:calculateCostMicros(row)/1e6,uncached_input_tokens:input-cached,
  cached_input_tokens:cached,output_tokens:output,cache_reported:Boolean(row.cache_reported)};
}
export function pricingCatalog(){
 return {currency:PRICE_CURRENCY,price_basis:'published_api_list_rates',source:PRICE_SOURCE,
  per_million_tokens:PRICES,caching_note:'Older requests do not contain cache-hit breakdown. Those inputs are valued at uncached rates.',not_invoice:true};
}
