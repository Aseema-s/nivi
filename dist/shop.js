'use strict';
const $=id=>document.getElementById(id);
let all=Array.isArray(CATALOG)?CATALOG:[];
const byId=new Map(all.map(p=>[p.sku,p]));

const productPage=document.body?.dataset?.niviPage==='product';
const currentSku=productPage?new URLSearchParams(window.location.search).get('sku'):null;
const productUrl=p=>'product.html?sku='+encodeURIComponent(p.sku);
const shopHref='collections.html';
let selectedCount=1, productSignature='';
function addable(p){
 const listed=window.NIVI_CATALOG_MODE==='zoho-books';
 return (listed?Math.min(9,Math.max(0,Math.floor(p.stock||0))):9)-(bag.get(p.sku)||0);
}
function renderProduct(ready=false){
 const main=$('niviProduct'),loading=$('niviCatalogLoading'),crumb=$('productCrumb');
 const p=currentSku&&currentSku.length<=120?byId.get(currentSku):null;
 if(!p){
  if(!ready)return;
  productSignature='';crumb.textContent='Product';
  loading.hidden=true;main.hidden=false;
  main.replaceChildren(el('h1','This saree is not available'),el('p','It may have left the collection, or the product link may be out of date.'),link('Browse the collection',shopHref,'primary'));
  counts();return;
 }
 const live=window.NIVI_CATALOG_MODE==='zoho-books';
 const signature=JSON.stringify([p,live]);
 if(signature===productSignature)return;
 productSignature=signature;crumb.textContent=p.name;
 document.title=p.name+' | Nivi';
 const grid=el('div','','nivi-product-grid'),media=el('div','','nivi-product-media'),detail=el('section','','nivi-product-info');
 media.append(productGallery(p));
 const cloth=materialOf(p),meta=el('div','','nivi-product-meta');
 meta.append(el('span','SKU: '+p.sku));
 if(cloth)meta.append(el('span',cloth));
 if(p.weave&&p.weave!==cloth)meta.append(el('span',p.weave));
 const name=el('h1',p.name);name.id='product-title';detail.setAttribute('aria-labelledby',name.id);
 const price=el('p',money(p.price),'nivi-product-price');
 const status=el('p',!live?'Catalogue preview only':p.stock==null?'Stock not confirmed':p.stock>=1?Math.floor(p.stock)+' available':'Out of stock','nivi-product-stock');
 status.dataset.state=live&&p.stock>=1?'yes':live&&p.stock===0?'no':'unknown';
 const controls=el('div','','nivi-product-actions'),qty=el('div','','nivi-product-qty');
 qty.setAttribute('role','group');qty.setAttribute('aria-label','Quantity');
 const amount=el('output','1');amount.setAttribute('aria-label','Selected quantity');
 const minus=button('\u2212',()=>{selectedCount--;sync()});minus.setAttribute('aria-label','Decrease quantity');
 const plus=button('+',()=>{selectedCount++;sync()});plus.setAttribute('aria-label','Increase quantity');
 const addButton=button('Add to shopping bag',()=>{
  const count=Math.min(selectedCount,addable(p));
  if(count<1)return;
  quantity(p,count);selectedCount=1;sync();note.textContent=count+(count===1?' saree added.':' sarees added.');bagLink.hidden=false;
 },'add nivi-product-add');
 const fav=button('\u2661',()=>{
  if(saved.has(p.sku))saved.delete(p.sku);else saved.add(p.sku);
  save('saved',[...saved]);counts();syncSave();
 },'nivi-product-save');
 const note=el('span','','nivi-product-status');note.setAttribute('role','status');
 const bagLink=button('View bag',showBag,'subtle');bagLink.hidden=true;
 function syncSave(){const on=saved.has(p.sku);fav.textContent=on?'\u2665':'\u2661';fav.setAttribute('aria-label',on?'Remove from saved sarees':'Save this saree');fav.setAttribute('aria-pressed',on);}
 function sync(){
  const left=Math.max(0,addable(p));
  selectedCount=Math.max(1,Math.min(selectedCount,left||1));
  amount.textContent=String(selectedCount);minus.disabled=selectedCount<=1;plus.disabled=selectedCount>=left;addButton.disabled=left<1;
  addButton.textContent=left<1?(live&&!(p.stock>=1)?'Not available':'At bag limit'):(live?'Add to shopping bag':'Add to preview bag');
 }
 qty.append(minus,amount,plus);controls.append(qty,addButton,fav);
 const confirmation=el('div','','nivi-product-confirmation');confirmation.append(note,bagLink);
 detail.append(meta,name,price,status,controls,confirmation);
 const about=el('section','','nivi-product-description');
 const description=typeof p.description==='string'&&p.description.trim()!==p.name.trim()?p.description.trim():'';
 about.append(el('h2','About this saree'),el('p',description||'Additional product details have not been listed yet.'));detail.append(about);
 grid.append(media,detail);main.replaceChildren(grid);main.hidden=false;loading.hidden=true;sync();syncSave();counts();
}
window.niviCatalogReady=()=>{if(productPage)renderProduct(true);if($('bagPage'))showBag();};

