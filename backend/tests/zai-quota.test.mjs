import assert from 'node:assert/strict';
import test from 'node:test';
import {parseQuotaResponse,queryQuota} from '../zai-quota.mjs';

test('Coding Plan legacy 5-hour percentage is read from unit 3 number 5',()=>{
 const input={success:true,data:{level:'lite',limits:[
  {type:'TIME_LIMIT',unit:5,number:1,percentage:0},
  {type:'TOKENS_LIMIT',unit:3,number:5,usage:100,currentValue:1,percentage:1,nextResetTime:1795354294030}
 ]}};
 const result=parseQuotaResponse(input,Date.UTC(2026,10,22));
 assert.equal(result.available,true);
 assert.equal(result.five_hour.used_percent,1);
 assert.equal(result.five_hour.remaining_percent,99);
 assert.equal(result.five_hour.resets_at,1795354294030);
 assert.equal(result.weekly,null);
 assert.equal(result.plan,'lite');
});
test('new plan credit allowance and weekly quotas normalize without guessing',()=>{
 const value=parseQuotaResponse({success:true,data:{limits:[
  {type:'CREDIT_LIMIT',unit:3,number:5,currentValue:42,usage:100},
  {type:'CREDIT_LIMIT',unit:6,number:1,currentValue:10,usage:200}
 ]}});
 assert.equal(value.five_hour.used_percent,42);
 assert.equal(value.weekly.used_percent,5);
});
test('missing 5-hour limit is an error, never 0%',()=>{
 for(const input of [{success:true,data:{limits:[]}}, {success:false,data:{limits:[{unit:3,number:5,percentage:25}]}}]){
  assert.throws(()=>parseQuotaResponse(input));
 }
});
test('remote fetch uses server secret and safely maps returned percentage',async()=>{
 let calls=0;
 const fetcher=async(url,opts)=>{
  calls++;
  assert.equal(url,'https://api.z.ai/api/monitor/usage/quota/limit');
  assert.equal(opts.headers.Authorization,'Bearer PRIVATE_TEST_KEY');
  return {ok:true,json:async()=>({success:true,data:{limits:[{type:'TOKENS_LIMIT',unit:3,number:5,percentage:84}]}})};
 };
 const result=await queryQuota('PRIVATE_TEST_KEY',{fetcher,now:()=>1000});
 assert.equal(result.five_hour.used_percent,84);
 assert.equal(calls,1);
 assert.ok(!JSON.stringify(result).includes('PRIVATE_TEST_KEY'));
});
