(()=>{async function showEditorial(){
 const mount=document.querySelector('#storeAnnouncement');if(!mount)return;
 try{
  const r=await fetch('/api/nivi/store-content',{credentials:'omit',signal:AbortSignal.timeout(4000)});
  if(!r.ok)return;const x=await r.json();
  if(x.enabled!==true||typeof x.headline!=='string'||!x.headline)return;
  const h=document.createElement('strong');h.textContent=x.headline;mount.append(h);
  if(typeof x.message==='string'&&x.message){const p=document.createElement('span');p.textContent=x.message;mount.append(p)}
  mount.hidden=false;
 }catch{}
}showEditorial()})();