const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem('nivi-preview:'+key))??fallback}catch{return fallback}};
const save=(key,value)=>{try{localStorage.setItem('nivi-preview:'+key,JSON.stringify(value))}catch{}};
const saved=new Set((Array.isArray(read('saved',[]))?read('saved',[]):[]).filter(key=>typeof key==='string'&&key.length<=120));
const oldBag=read('bag',{}), bag=new Map(Object.entries(oldBag&&typeof oldBag==='object'?oldBag:{}).filter(([key,v])=>key.length<=120&&Number.isInteger(v)&&v>0).map(([k,v])=>[k,Math.min(v,9)]));
const money=price=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2}).format(price/100);
const el=(tag,txt='',klass='')=>{const t=document.createElement(tag);if(txt)t.textContent=txt;if(klass)t.className=klass;return t};
const link=(txt,href,klass='')=>{const a=el('a',txt,klass);a.href=href;return a};
const button=(txt,fn,klass='')=>{const b=el('button',txt,klass);b.type='button';b.addEventListener('click',fn);return b};
const addOption=(select,label,value)=>select.add(new Option(label,value));
const filterMaterials=['Cotton','Silk','Linen Blend'];
const missingPhoto=()=>el('span','Photo coming soon','product-photo-missing');
const photo=(p,alt=p.name)=>{
 if(!p.image||p.image==='nivi-mark.svg')return missingPhoto();
 const i=el('img');i.alt=alt;i.loading='lazy';i.decoding='async';i.width=480;i.height=600;
 i.addEventListener('error',()=>i.replaceWith(missingPhoto()),{once:true});i.src=p.image;return i;
};
let onlySaved=document.body.dataset.niviPage==='saved',noticeTimer;
function notice(message){$('notice').textContent=message;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('notice').textContent='',2300)}
function counts(){const numSaved=[...saved].filter(id=>byId.has(id)).length,numBag=[...bag].reduce((sum,[id,n])=>sum+(byId.has(id)?n:0),0);$('savedCount').textContent=numSaved;$('bagCount').textContent=numBag;$('saved').setAttribute('aria-label','Saved sarees, '+numSaved);$('bag').setAttribute('aria-label','Shopping bag, '+numBag+' items')}
function toggleSave(p){if(saved.has(p.sku)){saved.delete(p.sku);notice('Removed from saved sarees.')}else{saved.add(p.sku);notice('Saved for later.')}save('saved',[...saved]);render()}
function quantity(p,by){const cap=window.NIVI_CATALOG_MODE==='zoho-books'?Math.min(9,Math.floor(p.stock||0)):9;const q=Math.min(cap,Math.max(0,(bag.get(p.sku)||0)+by));if(q)bag.set(p.sku,q);else bag.delete(p.sku);save('bag',Object.fromEntries(bag));counts();return q}
// Derive conservative material labels only from explicit catalogue wording, never from photos or weave alone.
const materialRules=[
 ['Chanderi blend',/\bchanderi[ -]+blend\b/i],['Cotton-silk blend',/\b(?:cotton[ -]+silk|silk[ -]+cotton)\b/i],
 ['Linen blend',/\blinen[ -]+blend\b/i],['Silk blend',/\bsilk[ -]+blend\b/i],['Cotton blend',/\bcotton[ -]+blend\b/i],
 ['Linen',/\blinen\b/i],['Cotton',/\bcotton\b/i],['Silk',/\bsilk\b/i],['Rayon',/\brayon\b/i],
 ['Viscose',/\bviscose\b/i],['Polyester',/\bpolyester\b/i],['Nylon',/\bnylon\b/i],
 ['Chiffon',/\bchiffon\b/i],['Georgette',/\bgeorgette\b/i],['Organza',/\borganza\b/i],['Crepe',/\bcr[eê]pe\b/i]
];
function materialOf(p){
 const explicit=String(p.material||p.fabric||'').trim();
 const named=(String(p.description||'').match(/(?:^|\n)\s*(?:weave\/material|material|fabric)\s*:\s*([^\n]+)/i)||[])[1];
 const desc=String(p.description||'').trim();
 const direct=desc.length<=80&&!/\b(?:blouse|look|like|feel|border|print on)\b/i.test(desc)?desc:'';
 for(const candidate of [explicit,named,p.name,p.weave,direct]){
  if(typeof candidate!=='string'||!candidate.trim())continue;
  const match=materialRules.find(([,pattern])=>pattern.test(candidate));
  if(match)return match[0];
 }
 return explicit.slice(0,80);
}

