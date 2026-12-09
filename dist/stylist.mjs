import {checkFraming,outfitTone,rankSarees} from './stylist-core.mjs?v=pairings1';
import {getDetector} from './pose.mjs';
const $=id=>document.getElementById(id);
const form=$('stylistForm'),fileField=$('outfitPhoto'),submit=$('checkPhoto'), status=$('photoStatus'), box=$('photoThumb'), preview=box.querySelector('img'), results=$('stylistResults'),lookRoot=$('looks');
const cropMessage='Please add a full-length photo with your head and both feet visible. Half-length, selfie, and passport photos won’t work.';
const types=new Set(['image/jpeg','image/png','image/webp']);
const maxBytes=12*1024*1024;
let requestId=0, currentUrl, verified=null, selectedPhoto=null;
const el=(tag,value='',klass='')=>{const t=document.createElement(tag);if(value)t.textContent=value;if(klass)t.className=klass;return t};
const money=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(n/100);
const setStatus=(message,warn=false)=>{status.textContent=message;status.dataset.warning=String(warn);};
const hideResults=()=>{results.hidden=true;lookRoot.replaceChildren();};
function resetPhoto(){
 requestId++;verified=null;selectedPhoto=null;submit.disabled=false;form.removeAttribute('aria-busy');hideResults();
 if(currentUrl)URL.revokeObjectURL(currentUrl);currentUrl=null;
 preview.removeAttribute('src');box.hidden=true;
}
function describe(file){
 if(!file)return 'Choose a full-length photo first.';
 if(!types.has(file.type))return 'Choose a JPG, PNG or WebP image.';
 if(file.size>maxBytes)return 'This image is larger than 12 MB. Choose a smaller copy.';
 return '';
}
function toCanvas(image){
 const w=image.naturalWidth,h=image.naturalHeight;
 if(Math.min(w,h)<100)throw new Error('too-small');
 const scale=Math.min(1,1024/Math.max(w,h)), canvas=document.createElement('canvas');
 canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
 canvas.getContext('2d',{willReadFrequently:true}).drawImage(image,0,0,canvas.width,canvas.height);
 return canvas;
}
function figure(a){
 const item=el('figure'),image=el('img'),caption=el('figcaption');
 image.src=a.image;image.alt='Illustration: '+a.name;image.width=100;image.height=88;
 caption.append(el('strong',a.name),el('span',a.tip));item.append(image,caption);return item;
}
let looksToken=0;
async function drawLooks(tone,focus=true){
 const token=++looksToken,photoToken=requestId;
 lookRoot.replaceChildren();
 let shop=window.NIVI_CATALOG??CATALOG;
 let usingSavedStock=false;
 const booksMode=window.NIVI_CONFIGURED_CATALOG==='zoho-books'||window.NIVI_CATALOG_MODE==='zoho-books';
 if(booksMode){
  setStatus('Checking current saree availability…');
  try{
   const res=await fetch('/api/nivi/catalog',{cache:'no-store',signal:AbortSignal.timeout(12000)});
   if(!res.ok)throw Error('Catalog unavailable');
   const data=await res.json();
   if(data.mode!=='zoho-books'||!Array.isArray(data.catalogue))throw Error('Catalog unavailable');
   shop=data.catalogue;
   usingSavedStock=!!data.stale;
  }catch{
   if(token===looksToken&&photoToken===requestId){hideResults();setStatus('Couldn’t check Nivi’s current stock. Try again in a moment.',true);}
   return;
  }
 }
 if(token!==looksToken||photoToken!==requestId)return;
 setStatus('Full-length photo accepted. Here are your styling suggestions.');
 const list=rankSarees(shop,tone,$('occasion').value,$('colourDirection').value);
 const date=typeof CATALOG_SNAPSHOT==='string'?CATALOG_SNAPSHOT.slice(0,10):'the latest preview import';
 $('stockLabel').textContent=(booksMode?(usingSavedStock?'Showing last checked availability. ':'Stock checked for these recommendations. '):('Stock snapshot from brandnivi.com, '+date+'. '))+'Availability can change. Accessories are styling illustrations, not products sold by Nivi.';
 for(const look of list){
  const {p,why,accessories}=look;
  const card=el('article','','look'),fallback=()=>el('span','Photo coming soon','look-saree product-photo-missing');
  const photo=p.image&&p.image!=='nivi-mark.svg'?el('img','','look-saree'):fallback();
  if(photo.tagName==='IMG'){photo.alt=p.name;photo.width=480;photo.height=320;photo.addEventListener('error',()=>photo.replaceWith(fallback()),{once:true});photo.src=p.image}
  const link=el('a','View saree details','subtle');link.href='product.html?sku='+encodeURIComponent(p.sku);
  const accessoryHeading=el('h5','Jewellery and accessories','look-accessory-heading');
  const pieces=el('div','','look-accessories');pieces.append(...accessories.map(figure));
  card.append(photo,el('h4',p.name),el('p',[p.weave,money(p.price)].filter(Boolean).join(' · '),'price'),el('p',why),link,accessoryHeading,pieces);lookRoot.append(card);
 }
 if(!list.length)lookRoot.append(el('p','No sarees are available for these suggestions right now.'));
 results.hidden=false;if(focus)$('looks-title').focus({preventScroll:false});
}
function selectPhoto(file){
 resetPhoto();const error=describe(file);
 if(error){setStatus(error,true);return}
 selectedPhoto=file;
 currentUrl=URL.createObjectURL(file);preview.src=currentUrl;box.hidden=false;
 setStatus('Photo selected. Choose an occasion and request recommendations.');
}
fileField.addEventListener('change',()=>selectPhoto(fileField.files[0]));
const dropZone=$('photoDrop');
dropZone.addEventListener('dragover',event=>{
 if(event.dataTransfer.types.includes('Files')){
  event.preventDefault();
  event.dataTransfer.dropEffect='copy';
 }
});
dropZone.addEventListener('drop',event=>{
 if(!event.dataTransfer.files.length)return;
 event.preventDefault();
 fileField.value='';
 selectPhoto(event.dataTransfer.files[0]);
});
$('removePhoto').addEventListener('click',()=>{
 fileField.value='';resetPhoto();setStatus('Photo removed.');fileField.focus();
});
for(const id of ['occasion','colourDirection'])$(id).addEventListener('change',()=>{if(verified)drawLooks(verified,false)});
form.addEventListener('submit',async event=>{
 event.preventDefault();
 const error=describe(selectedPhoto);
 if(error){setStatus(error,true);return}
 if(verified){drawLooks(verified);return}
 const token=++requestId;submit.disabled=true;form.setAttribute('aria-busy','true');hideResults();
 setStatus('Checking the photo on your device. The first check can take a moment.');
 try{
  if(!currentUrl)throw Error('invalid-photo');
  try{await preview.decode()}catch{throw Error('invalid-photo')}
  if(token!==requestId)return;
  const canvas=toCanvas(preview);
  const runner=await getDetector();if(token!==requestId)return;
  const result=checkFraming(runner.detect(canvas));
  if(!result.ok){
   setStatus(result.reason==='group'?'Please choose a full-length photo with just one person.':cropMessage,true);
   status.focus();return;
  }
  verified=outfitTone(canvas,result.pose);
  setStatus('Full-length photo accepted. Here are your styling suggestions.');
  drawLooks(verified);
 }catch(e){
  console.warn('Nivi photo check:',e.message);
  if(token===requestId){
   setStatus(e.message==='too-small'?'This photo is too small to check. Choose a clearer full-length photo.':e.message==='invalid-photo'?'This image couldn’t be opened. Choose another JPG, PNG or WebP.':'The photo check couldn’t run in this browser. Try again with a current Chrome, Edge or Safari browser.',true);
   status.focus();
  }
 }finally{if(token===requestId){submit.disabled=false;form.removeAttribute('aria-busy')}}
});
