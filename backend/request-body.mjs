const DEFAULT_LIMIT_BYTES=12*1024*1024;

export class RequestBodyError extends Error {
 constructor(status,code,message){
  super(message);this.name='RequestBodyError';this.status=status;this.code=code;
 }
}
export async function readJsonBody(req,limit=DEFAULT_LIMIT_BYTES){
 const declared=Number(req.headers?.['content-length']);
 if(Number.isFinite(declared)&&declared>limit){
  if(typeof req.resume==='function')req.resume();
  throw new RequestBodyError(413,'payload_too_large','Request exceeds maximum JSON size of '+Math.floor(limit/1048576)+' MiB');
 }
 let total=0;
 const chunks=[];
 try{
  for await(const chunk of req){
   total+=chunk.length;
   if(total>limit){
    if(typeof req.resume==='function')req.resume();
    throw new RequestBodyError(413,'payload_too_large','Request exceeds maximum JSON size of '+Math.floor(limit/1048576)+' MiB');
   }
   chunks.push(chunk);
  }
 }catch(e){
  if(e instanceof RequestBodyError)throw e;
  throw new RequestBodyError(400,'incomplete_body','Request body was interrupted or could not be read');
 }
 if(total===0)throw new RequestBodyError(400,'invalid_json','Empty JSON body');
 try{
  return JSON.parse(Buffer.concat(chunks,total).toString('utf8'));
 }catch{
  throw new RequestBodyError(400,'invalid_json','Malformed JSON body');
 }
}
