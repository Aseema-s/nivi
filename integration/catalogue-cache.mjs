import {localState} from './state-storage.mjs';
import {setTimeout as delay} from 'node:timers/promises';

export function createCatalogueCache(file,load,{ttl=30_000,maxAge=86_400_000,state=localState}={}){
 let snapshot=null;
 let pending;
 let validUntil=0;
 let retryAt=0;
 let generation=0;
 let changed=false;
 const restored=state.read(file,'utf8').then(JSON.parse).then(row=>{
  if(Number.isFinite(row?.at)&&Array.isArray(row.rows))snapshot=row;
 }).catch(()=>{});

 function refresh(){
  if(pending)return pending;
  const started=generation;
  pending=(async()=>{
   const rows=await load();
   if(started!==generation)throw Error('Catalogue changed during refresh');
   snapshot={rows,at:Date.now()};
   changed=false;
   validUntil=snapshot.at+ttl;
   await state.write(file,JSON.stringify(snapshot)).catch(()=>{});
   return rows;
  })().catch(error=>{
   if(started===generation)retryAt=Date.now()+10_000;
   throw error;
  }).finally(()=>{pending=null});
  return pending;
 }

 async function read(){
  await restored;
  if(changed&&pending)await pending.catch(()=>{});
  const now=Date.now();
  if(now<validUntil)return {rows:snapshot.rows,stale:false};
  const backup=snapshot&&now-snapshot.at<=maxAge?snapshot:null;
  if(!backup)return {rows:await refresh(),stale:false};
  const stale={rows:backup.rows,stale:true};
  if(now<retryAt)return stale;
  if(changed)return refresh().then(rows=>({rows,stale:false}),()=>stale);
  return Promise.race([
   refresh().then(rows=>({rows,stale:false}),()=>stale),
   delay(1200,stale,{ref:false})
  ]);
 }

 function invalidate(){
  generation++;
  changed=true;
  validUntil=0;
  retryAt=0;
 }

 return {read,invalidate};
}
