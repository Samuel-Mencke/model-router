import {jsonrepair} from 'jsonrepair';

export function normalizeToolArguments(raw){
 if(raw===undefined||raw===null||raw==='')return '{}';
 const text=typeof raw==='string'?raw:JSON.stringify(raw);
 if(Buffer.byteLength(text,'utf8')>512000)throw new Error('Tool arguments exceed 500 KiB');
 let parsed;
 try{parsed=JSON.parse(text)}
 catch{
  try{parsed=JSON.parse(jsonrepair(text))}
  catch{throw new Error('Provider returned invalid tool-call JSON that could not be repaired')}
 }
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))
  throw new Error('Provider tool-call arguments must be a JSON object');
 return JSON.stringify(parsed);
}
