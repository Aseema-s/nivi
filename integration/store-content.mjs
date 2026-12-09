import {localState} from './state-storage.mjs';
import {join,isAbsolute} from 'node:path';
import {HttpError} from './zoho.mjs';
const fields={headline:70,message:160};
const blank=()=>({enabled:false,headline:'',message:''});
export function validateStoreContent(row){
 if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.enabled!=='boolean')throw new HttpError(422,'Choose whether to show this announcement.');
 const result={enabled:row.enabled};
 for(const [name,limit] of Object.entries(fields)){
  if(typeof row[name]!=='string'||row[name].length>limit||/[\x00-\x1f\x7f]/.test(row[name]))throw new HttpError(422,'Use a single line of plain text within the stated limits.');
  result[name]=row[name].trim();
 }
 if(result.enabled&&!result.headline)throw new HttpError(422,'A visible banner needs a headline.');
 return result;
}
export function storeContent(folder,state=localState){
 if(!isAbsolute(folder))throw Error('Use an absolute editorial data path.');
 const file=join(folder,'content.json');
 async function read(){
  try{return validateStoreContent(JSON.parse(await state.read(file,'utf8')))}
  catch(e){if(e.code==='ENOENT')return blank();throw new HttpError(503,'Store content is temporarily unavailable.');}
 }
 async function save(input){
  const value=validateStoreContent(input);
  await state.write(file,JSON.stringify(value));
  return value;
 }
 return {read,save};
}