function materialFilterOf(product){
 const value=materialOf(product).toLowerCase();
 if(value==='linen blend')return 'Linen Blend';
 if(value==='cotton'||value==='cotton blend')return 'Cotton';
 if(value==='silk'||value==='silk blend')return 'Silk';
 return '';
}
function browseMaterial(value){
 window.location.assign('collections.html?material='+encodeURIComponent(value));
}
function renderEditorial(){
 const fabrics=$('fabricTiles'),featured=$('featuredTiles'),featureSection=$('featured');
 if(!fabrics||!featured||!featureSection)return;
 const live=window.NIVI_CATALOG_MODE==='zoho-books';
 const hero=$('heroPhoto');
 const lead=all.find(p=>p.image&&p.image!=='nivi-mark.svg'&&(!live||p.stock>0))
   ||all.find(p=>p.image&&p.image!=='nivi-mark.svg');
 if(hero&&lead){hero.src=lead.image;hero.alt=lead.name;}
 const orderedFabrics=filterMaterials;
 const byFabric=new Map();
 for(const row of all){
  const material=materialFilterOf(row);
  if(!material)continue;
  if(!byFabric.has(material))byFabric.set(material,[]);
  byFabric.get(material).push(row);
 }
 const shown=orderedFabrics.filter(key=>byFabric.has(key));
 if(!shown.length){
  fabrics.replaceChildren(el('p','No materials are listed yet. You can still browse the collection.'));
 }else{
  fabrics.replaceChildren(...shown.map(key=>{
   const rows=byFabric.get(key);
   const eligible=rows.filter(p=>p.image&&p.image!=='nivi-mark.svg');
   const artwork=eligible.find(p=>(!live||p.stock>0)&&/green|peacock|indigo|emerald|ivory/i.test(p.name))||eligible[0];
   const tile=button('',()=>browseMaterial(key),'nivi-fabric');
   if(artwork)tile.append(photo(artwork,''));
   const caption=el('span','','nivi-fabric-caption');
   caption.append(el('strong',key),el('small',rows.length+(rows.length===1?' saree':' sarees')));
   tile.append(caption);tile.setAttribute('aria-label','Shop '+key+' sarees');return tile;
  }));
 }
 const picks=shown.map(key=>byFabric.get(key).find(p=>(!live||p.stock>0)&&p.image&&p.image!=='nivi-mark.svg')).filter(Boolean);
 const seen=new Set(picks.map(p=>p.sku));
 for(const row of all){if(picks.length>=4)break;if(!seen.has(row.sku)&&(!live||row.stock>0)&&row.image&&row.image!=='nivi-mark.svg'){picks.push(row);seen.add(row.sku);}}
 featureSection.hidden=!picks.length;
 featured.replaceChildren(...picks.map(p=>{
  const pick=link('',productUrl(p),'nivi-pick');
  pick.setAttribute('aria-label','View featured '+p.name);
  const details=el('span','','nivi-pick-detail');details.append(el('span',p.name),el('strong',money(p.price)));
  pick.append(photo(p,''),details);return pick;
 }));
}

