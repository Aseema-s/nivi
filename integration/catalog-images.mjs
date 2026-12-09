export function imageVersion(row){
 const type=String(row.image_type||'').toLowerCase(), name=String(row.image_name||'');
 return name&&['jpg','jpeg','png','webp'].includes(type||name.split('.').at(-1)?.toLowerCase())?
  [row.image_document_id,row.image_id].find(v=>typeof v==='string'&&/^\d{5,24}$/.test(v))??'current':null;
}
export function createCatalogImages(zoho,loadCatalog){
 let allowed=new Map(),at=0,loading,bytes=0,active=0;
 const cache=new Map(),pending=new Map(),queue=[];
 const record=rows=>{allowed=new Map(rows.filter(r=>r.imageVersion).map(r=>[r.id,r.imageVersion]));at=Date.now()};
 function schedule(fn){
  if(queue.length>=48)throw Object.assign(new Error('Too many photo requests'),{status:503});
  return new Promise((resolve,reject)=>{
   const run=()=>{active++;Promise.resolve().then(fn).then(resolve,reject).finally(()=>{active--;queue.shift()?.()})};
   if(active<6)run();else queue.push(run);
  });
 }
 async function load(id,version){
  if(!/^\d{5,24}$/.test(id)||!(/^[0-9]{5,24}$/.test(version)||version==='current'))return null;
  if(Date.now()-at>60000){if(!loading)loading=Promise.resolve().then(loadCatalog).then(d=>record(d.catalogue)).finally(()=>{loading=null});await loading}
  if(allowed.get(id)!==version)return null;
  const key=id+':'+version,old=cache.get(key);
  if(old&&Date.now()-old.at<300000)return old.image;
  if(old){cache.delete(key);bytes-=old.size}
  if(!pending.has(key)){
   pending.set(key,schedule(()=>zoho.fetchItemImage(id)).then(image=>{
    const size=image?.bytes?.length??0;
    while(cache.size>=128||bytes+size>24*1024*1024){const k=cache.keys().next().value;if(k===undefined)break;bytes-=cache.get(k).size;cache.delete(k)}
    cache.set(key,{at:Date.now(),size,image});bytes+=size;return image;
   }).finally(()=>pending.delete(key)));
  }
  return pending.get(key);
 }
 return {record,load};
}
