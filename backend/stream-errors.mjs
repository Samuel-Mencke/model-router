export function endStreamWithError(kind,res,code,message,alias){
 if(res.writableEnded||res.destroyed)return false;
 const safe={code:String(code||'upstream_error'),message:String(message||'Generation failed')};
 try{
  if(kind==='anthropic'){
   res.write('event: error\ndata: '+JSON.stringify({
    type:'error',error:{type:'api_error',message:safe.message}
   })+'\n\n');
  }else if(kind==='responses'){
   res.write('event: response.failed\ndata: '+JSON.stringify({
    type:'response.failed',sequence_number:1,response:{
     id:'resp_error',object:'response',status:'failed',model:alias,
     output:[],error:{code:safe.code,message:safe.message},incomplete_details:null
    }
   })+'\n\n');
  }else{
   res.write('data: '+JSON.stringify({
    error:{type:'api_error',code:safe.code,message:safe.message}
   })+'\n\n');
   res.write('data: [DONE]\n\n');
  }
  res.end();return true;
 }catch{return false;}
}