function render(){
 if(!$('grid')){counts();return}
 const q=$('search').value.toLocaleLowerCase().trim(), material=$('material').value, sort=$('sort').value;
 const list=all.filter(p=>{
  const cloth=materialOf(p);
  return (!onlySaved||saved.has(p.sku))&&(!material||materialFilterOf(p)===material)&&
   (!q||q.split(/\s+/).every(term=>[p.name,p.weave,cloth,p.sku,p.description,p.category].join(' ').toLocaleLowerCase().includes(term)));
 });
 if(sort==='asc'){const priceOf=p=>Number.isFinite(p.price)&&p.price>=0?p.price:Infinity;list.sort((a,b)=>priceOf(a)-priceOf(b)||a.name.localeCompare(b.name,'en-IN'))}
 $('results').textContent=list.length+' '+(onlySaved?'saved ':'')+(list.length===1?'saree':'sarees');$('reset').hidden=!(onlySaved||q||material||sort);
 const filters=$('activeFilters');
 const active=[['search',$('search').value.trim()],['material',material],['sort',sort==='asc'?'Price: low to high':'']];
 filters.replaceChildren(...active.filter(([,value])=>value).map(([id,value])=>{
  const chip=button(value+' ×',()=>{
   $(id).value='';
   if(id==='search'&&$('headerSearchInput'))$('headerSearchInput').value='';
   render();
   $(id).focus();
  },'filter-chip');
  chip.setAttribute('aria-label','Remove filter: '+value);
  return chip;
 }));
 filters.hidden=!filters.childElementCount;
 const grid=$('grid');grid.replaceChildren();counts();
 if(!list.length){grid.append(el('p','Nothing matches just yet. Try clearing your filters.'));return}
 list.forEach(p=>{
  const card=el('article','','card'), media=el('div','','card-media');
  const view=link('',productUrl(p),'image-button');view.setAttribute('aria-label','View '+p.name);view.append(photo(p));media.append(view);
  const heart=button(saved.has(p.sku)?'♥':'♡',()=>toggleSave(p),'heart');heart.setAttribute('aria-label',(saved.has(p.sku)?'Unsave ':'Save ')+p.name);heart.setAttribute('aria-pressed',saved.has(p.sku));media.append(heart);
  const details=el('div','','card-info');details.append(el('p',p.weave,'eyebrow'),el('h3',p.name),el('p',money(p.price),'price'),cartButton(p));
  card.append(media,details);grid.append(card);
 });
}
function panel(title){const body=$('panelBody');body.replaceChildren(el('h2',title));if(!$('panel').open)$('panel').showModal();return body}
window.niviOpenProduct=sku=>{const product=byId.get(String(sku));if(!product)return false;window.location.assign(productUrl(product));return true};
function productGallery(p){
 const labels={front:'Front',back:'Back',border:'Border','close-up':'Close-up',pallu:'Pallu',fabric:'Fabric'};
 const galleryItems=Array.isArray(p.gallery)?p.gallery.filter(x=>x&&typeof x.role==='string'&&
  (/^detail-[1-6]$/.test(x.role)||Object.hasOwn(labels,x.role))&&typeof x.url==='string'&&
  /^\/api\/nivi\/gallery\/\d{5,24}\/[a-f0-9]{64}$/.test(x.url)).slice(0,12):[];
 if(!galleryItems.length&&(!p.image||p.image==='nivi-mark.svg'))return photo(p);
 if(!document.querySelector('link[data-nivi-gallery]')){
  const css=el('link');css.rel='stylesheet';css.href='gallery.css?v=1';css.dataset.niviGallery='true';document.head.append(css);
 }
 const box=el('div','','nivi-gallery'),stage=el('div','','gallery-stage'),choices=el('div','','gallery-options');
 choices.setAttribute('role','group');choices.setAttribute('aria-label','Product photo angles');
 stage.id='productPhotoStage';stage.setAttribute('aria-live','polite');
 const label=x=>labels[x.role]||'Detail '+x.role.slice(-1);
 const buttons=[];
 const zoom=button('Enlarge photo',()=>setZoom(zoom.getAttribute('aria-pressed')!=='true'));
 zoom.setAttribute('aria-controls',stage.id);
 function setZoom(active){
  stage.classList.toggle('is-enlarged',active);
  zoom.setAttribute('aria-pressed',String(active));
  zoom.textContent=active?'Fit photo':'Enlarge photo';
 }
 const show=(x,i)=>{
  const img=photo({...p,image:x?.url??p.image},x?p.name+' - '+label(x):p.name);
  setZoom(false);zoom.hidden=img.tagName!=='IMG';
  if(img.tagName==='IMG'){
   img.loading='eager';
   img.addEventListener('error',()=>{if(!stage.querySelector('img')){zoom.hidden=true;setZoom(false)}},{once:true});
  }
  stage.replaceChildren(img);buttons.forEach((b,j)=>b.setAttribute('aria-pressed',String(j===i)));
 };
 galleryItems.forEach((x,i)=>{const b=button(label(x),()=>show(x,i));b.setAttribute('aria-pressed','false');buttons.push(b);choices.append(b)});
 choices.append(zoom);box.append(stage,choices);show(galleryItems[0],0);return box;
}
function cartButton(p){const live=window.NIVI_CATALOG_MODE==='zoho-books';const b=button(live?'Add to bag':'Add to preview bag',()=>{const q=quantity(p,1);notice(q?'In your bag: '+p.name:'Stock isn’t available.')},'add');if(live&&!(p.stock>=1)){b.disabled=true;b.textContent=p.stock===null?'Stock unconfirmed':'Out of stock'}return b}
function showBag(){const options=window.NIVI_COMMERCE;const body=$('bagPage');if(document.body.dataset.niviPage!=='bag'){window.location.assign('bag.html');return}
 body.replaceChildren(el('h1','Your bag'));
 if(![...bag.keys()].some(id=>byId.has(id))){body.append(el('p','Your bag is empty.'));return}
 let total=0;
 for(const [id,n] of bag){const p=byId.get(id);if(!p)continue;total+=p.price*n;
 const row=el('div','','bag-row');row.append(el('p',p.name),el('p',money(p.price*n)));
 const controls=el('div','','bag-controls'), minus=button('−',()=>{quantity(p,-1);showBag()}), plus=button('+',()=>{quantity(p,1);showBag()});
 minus.setAttribute('aria-label','Remove one '+p.name);plus.setAttribute('aria-label','Add one '+p.name);plus.disabled=n>=9||(window.NIVI_CATALOG_MODE==='zoho-books'&&n>=p.stock);controls.append(minus,el('span',String(n)),plus);row.append(controls);body.append(row)}
 body.append(el('p','Subtotal: '+money(total),'price'));
 if(options?.test) body.append(button('Continue to checkout',()=>options.checkout(body,[...bag].filter(([sku])=>byId.has(sku)).map(([sku,quantity])=>({sku,quantity})),()=>{bag.clear();save('bag',{});counts()},{lines:[...bag].filter(([sku])=>byId.has(sku)).map(([sku,quantity])=>({name:byId.get(sku).name,quantity,total:money(byId.get(sku).price*quantity)})),total:money(total),back:showBag}),'primary'));
 else body.append(el('p','Checkout is currently unavailable.'));
}
function loadFilters(){
 const sel=$('material');if(!sel)return;const current=sel.value;
 const values=filterMaterials;
 sel.replaceChildren();addOption(sel,'All materials','');
 for(const entry of values)addOption(sel,entry,entry);
 if(values.includes(current))sel.value=current;

}
window.niviUseCatalogue=(list,{stale=false}={})=>{
 window.NIVI_CATALOG_STALE=stale;
 window.NIVI_CATALOG_MODE='zoho-books';window.NIVI_CATALOG=list;
 all=list;byId.clear();for(const p of all)byId.set(p.sku,p);
 if(!stale)for(const [sku,n] of bag){const available=Math.floor(byId.get(sku)?.stock||0);if(!available)bag.delete(sku);else if(n>available)bag.set(sku,available);}
 save('bag',Object.fromEntries(bag));if(productPage){renderProduct(true);counts();return}
 loadFilters();renderEditorial();render();
};
let catalogChecked=0,catalogLoading=false;
async function refreshCatalogue(force=false){
 if(window.NIVI_CONFIGURED_CATALOG!=='zoho-books'||catalogLoading||(!force&&Date.now()-catalogChecked<2000))return;
 catalogChecked=Date.now();catalogLoading=true;
 try{const r=await fetch('/api/nivi/catalog',{cache:'no-store'});if(!r.ok)throw Error('Catalogue unavailable');const data=await r.json();if(data.mode==='zoho-books'&&Array.isArray(data.catalogue)){window.niviUseCatalogue(data.catalogue,data);window.niviCatalogueStatus?.(!!data.stale)}}catch{window.niviCatalogueStatus?.(true)}finally{catalogLoading=false}
}
if(typeof window.setInterval==='function')window.setInterval(()=>{if(!document.hidden)refreshCatalogue()},30000);
window.addEventListener('focus',()=>refreshCatalogue());
window.addEventListener('storage',event=>{if(event.key==='nivi:catalog-updated')refreshCatalogue(true)});
$('bag').addEventListener('click',showBag);$('close').addEventListener('click',()=>$('panel').close());
$('saved').addEventListener('click',()=>window.location.assign('saved.html'));
const query=new URLSearchParams(window.location.search);
if($('grid')){
 loadFilters();
 $('search').value=query.get('q')||'';
 $('headerSearchInput').value=$('search').value;
 $('material').value=query.get('material')||'';
 $('search').addEventListener('input',()=>{$('headerSearchInput').value=$('search').value;render()});
 if(!onlySaved)$('headerSearch').addEventListener('submit',event=>{
  event.preventDefault();$('search').value=$('headerSearchInput').value.trim();$('material').value='';render();
 });
 for(const id of ['material','sort'])$(id).addEventListener('change',render);
 $('reset').addEventListener('click',()=>{for(const id of ['material','sort','search','headerSearchInput'])$(id).value='';render()});
}
renderEditorial();render();
