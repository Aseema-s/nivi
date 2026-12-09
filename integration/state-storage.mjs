import {randomUUID} from 'node:crypto';
import {mkdir,readFile,readdir,rename,unlink,writeFile} from 'node:fs/promises';
import {basename,dirname,isAbsolute,relative,sep} from 'node:path';

export const localState={
 read:readFile,
 list:readdir,
 remove:unlink,
 async write(file,value,{exclusive=false}={}){
  await mkdir(dirname(file),{recursive:true,mode:0o700});
  if(exclusive){
   await writeFile(file,value,{flag:'wx',mode:0o600,flush:true});
   return;
  }
  const temp=file+'.'+randomUUID()+'.tmp';
  try{
   await writeFile(temp,value,{flag:'wx',mode:0o600,flush:true});
   await rename(temp,file);
  }finally{
   await unlink(temp).catch(e=>{if(e.code!=='ENOENT')throw e});
  }
 }
};

export function createState(root,env,{fetcher=fetch}={}){
 const endpoint=env.NIVI_SUPABASE_URL,key=env.NIVI_SUPABASE_SERVICE_KEY;
 if(!endpoint&&!key)return localState;
 if(!endpoint||!key)throw Error('Set both NiVi Supabase settings.');
 const base=new URL(endpoint);
 if(base.origin!==endpoint||base.protocol!=='https:'||!base.hostname.endsWith('.supabase.co'))
  throw Error('Use the HTTPS Supabase project URL.');
 const table=new URL('/rest/v1/nivi_state',base);
 function folder(path){
  const location=relative(root,path);
  if(isAbsolute(location)||location==='..'||location.startsWith('..'+sep))throw Error('Invalid NiVi state path.');
  return location.split(sep).join('/');
 }
 const filter=file=>({folder:'eq.'+folder(dirname(file)),name:'eq.'+basename(file)});
 async function request(method,query,body,prefer,exclusive=false){
  const url=new URL(table);
  url.search=new URLSearchParams(query);
  const response=await fetcher(url,{method,signal:AbortSignal.timeout(15000),
   headers:{apikey:key,...(key.startsWith('eyJ')?{authorization:'Bearer '+key}:{}),
    ...(body?{'content-type':'application/json'}:{}),...(prefer?{prefer}:{})},
   body:body?JSON.stringify(body):undefined});
  if(exclusive&&response.status===409)throw Object.assign(Error('State record already exists.'),{code:'EEXIST'});
  if(!response.ok)throw Object.assign(Error('NiVi cloud storage is temporarily unavailable.'),{status:503});
  return response;
 }
 return {
  async read(file,encoding){
   const response=await request('GET',{...filter(file),select:'data',limit:1});
   const [row]=await response.json();
   if(!row)throw Object.assign(Error('State record not found.'),{code:'ENOENT'});
   const bytes=Buffer.from(row.data,'base64');
   return encoding?bytes.toString(encoding):bytes;
  },
  async list(path){
   const names=[];
   let cursor;
   while(true){
    const response=await request('GET',{folder:'eq.'+folder(path),select:'name',order:'name.asc',limit:100,
     ...(cursor?{name:'gt.'+cursor}:{})});
    const rows=await response.json();
    if(!rows.length)return names;
    names.push(...rows.map(row=>row.name));
    cursor=rows.at(-1).name;
   }
  },
  async write(file,value,{exclusive=false}={}){
   await request('POST',exclusive?{}:{on_conflict:'folder,name'},
    {folder:folder(dirname(file)),name:basename(file),data:Buffer.from(value).toString('base64')},
    exclusive?'return=minimal':'resolution=merge-duplicates,return=minimal',exclusive);
  },
  async remove(file){await request('DELETE',filter(file),undefined,'return=minimal');}
 };
}
