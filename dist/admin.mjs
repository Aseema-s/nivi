import {suggestPhoto,similarPhoto,salesAdvice} from './admin-agents.mjs';
import {renderStoreContent} from './staff-content.mjs';
const $=id=>document.getElementById(id);
const parent=$('view');
const storageKey='nivi-demo-v3:';
const views={home:'Home',products:'Products',orders:'Orders',invoices:'Invoices',adviser:'Sales adviser',collections:'Collections'};
const stages={new:'New',packed:'Packed',ready_to_dispatch:'Ready to dispatch',shipped:'Shipped',out_for_delivery:'Out for delivery',delivered:'Delivered',cancelled:'Cancelled'};
const next={not_set:['new','packed'],new:['packed','cancelled'],packed:['ready_to_dispatch','shipped','cancelled'],ready_to_dispatch:['shipped','cancelled'],shipped:['out_for_delivery','delivered'],out_for_delivery:['delivered'],delivered:[],cancelled:[]};
const currency=n=>new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(Number(n)||0);
const when=s=>s?new Date(s).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}):'—';
const checked=(kind,fallback)=>{try{const v=JSON.parse(localStorage.getItem(storageKey+kind));return Array.isArray(v)?v:fallback}catch{return fallback}};
const remember=(kind,list)=>{try{localStorage.setItem(storageKey+kind,JSON.stringify(list))}catch{}};
const el=(t,txt='',cl='')=>{const x=document.createElement(t);if(txt)x.textContent=txt;if(cl)x.className=cl;return x};
const add=(root,...items)=>{root.append(...items);return root};
const btn=(txt,func,cl='')=>{const x=el('button',txt,cl);x.type='button';x.addEventListener('click',func);return x};
const link=(txt,url,cl='')=>{const x=el('a',txt,cl);x.href=url;return x};
function field(txt,x){return add(el('label'),el('span',txt),x)}
function select(values,value){const x=el('select');for(const [id,label] of Object.entries(values))x.add(new Option(label,id));if(value in values)x.value=value;return x}
function input(placeholder='',type='text'){const x=el('input');x.type=type;x.placeholder=placeholder;return x}
function getCatalogue(){return (typeof CATALOG==='undefined'?[]:CATALOG).map(p=>({sku:p.sku,name:p.name,stock:p.stock,weave:p.weave,rate:p.price/100}))}
const daysAgo=n=>new Date(Date.now()-n*86400000).toISOString().slice(0,10);
function seedOrders(){return ['new','packed','shipped','out_for_delivery','delivered','delivered'].map((status,i)=>{
 const cat=getCatalogue(),p=cat[[0,1,2,3,0,0][i]]??{name:'Example Sungudi cotton',sku:'DEMO-COTTON',rate:1450};
 const total=p.rate*(i===2?2:1);
 return {id:'DEMO-'+(1101+i),customer:['Ananya','Meera','Kavya','Priya','Nandini','Divya'][i]+' (sample)',date:daysAgo(i),status,tracking:'',total,items:[{name:p.name,sku:p.sku,price:p.rate,quantity:i===2?2:1}],invoice:'DEMO-INV-'+(1201+i),payment:i===0?'Unpaid':'Paid'};
})}
let orders=[],invoices=[],products=[],staged=[],chat=[],session=null,mode='signed-out',busy=false,syncing=false,writingOrder=false;
let orderStatus='',orderQuery='',invoiceQuery='',invoiceStatus='', active='home',toastTimer;
let ordersUnavailable=false,invoicesUnavailable=false,catalogUnavailable=false,detailsUnavailable=false,detailsLoading=false,detailsRequested=false;
let productDetails=new Map(),connectionError=null,detailsError=null;
let connectionStatus=null,bulkIntakeOpen=false;
async function reloadProductDetails(){
 if(detailsLoading)return;
 detailsLoading=true;detailsRequested=true;detailsUnavailable=false;detailsError=null;
 try{
  const rows=await loadPages('products');
  productDetails=new Map(rows.map(row=>[String(row.sku).toUpperCase(),row]));
 }catch(error){detailsUnavailable=true;detailsError=safeText(error)}
 finally{detailsLoading=false;if(active==='products')render()}
}
function toast(text){$('toast').textContent=text;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').textContent='',4500)}
function safeText(e){return e?.message||'Something went wrong.'}
async function api(path,options={}){
 const {method='GET',body}=options;const headers={Accept:'application/json'};
 if(method!=='GET'){if(session?.csrf)headers['X-CSRF-Token']=session.csrf;if(!(body instanceof FormData))headers['Content-Type']='application/json'}
 const res=await fetch('/api/nivi/'+path,{method,headers,credentials:'same-origin',body:body instanceof FormData?body:body===undefined?undefined:JSON.stringify(body)});
 if(!res.headers.get('content-type')?.includes('json'))throw Error('The live connector is not configured.');
 const result=await res.json();if(!res.ok)throw Object.assign(Error(result.error||result.message||'Nivi request failed.'),{status:res.status,code:result.code});return result;
}
async function loadPages(path){
 const all=[];for(let page=1;page<=15;page++){
  const data=await api(path+'?page='+page);
  if(!Array.isArray(data.items))throw Error('Unexpected records from Zoho.');
  all.push(...data.items);
  if(!data.hasMore)return all;
 }
 throw Error('More than 15 pages are available. Narrow the scope before loading records.');
}
function normalizeOrder(o){return {id:String(o.id??o.salesorder_id),number:o.salesorder_number??o.number??o.id,customer:o.customer_name??o.customer??'Customer',date:o.date,status:String(o.nivi_delivery??o.delivery_status??(o.salesorder_id?'not set':o.status)??'').trim().toLowerCase().replace(/\s+/g,'_'),tracking:normalTracking(o.tracking),total:Number(o.total??0),items:(o.items??o.line_items??[]).map(i=>({name:i.name,sku:i.sku,quantity:Number(i.quantity),price:Number(i.price??i.rate)})),invoice:o.invoice_id??'',payment:o.payment??''}}
function normalizeInvoice(o){return {id:String(o.id??o.invoice_id),number:o.invoice_number??o.number??o.id,customer:o.customer_name??o.customer,date:o.date,status:o.status,total:Number(o.total??0),balance:o.balance}}
function access(kind){
 mode=kind;products=kind==='demo'?getCatalogue():[];
 catalogUnavailable=false;detailsUnavailable=false;detailsLoading=false;detailsRequested=false;detailsError=null;connectionError=null;productDetails=new Map();
 if(kind==='demo'){
  orders=checked('orders',seedOrders());products=checked('products',products);
  invoices=orders.map(o=>({id:o.invoice,number:o.invoice,customer:o.customer,date:o.date,status:o.payment,total:o.total,balance:o.payment==='Paid'?0:o.total,order:o.id}));
  try{sessionStorage.setItem(storageKey+'active','true')}catch{}
 }
 $('mode').textContent=kind==='demo'?'Demo · Zoho disconnected':session?.booksReadOnly?(session.booksProductWrites?'Zoho Books · Products editable':'Zoho Books · Read only'):'Live staff · Zoho Books';
 $('signin').hidden=true;$('workspace').hidden=false;
 navigate();if(kind==='live')refreshLive();
}
async function refreshLive(){
 busy=true;render();
 try{
  const [o,i,c,r]=await Promise.allSettled([loadPages('orders'),loadPages('invoices'),api('catalog'),api('readiness')]);
  connectionStatus=r.status==='fulfilled'?r.value:null;
  ordersUnavailable=o.status==='rejected';if(!ordersUnavailable)orders=o.value.map(normalizeOrder);
  invoicesUnavailable=i.status==='rejected';if(!invoicesUnavailable)invoices=i.value.map(normalizeInvoice);
  catalogUnavailable=c.status!=='fulfilled'||c.value.stale===true||c.value.mode!=='zoho-books'||!Array.isArray(c.value.catalogue);
  if(c.status==='fulfilled'&&c.value.mode==='zoho-books'&&Array.isArray(c.value.catalogue))products=c.value.catalogue;
  const failures=[['Sales orders',o],['Invoices',i],['Catalogue',c],['Connection status',r]].filter(([,result])=>result.status==='rejected').map(([label,result])=>label+': '+safeText(result.reason));
  connectionError=failures.join(' · ')||(c.status==='fulfilled'&&c.value.stale?'Zoho Books is temporarily unavailable. Showing the last verified catalogue.':null);
  if(active==='products'&&detailsRequested)await reloadProductDetails();
  if(connectionError||catalogUnavailable||detailsUnavailable)toast(connectionError||detailsError||'Some Zoho data could not be refreshed.');
 }catch(e){connectionError=safeText(e);toast(connectionError);}
 finally{busy=false;render()}
}
function loadGoogle(clientId){
 const g=document.createElement('script');g.src='https://accounts.google.com/gsi/client';g.async=true;
 g.onload=()=>{
  window.google?.accounts.id.initialize({client_id:clientId,callback:async response=>{
   try{session=await api('auth/google',{method:'POST',body:{credential:response.credential}});access('live')}
   catch(e){
    if(e.status===403&&e.code==='staff_account_not_approved'){window.location.replace('/');return}
    $('connectionNote').textContent=safeText(e);
   }
  }});
  window.google?.accounts.id.renderButton($('googleSignin'),{type:'standard',theme:'filled_black',shape:'pill',text:'continue_with',width:232});
 };
 g.onerror=()=>$('connectionNote').textContent='Google Sign-In could not load. Check your network and try again.';
 document.head.append(g);
}
async function configure(){
 try{
  const config=await api('config');if(!config.googleClientId)throw Error('Google connection not configured.');
  $('connectionNote').textContent='';
  try{
   session=await api('session');
   if(session?.csrf)await api('logout',{method:'POST'});
  }catch(e){if(e.status!==401)throw e}
  session=null;
  loadGoogle(config.googleClientId);
 }catch(e){
  $('connectionNote').textContent='Live staff sign-in is unavailable: '+safeText(e);
 }
}
$('demoWorkspace').addEventListener('click',()=>access('demo'));
window.addEventListener('pageshow',event=>{if(event.persisted)window.location.reload()});
$('signOut').addEventListener('click',async()=>{
 if(mode==='live'){try{await api('logout',{method:'POST'})}catch(e){toast(safeText(e));return}}
 try{sessionStorage.removeItem(storageKey+'active')}catch{}
 session=null;mode='signed-out';connectionStatus=null;bulkIntakeOpen=false;ordersUnavailable=false;invoicesUnavailable=false;orders=[];invoices=[];products=[];productDetails.clear();clearPhotos();chat=[];$('detail').close();$('workspace').hidden=true;$('signin').hidden=false;
 history.replaceState(null,'','admin.html');$('signin').querySelector('h1').focus?.();
});
function navigate(){
 if(mode==='signed-out')return;
 const key=location.hash.slice(1);active=key==='content'?'collections':Object.hasOwn(views,key)?key:'home';
 $('sectionName').textContent=views[active];
 for(const l of document.querySelectorAll('[data-view]')){if(l.dataset.view===active)l.setAttribute('aria-current','page');else l.removeAttribute('aria-current')}
 render();
}
addEventListener('hashchange',navigate);
function heading(title,desc){return [el('p','NIVI','kicker'),el('h1',title),el('p',desc,'intro')]}
function table(headers,rows){
 if(!rows.length)return el('p',busy?'Loading records…':'No matching records.','empty');
 const t=el('table'),head=el('thead'),hr=el('tr'),body=el('tbody');
 for(const a of headers){const h=el('th',a);h.scope='col';hr.append(h)}head.append(hr);
 for(const row of rows){const tr=el('tr');for(const a of row){const cell=el('td');if(a instanceof Node)cell.append(a);else cell.textContent=String(a??'—');tr.append(cell)}body.append(tr)}
 return add(el('div','','tablewrap'),add(t,head,body));
}
function pill(s){return el('span',s,'pill')}
function updateable(o){return next[o.status]?.length>0}
const a4BookPages=Object.freeze({
 items:'https://books.zoho.in/app/60097612128#/inventory/product/variantslist',
 reports:'https://books.zoho.in/app/60097612128#/reports',
 orders:'https://books.zoho.in/app/60097612128#/salesorders',
 invoices:'https://books.zoho.in/app/60097612128#/invoices'
});
function a4BooksLink(page,label){
 if(mode!=='live'||connectionStatus?.tenant!=='a4'||!Object.hasOwn(a4BookPages,page))return null;
 const anchor=link(label,a4BookPages[page],'nivi-zari');
 anchor.target='_blank';anchor.rel='noopener noreferrer';
 anchor.setAttribute('aria-label',label+' (opens in a new tab)');
 return anchor;
}
function directBooksWorkflow(){
 const card=add(el('section','','card'),el('h2','Manage items in Zoho Books'));
 card.append(el('p','Zoho Books is the master for prices, tax and stock.','dim'));
 const actions=el('div','','invoice-actions');
 const items=a4BooksLink('items','Open A4 Items');
 if(items)actions.append(items);
 else if(!busy)card.append(el('p','Open Items in your connected Zoho Books organisation. A direct link is unavailable here.','dim'));
 const refresh=btn('Refresh catalogue',refreshLive,'solid');
 refresh.disabled=busy;
 actions.append(refresh);card.append(actions);
 const list=el('ol');
 for(const step of [
  'In Zoho Books Items, enter the name, unique SKU, selling price, category and HSN/GST details.',
  'Track quantities in Zoho Books using its purchase or stock workflow. Do not enter stock here.',
  'Refresh the catalogue, then choose Edit gallery next to the SKU to add Front, Back, Pallu and other photos.'
 ])list.append(el('li',step));
 card.append(list);
 return card;
}

function integrationReadiness(){
 const card=add(el('section','','card connection-card'),el('h2','Connection status'));
 if(!connectionStatus){
  card.append(el('p',busy?'Checking integrations...':'Connection checks are unavailable. Use Refresh Zoho data to retry.','dim'));
  return card;
 }
 const c=connectionStatus;
 const checks=[
  ['Zoho Books API',connectionError|| (c.catalogue==='ready'?'Connected':c.catalogue==='stale'?'Temporarily unavailable · cached catalogue':'Not verified')],
  ['Zoho catalogue',c.catalogue==='ready'?'Ready':c.catalogue==='stale'?'Stale · last verified catalogue':c.catalogue==='unavailable'?'Unavailable':'Unknown'],
  ['Sales orders',ordersUnavailable?'Could not load':orders.length?orders.length+' loaded':'Connected / no orders'],
  ['Invoices',invoicesUnavailable?'Could not load':invoices.length?invoices.length+' loaded':'Connected / no invoices'],
  ['Razorpay',c.checkout==='test'?'Test Mode':'Off'],
  ['Checkout to Zoho',c.booksSync===true?'Isolated test sync enabled':'Accounting writes off'],
  ['Payment webhook',c.webhook===true?'Configured':'Not configured'],
  ['Product galleries',c.gallery==='local'?'Local image storage':c.gallery==='cdn'?'CDN configured':'Not configured'],
  ['Owner invoice alerts',c.ownerInvoiceAlerts==='configured'?'Webhook configured':'Not configured']
 ];
 const list=el('dl','','connection-grid');
 checks.forEach(([name,value])=>list.append(add(el('div','','connection-row'),el('dt',name),el('dd',value,'pill'))));
 card.append(list);
 if(c.checkout==='test'&&!c.booksSync)card.append(el('p','Test payments are recorded separately. They do not create A4 orders or invoices.','connection-note'));
 return card;
}

function home(){
 parent.append(add(el('section','','nivi-pallu-hero'),add(el('div','','nivi-pallu-copy'),el('p','NIVI / STAFF WORKSPACE','kicker'),el('h1','Store overview'),el('p',mode==='demo'?'Demo workspace. Changes stay on this device.':'Orders and invoices from Zoho Books.','intro'))));
 if(ordersUnavailable||invoicesUnavailable)parent.append(el('p','Some Zoho records are unavailable. Check the connection and read permissions before relying on these totals.','notice'));
 const counts=Object.fromEntries(Object.keys(stages).map(x=>[x,orders.filter(o=>o.status===x).length]));
 const balance=invoices.reduce((sum,x)=>sum+Number(x.balance||0),0);
 const stats=el('div','','stats');for(const [value,title,hint] of [[orders.length,'Orders','Orders loaded'],[counts.new+counts.packed+counts.ready_to_dispatch,'To dispatch','Awaiting dispatch'],[counts.shipped+counts.out_for_delivery,'In transit','Shipped or out for delivery'],[currency(balance),'Invoice balance','Unpaid balance loaded']]){
  stats.append(add(el('article','','stat'),el('span',title),el('strong',String(value)),el('small',hint)));
 }
 const queue=add(el('article','','card'),el('h2','Delivery pipeline'));
 for(const [s,label] of Object.entries(stages)){
  const bar=el('i');bar.style.width=(orders.length?100*counts[s]/orders.length:0)+'%';
  queue.append(add(el('div','','queue-row'),el('span',label),add(el('span','','queue-track'),bar),el('strong',String(counts[s]))));
 }
 const short=add(el('article','','card'),el('h2','Quick actions'),el('p',session?.booksReadOnly&&!session?.localDelivery?'Review product photos, order records, and invoices from one place. Delivery edits are disabled.':'Review photos before creating items; open order records to keep delivery status current.'),
  add(el('div','','invoice-actions'),link('Bulk photo intake','#products','nivi-zari'),link('Manage orders','#orders','nivi-zari'),link('Review invoices','#invoices','nivi-zari')));
 if(mode==='live'){
  const reports=a4BooksLink('reports','Open A4 Reports');
  if(reports)short.querySelector('.invoice-actions').append(reports);
  const refresh=btn('Refresh Zoho data',refreshLive,'nivi-refresh');refresh.disabled=busy;short.append(refresh);
 }
 parent.append(stats,add(el('div','','panels'),queue,short));
 if(mode==='live')parent.append(integrationReadiness());
}
function recordEmpty(message,target,onClear){
 const box=add(el('div','','card empty'),el('p',message,'dim'));
 if(onClear)box.append(btn('Clear filters',onClear,'nivi-refresh'));
 target.replaceChildren(box);
}
function booksRecordActions(page){
 const row=el('div','','records-actions');
 const button=btn('Refresh Zoho data',refreshLive,'nivi-refresh');button.disabled=busy;row.append(button);
 const external=a4BooksLink(page,page==='orders'?'Open A4 Sales Orders':'Open A4 Invoices');if(external)row.append(external);
 return row;
}
function booksEmptyCopy(kind,unavailable){
 if(unavailable)return kind==='orders'?'Zoho orders could not be loaded. Refresh to try again.':'Zoho invoices could not be loaded. Refresh to try again.';
 if(busy)return 'Loading the records from Zoho Books...';
 const base=kind==='orders'?'Zoho Books returned no sales orders.':'No Zoho invoices yet. When an invoice exists in the connected organisation, Download PDF will appear here.';
 return connectionStatus?.checkout==='test'&&!connectionStatus.booksSync?base+' Razorpay test checkouts appear below, but are not posted to Zoho.':base;
}
function renderOrderTable(target,clear){
 const q=orderQuery.trim().toLowerCase();
 const rows=orders.filter(o=>(!orderStatus||orderStatus===o.status)&&(!q||[o.number,o.id,o.customer,normalTracking(o.tracking).carrier,normalTracking(o.tracking).code].join(' ').toLowerCase().includes(q))).map(o=>[
  o.number??o.id,o.customer,when(o.date),currency(o.total),pill(stages[o.status]??(o.status==='not_set'?'Not set':o.status||'Not set')),btn('View order',()=>openOrder(o))]);
 if(!rows.length){recordEmpty(orders.length&&!ordersUnavailable?'No orders match these filters.':booksEmptyCopy('orders',ordersUnavailable),target,orders.length&&!ordersUnavailable?clear:undefined);return}
 target.replaceChildren(table(['Order','Customer','Placed','Total','Delivery','Details'],rows));
}
function orderView(){
 if(ordersUnavailable)parent.append(el('p','Zoho sales orders could not be loaded. Check the connection and sales-order read access.','notice'));
 parent.append(...heading('Orders',session?.booksReadOnly&&!session?.localDelivery?'View and filter Zoho orders. Delivery edits are off.':'Filter by delivery stage, then open an order to update it.'));
 const q=input('Search order, customer or tracking','search');q.value=orderQuery;
 const status=select({'':'All stages',...stages},orderStatus), wrap=el('div');
 const draw=()=>renderOrderTable(wrap,()=>{q.value='';status.value='';orderQuery='';orderStatus='';draw();q.focus()});
 q.addEventListener('input',()=>{orderQuery=q.value;draw()});
 status.addEventListener('change',()=>{orderStatus=status.value;draw()});
 if(mode==='live')parent.append(booksRecordActions('orders'));
 if(orders.length&&!ordersUnavailable)parent.append(add(el('div','','toolbar'),field('Search',q),field('Delivery stage',status)));
 parent.append(wrap);draw();
 if(mode==='live')testPaymentRegister('orders');
}
function dialog(title){const t=el('h2',title);t.id='detail-title';const b=$('detailBody');b.replaceChildren(t);if(!$('detail').open)$('detail').showModal();return b}
$('closeDetail').addEventListener('click',()=>$('detail').close());

function pdfAction(kind,id,number,{compact=false}={}){
 if(mode!=='live'||!/^\d{5,24}$/.test(id))return null;
 const invoice=kind==='invoices';
 const fallback=invoice?'Invoice':'Sales order';
 const numberLabel=String(number||id);
 const fileNumber=numberLabel.trim().replace(/[^a-z0-9_-]+/gi,'-').replace(/^-+|-+$/g,'').slice(0,80)||id;
 const status=el('p','','pdf-status');status.setAttribute('role','status');
 const download=btn('Download PDF',async()=>{
  download.disabled=true;status.textContent='Preparing PDF…';
  try{
   const res=await fetch('/api/nivi/'+kind+'/'+id+'/pdf',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(30000)});
   if(res.status===401)throw Error('Staff session expired. Sign in again to download.');
   if(!res.ok||res.headers.get('content-type')?.split(';')[0]!=='application/pdf'){
    const info=await res.json().catch(()=>null);
    throw Error(info?.error||'PDF unavailable. Try again or open the invoice in Zoho Books.');
   }
   const url=URL.createObjectURL(await res.blob()), a=link('',url);
   a.download=(invoice?'Invoice-':'Sales-order-')+fileNumber+'.pdf';
   document.body.append(a);
   try{a.click()}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
   status.textContent='PDF ready. Check your browser downloads.';
  }catch(e){status.textContent=e?.name==='TimeoutError'?'Zoho Books took too long. Try again.':safeText(e)}
  finally{download.disabled=false}
 },compact?'pdf-download':'nivi-zari');
 download.setAttribute('aria-label','Download '+fallback.toLowerCase()+' '+numberLabel+' as PDF');
 return add(el('div','','pdf-action'),download,status);
}

function normalTracking(value){
 if(value&&typeof value==='object')return {carrier:String(value.carrier??''),code:String(value.code??''),image:typeof value.image==='string'?value.image:null};
 return {carrier:'',code:typeof value==='string'?value:'',image:null};
}
const trackingMime=['image/jpeg','image/png','image/webp'];
const trackingMaximum=1024*1024;
function readTrackingImage(file){
 if(!trackingMime.includes(file.type)||!file.size||file.size>trackingMaximum)throw Error('Choose a JPG, PNG or WebP image up to 1 MB.');
 return new Promise((resolve,reject)=>{
  const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('This image could not be read.'));r.readAsDataURL(file);
 });
}
function trackingPanel(o){
 const orderTracking=normalTracking(o.tracking);
 const panel=add(el('section','','tracking-panel'),el('h3','Courier and barcode'));
 const editable=['packed','ready_to_dispatch','shipped','out_for_delivery'].includes(o.status)&&(mode==='demo'||session?.tracking===true);
 if(!editable&&!orderTracking.code&&!orderTracking.carrier&&o.status!=='packed')return null;
 const existing=el('div','','tracking-preview');
 function showAttachment(){
  existing.replaceChildren();
  if(mode!=='live'||!orderTracking.image)return;
  const safe='/api/nivi/admin/orders/'+encodeURIComponent(o.id)+'/tracking/photo';
  if(orderTracking.image!==safe){existing.append(el('p','Barcode photo already saved.','dim'));return;}
  const preview=el('img');preview.src=safe;preview.alt='Saved courier barcode for order '+(o.number??o.id);
  preview.addEventListener('error',()=>existing.replaceChildren(el('p','The saved barcode image is unavailable.','dim')),{once:true});
  existing.append(preview);
 }
 showAttachment();
 if(!editable){
  panel.append(el('p',[orderTracking.carrier,orderTracking.code].filter(Boolean).join(' · ')||'Tracking upload is not available here.','dim'),existing);
  return panel;
 }
 const carrier=input('e.g. India Post');carrier.maxLength=60;carrier.value=orderTracking.carrier;
 const code=input('Courier reference or barcode');code.maxLength=80;code.value=orderTracking.code;
 const image=input('','file');image.accept=trackingMime.join(',');
 const feedback=el('p','','status');feedback.setAttribute('role','status');
 const remove=input('','checkbox');const removeField=field('Remove saved barcode photo',remove);
 removeField.hidden=mode!=='live'||!orderTracking.image;
 const hint=mode==='live'?'Attach a barcode or label photo (JPG, PNG, WebP; 1 MB max). The customer can view the photo from My orders.':'Demo only. Carrier and code are saved in this browser; the photo is not stored.';
 panel.append(el('p',hint,'dim'),existing);
 const save=btn('Save tracking',async()=>{
  if(save.disabled)return;
  const name=carrier.value.trim(),number=code.value.trim(),selected=image.files[0];
  if(!name||!number){feedback.textContent='Enter both the courier and tracking code.';(!name?carrier:code).focus();return;}
  if(selected&&remove.checked){feedback.textContent='Choose either a replacement photo or removal.';image.focus();return;}
  save.disabled=true;feedback.textContent='Saving tracking…';
  try{
   const body={carrier:name,code:number};
   if(selected)body.image=await readTrackingImage(selected);
   else if(remove.checked)body.image=null;
   if(mode==='live'){
    const result=await api('admin/orders/'+encodeURIComponent(o.id)+'/tracking',{method:'POST',body});
    const saved=normalTracking(result?.tracking);
    if(!saved.carrier||!saved.code)throw Error('Tracking read-back was unavailable. Refresh the order and check before retrying.');
    o.tracking=saved;
   }else{
    o.tracking={carrier:name,code:number,image:null};remember('orders',orders);
   }
   Object.assign(orderTracking,o.tracking);
   image.value='';remove.checked=false;removeField.hidden=mode!=='live'||!orderTracking.image;
   showAttachment();
   feedback.textContent=mode==='live'?'Tracking saved. The Zoho order status was not changed.':'Demo tracking saved locally. No photo was stored or sent.';
  }catch(e){feedback.textContent=safeText(e)}
  finally{save.disabled=false}
 },'solid');
 panel.append(add(el('div','','tracking-fields'),field('Courier',carrier),field('Tracking code or barcode',code)),field('Barcode photo (optional)',image),removeField,save,feedback);
 return panel;
}

function openOrder(o){
 const b=dialog('Order '+(o.number??o.id));
 b.append(el('p',o.customer+' · '+when(o.date)),el('p','Delivery: '+(stages[o.status]??o.status)),el('p','Total: '+currency(o.total)));
 if(o.items.length)b.append(table(['Item','Qty'],o.items.map(i=>[i.name,i.quantity])));
 const pdf=pdfAction('orders',o.id,o.number);if(pdf)b.append(pdf);
 const tracking=trackingPanel(o);if(tracking)b.append(tracking);
 if(session?.booksReadOnly&&!session?.localDelivery){b.append(el('p','Delivery edits are disabled for this Zoho Books organisation.','dim'));return}
 if(!updateable(o)){b.append(el('p','There are no further delivery steps for this order.','dim'));return}
 const choices=Object.fromEntries([o.status,...next[o.status].filter(status=>status!=='ready_to_dispatch'||session?.localDelivery||mode==='demo')].map(x=>[x,stages[x]??'Not set']));
 const s=select(choices,o.status);
 const message=el('p','','status');message.setAttribute('role','status');
 const commit=btn(session?.localDelivery?'Save delivery status':mode==='live'?'Update in Zoho':'Save demo order',async()=>{
  if(writingOrder)return;writingOrder=true;commit.disabled=true;
  try{
   if(mode==='live'){if(s.value===o.status)throw Error('Select a new delivery stage.');const r=await api('orders/'+encodeURIComponent(o.id)+'/delivery',{method:'PATCH',body:{status:s.value,expected:o.status}});o.status=r.status??s.value}
   else{o.status=s.value;remember('orders',orders)}
   $('detail').close();render();toast('Order '+(o.number??o.id)+' updated to '+stages[o.status]+'.');
  }catch(e){message.textContent=safeText(e)}
  finally{writingOrder=false;commit.disabled=false}
 },'solid');
 const fields=add(el('div','','order-form'),field('Delivery status',s));
 fields.append(commit,message);b.append(fields);
}
function paymentCopyCell(value,label,tooltip){
 if(!value||value==='—')return '—';
 const control=el('button',label==='automation log'?'Copy log':'Copy','test-register-copy');
 control.type='button';
 control.setAttribute('aria-label','Copy '+label);
 control.setAttribute('aria-description',value);
 const hide=()=>{if(typeof tooltip.hidePopover==='function'&&tooltip.matches(':popover-open'))tooltip.hidePopover()};
 const preview=()=>{
  if(typeof tooltip.showPopover!=='function'){control.title=value;return}
  tooltip.textContent=value;
  if(!tooltip.matches(':popover-open'))tooltip.showPopover();
  const target=control.getBoundingClientRect(), box=tooltip.getBoundingClientRect(), margin=8;
  const left=Math.max(margin,Math.min(target.left+(target.width-box.width)/2,innerWidth-box.width-margin));
  const above=target.top-box.height-6;
  tooltip.style.left=left+'px';
  tooltip.style.top=(above>=margin?above:target.bottom+6)+'px';
 };
 control.addEventListener('pointerenter',event=>{if(event.pointerType!=='touch')preview()});
 control.addEventListener('pointerleave',()=>{if(document.activeElement!==control)hide()});
 control.addEventListener('focus',preview);
 control.addEventListener('blur',hide);
 control.addEventListener('keydown',event=>{if(event.key==='Escape')hide()});
 control.addEventListener('click',async()=>{
  try{
   await navigator.clipboard.writeText(value);
   hide();
   toast('Copied '+label+'.');
  }catch{
   window.prompt('Copy '+label+':',value);
   hide();
  }
 });
 return control;
}

function testPaymentRegister(kind='invoices'){
 const panel=add(el('section','','card test-register'),el('p','RAZORPAY TEST MODE','kicker'),el('h2',kind==='orders'?'Test checkouts':'Razorpay test payments'),el('p','Captured test payments only. No live charges or deliveries. These are not Zoho invoices.','dim'));
 const results=el('div'),note=el('p','','dim');note.setAttribute('role','status');
 const tooltip=el('div','','test-register-tip');tooltip.setAttribute('popover','manual');tooltip.setAttribute('aria-hidden','true');
 results.addEventListener('scroll',()=>{if(typeof tooltip.hidePopover==='function'&&tooltip.matches(':popover-open'))tooltip.hidePopover()},true);
 const refresh=btn('Refresh test payments',load,'nivi-refresh');
 const labels={not_applicable:'Test capture only',review_required:'Needs Zoho review',confirmed:'Reconciled in test Zoho'};
 const stages={before_customer:'Customer sync',before_sales_order:'Sales order creation',sales_order_response:'Sales order verification',
  before_invoice:'Linked invoice creation',invoice_response:'Invoice verification',before_invoice_field:'Invoice reference verification',
  before_mark_sent:'Invoice status update',before_payment:'Payment recording',payment_response:'Payment verification',complete:'Zoho payment verified'};
 const alerts={accepted:'Webhook accepted',delivery_unknown:'Delivery needs review',not_sent:'Pending',not_configured:'Webhook unconfigured'};
 async function load(){
  refresh.disabled=true;note.textContent='Loading test payments...';
  try{
   const data=await api('test-payments');
   if(!results.isConnected)return;
   if(!data.enabled||!data.items.length){
    results.replaceChildren();note.textContent=data.enabled?'No captured payments in the recent test checkout history.':'Test checkout is not enabled.';return;
   }
   note.textContent=data.limited?'Showing captures from the latest 100 test checkout attempts.':'';
   const items=[...data.items].sort((a,b)=>Number(b.status==='review_required')-Number(a.status==='review_required'));
   const rows=items.map(i=>{
    const references=[i.salesOrderId&&'SO '+i.salesOrderId,i.invoiceId&&(i.invoiceNumber||'Invoice '+i.invoiceId)].filter(Boolean).join(' / ');
    const log=[stages[i.automationStage],i.status==='confirmed'&&alerts[i.ownerAlert]].filter(Boolean).join(' · ');
    return [when(i.date),paymentCopyCell(i.paymentId,'test payment ID',tooltip),paymentCopyCell(i.orderId,'Razorpay order ID',tooltip),
     currency(i.amount/100),pill(i.invoiceState==='draft'?'Draft invoice created':labels[i.status]??'Unknown'),
     references?paymentCopyCell(references,'Zoho references',tooltip):'None confirmed',paymentCopyCell(log,'automation log',tooltip)];
   });
   if(typeof tooltip.hidePopover==='function'&&tooltip.matches(':popover-open'))tooltip.hidePopover();
   results.replaceChildren();
   if(items.some(i=>i.status==='review_required'))results.append(el('p','Check the payment reference in Razorpay and the isolated Zoho Books organisation before trying again. Do not charge a second time.','notice'));
   results.append(table(['Date','Test payment','Razorpay order','Amount','Zoho status','Zoho references','Automation log'],rows));
  }catch{if(results.isConnected)note.textContent='Test payments could not be loaded. Try refreshing.'}
  finally{refresh.disabled=false}
 }
 panel.append(refresh,note,results,tooltip);parent.append(panel);load();
}
function invoiceView(){
 parent.append(...heading('Invoices',mode==='demo'?'Sample invoice register. These are not tax invoices.':'Review balances and download official Zoho Books PDFs.'));
 const q=input('Search invoice or customer','search');q.value=invoiceQuery;const wrap=el('div');
 const summary=el('p','','dim');summary.setAttribute('role','status');
 const statusFilter=el('select');
 const available=new Set(invoices.map(i=>i.status).filter(Boolean));
 statusFilter.append(new Option('All statuses',''));
 for(const status of [...available].sort()){
  statusFilter.append(new Option(status,status));
 }
 invoiceStatus=available.has(invoiceStatus)?invoiceStatus:'';
 statusFilter.value=invoiceStatus;
 function draw(){
  if(mode==='live'&&!invoices.length){
   summary.textContent='';
   const title=busy?'Loading invoices':invoicesUnavailable?'Invoices unavailable':'No invoices yet';
   const explanation=busy?'Checking Zoho Books for company invoices.':invoicesUnavailable?'Refresh Zoho data to try again, or open Invoices directly in Zoho Books.':'When an invoice is created in Zoho Books A4, refresh this page to view it and download its PDF.';
   wrap.setAttribute('aria-busy',String(busy));
   wrap.replaceChildren(add(el('section','','card'),el('h2',title),el('p',explanation,'dim')));
   return;
  }
  wrap.removeAttribute('aria-busy');
  const v=q.value.trim().toLowerCase();
  const rows=invoices.filter(i=>(!invoiceStatus||i.status===invoiceStatus)&&(!v||[i.number,i.customer].join(' ').toLowerCase().includes(v))).map(i=>[i.number,i.customer,when(i.date),pill(i.status||'-'),currency(i.total),invoiceRowActions(i)]);
  summary.textContent=(invoicesUnavailable?'Showing previously loaded invoices. ':'')+'Showing '+rows.length+' of '+invoices.length+' invoices.';
  if(!rows.length){recordEmpty('No invoices match these filters.',wrap,()=>{q.value='';invoiceQuery='';statusFilter.value='';invoiceStatus='';draw();q.focus()});return}
  wrap.replaceChildren(table(['Invoice','Customer','Date','Status','Total','Details'],rows));
 }
 q.addEventListener('input',()=>{invoiceQuery=q.value;draw()});
 statusFilter.addEventListener('change',()=>{invoiceStatus=statusFilter.value;draw()});
 if(mode==='live')parent.append(booksRecordActions('invoices'));
 if(invoices.length)parent.append(add(el('div','','toolbar'),field('Search invoices',q),field('Invoice status',statusFilter)));
 parent.append(summary,wrap);draw();
 if(mode==='live')testPaymentRegister();
}
function invoiceRowActions(i){
 const actions=add(el('div','','invoice-row-actions'),btn('View invoice',()=>openInvoice(i)));
 const pdf=pdfAction('invoices',i.id,i.number,{compact:true});
 if(pdf)actions.append(pdf);
 return actions;
}
function openInvoice(i){
 const b=dialog('Invoice '+i.number);
 b.append(el('p',mode==='demo'?'DEMO DOCUMENT: NOT A TAX INVOICE':'Invoice overview from Zoho Books','notice'));
 const pdf=pdfAction('invoices',i.id,i.number);
 if(pdf)b.append(pdf);
 const detail=[['Customer',i.customer],['Date',when(i.date)],['Status',i.status],['Total',currency(i.total)],['Balance',i.balance==null?'Not available':currency(i.balance)]];
 if(i.order)detail.unshift(['Order',i.order]);
 b.append(table(['Field','Value'],detail));
 if(mode==='demo')b.append(add(el('div','','invoice-actions'),btn('Print sample overview',()=>window.print())));
}
function clearPhotos(){for(const p of staged)URL.revokeObjectURL(p.url);staged=[]}
async function inspectFile(file){
 const types=mode==='live'?['image/jpeg','image/png']:['image/jpeg','image/png','image/webp'];
 if(!types.includes(file.type)||file.size>(mode==='live'?5:9)*1024*1024)throw Error(mode==='live'?'Use JPG or PNG under 5 MB.':'Use JPG, PNG or WebP under 9 MB.');
 const url=URL.createObjectURL(file),i=new Image();i.src=url;
 try{
  await i.decode();
  if(!i.naturalWidth||!i.naturalHeight)throw Error('The image could not be read.');
  const c=document.createElement('canvas');const s=Math.min(1,96/Math.max(i.naturalWidth,i.naturalHeight));
  c.width=Math.max(1,Math.round(i.naturalWidth*s));c.height=Math.max(1,Math.round(i.naturalHeight*s));
  const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(i,0,0,c.width,c.height);
  const suggested=suggestPhoto(ctx.getImageData(0,0,c.width,c.height),file.name);
  const digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  const sku='NIVI-'+Array.from(new Uint8Array(digest).slice(0,8),b=>b.toString(16).padStart(2,'0')).join('').toUpperCase();
  return {file,url,suggested,sku,name:suggested.name||'Saree',weave:suggested.weave||'',rate:'',purchaseRate:'',description:'',unit:'pcs',state:'Review required'};
 }catch(e){URL.revokeObjectURL(url);throw e}
}
function catalogPhoto(p){
 if(!p.image||p.image==='nivi-mark.svg')return el('span','No photo','dim');
 const img=el('img','','catalog-photo');img.alt=p.name||'Product photo';img.loading='lazy';img.decoding='async';img.width=52;img.height=52;
 img.addEventListener('error',()=>img.replaceWith(el('span','Photo unavailable','dim')),{once:true});
 img.src=p.image;return img;
}

const galleryRoles=Object.freeze([
 ['front','Front'],['back','Back'],['border','Border'],['close-up','Close-up'],['pallu','Pallu'],['fabric','Fabric'],
 ...Array.from({length:6},(_,i)=>['detail-'+(i+1),'Detail '+(i+1)])
]);
function galleryProductId(product){
 const id=String(product.zohoItemId??product.id??'');
 return /^\d{5,24}$/.test(id)?id:null;
}
function openProductGallery(product,{writable}){
 const itemId=galleryProductId(product);
 if(!itemId||mode!=='live')return;
 const endpoint='gallery/manage/'+itemId, dlg=$('detail');
 const body=dialog('Gallery: '+product.name), container=el('div','','order-form');
 const status=el('p','Loading gallery...','status');
 status.setAttribute('role','status');
 const current=el('ul');
 const controls=el('div','','intake-fields');
 const wrapper=add(el('div','','order-form'),current,controls);
 wrapper.hidden=true;
 body.append(container);
 container.append(el('p','SKU: '+product.sku,'dim'),status,wrapper);
 const stillOpen=()=>container.isConnected&&dlg.open;
 let saving=false, gallery=new Map();
 function accept(value){
  if(!Array.isArray(value)||value.length>galleryRoles.length)throw Error('Unexpected gallery response. Try again.');
  const known=new Set(galleryRoles.map(([role])=>role));
  const next=new Map();
  for(const img of value){
   if(!known.has(img?.role)||next.has(img.role)||typeof img.url!=='string'||!new RegExp('^/api/nivi/gallery/'+itemId+'/[a-f0-9]{64}$').test(img.url))throw Error('Unexpected gallery image. Try again.');
   next.set(img.role,img.url);
  }
  gallery=next;
 }
 const fileList=new Map();
 function populate(){
  current.replaceChildren();
  for(const [role,label] of galleryRoles){
   const src=gallery.get(role);
   if(src){const pic=catalogPhoto({name:label+' view of '+product.name,image:src});
    current.append(add(el('li'),pic,el('span',label)));}
  }
  current.hidden=gallery.size===0;
  controls.replaceChildren();
  fileList.clear();
  if(!writable)return;
  for(const [role,label] of galleryRoles){
   const x=input('','file');x.accept='image/jpeg,image/png,image/webp';
   x.setAttribute('name',role);
   fileList.set(role,x);controls.append(field(label+(gallery.has(role)?' (replace existing)':''),x));
  }
 }
 const save=btn('Save gallery photos',async()=>{
  if(!stillOpen()||saving||!writable)return;
  const data=new FormData();let selected=0,totalBytes=0;
  for(const [role,x] of fileList){
   const f=x.files[0];if(!f)continue;
   if(f.type&&!['image/jpeg','image/png','image/webp'].includes(f.type)){
    status.textContent='Use JPEG, PNG or WebP for gallery photos.';x.focus();return;
   }
   if(f.size>8*1024*1024){status.textContent='Use images up to 8 MB each.';x.focus();return;}
   totalBytes+=f.size;
   if(totalBytes>24*1024*1024){status.textContent='Upload up to 24 MB at a time.';x.focus();return;}
   data.append(role,f,f.name);selected++;
  }
  if(!selected){status.textContent='Choose at least one photo.';fileList.values().next().value?.focus();return;}
  saving=true;save.disabled=true;status.textContent='Saving gallery photos...';
  for(const x of fileList.values())x.disabled=true;
  try{
   const r=await api(endpoint,{method:'POST',body:data});
   if(!stillOpen())return;
   accept(r.gallery);
   if([...data.keys()].some(role=>!gallery.has(role)))throw Error('The saved gallery could not be verified. Reload to check.');
   populate();
   status.textContent='Saved '+selected+' '+(selected===1?'photo':'photos')+'. '+gallery.size+' of 12 gallery slots used.';
   if(!dlg.contains(document.activeElement)||document.activeElement===document.body)save.focus();
  }catch(e){if(stillOpen())status.textContent=safeText(e)}
  finally{saving=false;save.disabled=false;for(const x of fileList.values())x.disabled=false;}
 },'solid');
 if(writable){
  wrapper.append(el('p','JPEG, PNG or WebP. Up to 8 MB per photo and 24 MB per upload. Empty slots leave existing photos in place.','dim'),save);
 }
 const retry=btn('Retry loading gallery',load);
 retry.hidden=true;container.append(retry);
 async function load(){
  status.textContent='Loading gallery...';retry.hidden=true;
  try{
   const r=await api(endpoint);
   if(!stillOpen())return;
   accept(r.gallery);populate();wrapper.hidden=false;
   status.textContent=gallery.size+' of 12 gallery slots used.'+(writable?'':' Gallery uploads are disabled for this workspace.');
  }catch(e){if(stillOpen()){status.textContent=safeText(e);retry.hidden=false;}}
 }
 load();
}

function galleryAction(p,writable){
 if(!galleryProductId(p))return 'Unavailable';
 const action=writable?'Edit gallery':'View gallery';
 const b=btn(action,()=>openProductGallery(p,{writable}),'nivi-zari');
 b.setAttribute('aria-label',action+' for '+p.name+' (SKU '+p.sku+')');
 return b;
}
function notifyCatalogueChange(){
 try{localStorage.setItem('nivi:catalog-updated',crypto.randomUUID())}catch{}
}
function openProductEditor(product,details){
 const body=dialog(product?'Edit Zoho product':'Add Zoho product');
 const form=el('form','','order-form');
 const status=el('p','','status');status.setAttribute('role','status');
 for(const [key,label,value] of [
  ['sku','SKU',product?.sku??''],['name','Product name',product?.name??''],
  ['rate','Selling price (₹)',product?.rate??''],['purchaseRate','Purchase rate (₹)',details?.purchaseRate??''],['unit','Usage unit',details?.unit??''],
  ['description','Description',details?.description??product?.description??''],
 ]){
  const control=key==='description'?el('textarea'):input('',['rate','purchaseRate'].includes(key)?'number':'text');
  control.name=key;control.value=value;control.required=['sku','name','rate'].includes(key);
  if(key==='sku'&&product)control.readOnly=true;
  if(['rate','purchaseRate'].includes(key)){control.min=key==='rate'?'0.01':'0';control.step='0.01'}
  form.append(field(label,control));
 }
 const save=el('button','Save to Zoho Books','solid');save.type='submit';
 form.append(save,status);body.append(form);
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(save.disabled)return;
  const data=new FormData(form);data.set('intent',product?'edit':'create');
  if(product){
   if(String(data.get('purchaseRate')??'')===String(details?.purchaseRate??''))data.delete('purchaseRate');
   if(String(data.get('unit')??'')===String(details?.unit??''))data.delete('unit');
  }
  save.disabled=true;status.textContent='Saving to Zoho Books…';
  try{
   const result=await api('products',{method:'POST',body:data});
   notifyCatalogueChange();
   if(form.isConnected)$('detail').close();
   await refreshLive();
   toast('Verified in Zoho Books: '+result.item.name+' · '+result.item.sku);
  }catch(e){status.textContent=safeText(e);save.disabled=false}
 });
}
function productsView(){
 const live=mode==='live',canUpload=!live||(session?.booksProductWrites??!session?.booksReadOnly);
 parent.append(...heading('Products',live?'Manage item details in Zoho Books and product galleries in Nivi.':'Turn photos into product drafts, then review and save.'));
 if(live)parent.append(directBooksWorkflow());
 if(live&&canUpload)parent.append(btn('Add product',()=>openProductEditor(),'solid'));
 const box=add(el('details','','card'),el('summary','Optional: Bulk photo intake'),el('p','Start with photos. Review suggested names and SKUs, then enter a selling price. Confirm fabric only if you know it.','dim'));
 box.open=bulkIntakeOpen||staged.length>0;
 box.addEventListener('toggle',()=>{if(box.isConnected)bulkIntakeOpen=box.open;});
 const files=input('','file');files.id='batchFiles';files.accept=live?'image/jpeg,image/png':'image/jpeg,image/png,image/webp';files.multiple=true;
 const {length:initialCount}=staged;
 const report=el('p',initialCount?initialCount+' draft photos ready to review.':'Up to 12 photos per batch. Manage stock in Zoho Books.','status');report.id='intakeReport';report.setAttribute('role','status');
 let grid=el('div','','intake');let book=el('div');
 files.addEventListener('change',async()=>{
  if(syncing)return;
  const selected=[...files.files];if(!selected.length)return;
  clearPhotos();report.textContent='Checking photos on this device…';files.disabled=true;
  let failed=0;
  for(const file of selected.slice(0,12)){
   try{staged.push(await inspectFile(file))}catch{failed++}
  }
  files.disabled=false;files.value='';
  report.textContent=staged.length+' draft photos ready.'+(failed?' '+failed+' could not be read.':'')+(selected.length>12?' Only the first 12 were staged.':'');
  drawIntake();
 });
 function drawBook(){
  const title=el('h2',live?'Zoho Books catalogue':'Catalogue snapshot and local drafts');
  if(live&&busy&&!products.length){book.replaceChildren(title,el('p','Loading products from Zoho Books…','status'));return}
  const availability=catalogUnavailable?(products.length?'Zoho could not refresh the catalogue. These are the last loaded products; stock may have changed.':'Zoho products could not be loaded. No sample products are shown in this workspace.'):detailsUnavailable?'Zoho product details could not be refreshed. '+(detailsError||'Purchase rates, units and on-hand counts may be outdated.'):'';
  book.replaceChildren(title,...(live&&availability?[el('p',availability,'notice'),btn('Retry Zoho refresh',refreshLive)]:[]),...(live&&detailsLoading?[el('p','Loading purchase rates, units and stock details from Zoho Books…','status')]:[]),el('p',live?'Only products with verified stock can be purchased.':'Public catalogue snapshot plus local demo drafts. No records are written to Zoho.','dim'),
   table(['Photo','SKU','Product',...(live?['Gallery']:[]),...(live&&canUpload?['Actions']:[]),'Description','Selling price','Purchase rate','Usage unit','Stock on hand','Available to sell'],products.map(p=>{const d=productDetails.get(String(p.sku).toUpperCase())??p;return [catalogPhoto(p),p.sku,p.name,...(live?[galleryAction(p,canUpload)]:[]),...(live&&canUpload?[btn('Edit product',()=>openProductEditor(p,d))]:[]),d.description||p.weave||'-',currency(p.rate),d.purchaseRate==null?'-':currency(d.purchaseRate),d.unit||'-',d.stockOnHand??(live&&detailsUnavailable?'Unavailable':'Not tracked'),p.stock??'Not verified'];})));
 }
 function drawIntake(){
  grid.replaceChildren();
  if(!staged.length)return;
  staged.forEach((p,i)=>{
   const thumb=el('img');thumb.src=p.url;thumb.alt='Draft photo '+(i+1);
   const original=staged.findIndex((other,j)=>j<i&&similarPhoto(p.suggested,other.suggested));
   const meta=el('p',[p.suggested.colour||'Colour unconfirmed',p.suggested.category==='Unclassified'?'Fabric not inferred':p.suggested.category,original>=0?'Similar to photo '+(original+1)+'; check whether it is the same saree.':null].filter(Boolean).join(' · '),'dim');
   const content=add(el('div'),el('h3',p.file.name),meta);
   const f=el('div','','intake-fields');
   const more=add(el('details','','draft-optional'),el('summary','Optional product details'));
   const optional=el('div','','intake-fields');more.append(optional);
   for(const [key,name,type] of [['name','Product name','text'],['sku','SKU (auto-generated)','text'],['rate','Selling price (₹)','number'],['weave','Weave or material','text'],['purchaseRate','Purchase rate (₹)','number'],['unit','Usage unit','text'],['description','Product description','textarea']]){
    const x=type==='textarea'?el('textarea'):input('',type);x.value=p[key]??'';if(key==='description'){x.maxLength=1500;x.rows=2}if(key==='unit')x.maxLength=20;x.disabled=p.state.startsWith('Saved');
    if(key==='rate'||key==='purchaseRate'){x.min=key==='rate'?'0.01':'0';x.step='0.01'}
    x.addEventListener('input',()=>p[key]=x.value);
    (['name','sku','rate'].includes(key)?f:optional).append(field(name,x));
   }
   content.append(f,more,el('p',p.state,'status'));grid.append(add(el('article','','intake-item'),thumb,content));
  });
  const commit=btn(live?'Approve and upload to Zoho Books':'Approve and save demo drafts',async()=>{
   if(syncing||!canUpload)return;
   const pending=staged.filter(p=>!p.state.startsWith('Saved'));
   if(!pending.length){report.textContent='Nothing left to save.';return}
   const keys=pending.map(p=>p.sku.trim().toUpperCase());
   if(pending.some((p,i)=>!p.name.trim()||!p.rate||!Number.isFinite(Number(p.rate))||Number(p.rate)<=0||!/^[A-Z0-9][A-Z0-9_-]{1,59}$/.test(keys[i]))){report.textContent='Each draft needs a name, a unique SKU and a positive selling price.';return}
   if(pending.some(p=>!p.unit?.trim()||(p.purchaseRate&&!/^\d{1,8}(\.\d{1,2})?$/.test(p.purchaseRate)))){report.textContent='Enter a usage unit and either leave purchase rate blank or enter a valid INR amount.';return;}
   if(new Set(keys).size!==keys.length){report.textContent='Use one row per SKU. Keep the preferred image before saving repeated shots.';return}
   const known=new Set(products.map(row=>String(row.sku).trim().toUpperCase()));
   if(keys.some(k=>known.has(k))&&!window.confirm('One or more SKUs already exist. Continue and update those products?'))return;
   syncing=true;files.disabled=true;commit.disabled=true;grid.querySelectorAll('input,textarea').forEach(x=>x.disabled=true);
   let saved=0;
   for(let i=0;i<pending.length;i++){
    const p=pending[i],d={sku:keys[i],name:p.name.trim(),weave:p.weave.trim(),rate:Number(p.rate),description:p.description.trim(),unit:p.unit.trim(),purchaseRate:p.purchaseRate===''?null:Number(p.purchaseRate),stock:null};
    try{
     if(live){const data=new FormData();for(const key of ['sku','name','rate','unit'])data.append(key,d[key]);if(d.purchaseRate!==null)data.append('purchaseRate',String(d.purchaseRate));data.append('description',[d.description,d.weave?'Weave/material: '+d.weave:''].filter(Boolean).join('\n'));data.append('image',p.file,p.file.name);const r=await api('products',{method:'POST',body:data});p.state=(r.imageVerified?'Saved to Zoho Books - photo verified':'Saved to Zoho Books')+' | '+r.action}
     else{p.state='Saved in demo only'}
     if(!live){const idx=products.findIndex(x=>x.sku===d.sku);if(idx===-1)products.push(d);else products[idx]={...products[idx],...d,stock:products[idx].stock};}
     saved++;
    }catch(e){p.state='Not completed: '+safeText(e)}
   }
   let verified=true;
   if(!live)remember('products',products);
   if(live&&saved){notifyCatalogueChange();try{
    const current=await api('catalog');
    if(current.mode!=='zoho-books'||current.stale||!Array.isArray(current.catalogue))throw Error('Catalogue unavailable');
    products=current.catalogue;catalogUnavailable=false;await reloadProductDetails();detailsUnavailable=false;const fetched=new Set(products.map(row=>String(row.sku).toUpperCase()));
    verified=pending.filter(p=>p.state.startsWith('Saved')).every(p=>fetched.has(p.sku.trim().toUpperCase()));
   }catch{verified=false}}
   syncing=false;files.disabled=false;drawIntake();drawBook();report.textContent=saved+' of '+pending.length+' drafts saved. '+(live&&saved?(verified?'Refreshed from Zoho Books.':'Catalogue refresh could not confirm all saved products yet. '):'')+' Review any errors below.';
  },'solid');
  const clear=btn('Clear batch',()=>{if(!syncing){clearPhotos();drawIntake();report.textContent='Batch cleared.'}});
  if(!canUpload)grid.append(el('p','Zoho uploads are disabled in read-only mode. You can review photo suggestions here.','dim'),clear);
  else grid.append(add(el('div','','invoice-actions'),commit,clear));
 }
 box.append(field('Upload saree photos',files),report,grid);parent.append(box,add(el('div','','card'),book));drawBook();drawIntake();
 if(live&&!detailsRequested)void reloadProductDetails();
}
function collectionsView(){
 const card=add(el('section','','card'),el('h2','Catalogue groups'),el('p',mode==='live'?'Collections reflect categories and weaves in the Zoho catalogue. Change product classification through Zoho Books.':'Sample categories. No Zoho data is modified.','dim'));
 const tally=new Map();
 for(const p of products){
  const type=String(p.category||p.weave||'').trim();
  const title=type&&type.toLowerCase()!=='unclassified'?type:'Unclassified';
  tally.set(title,(tally.get(title)||0)+1);
 }
 const rows=[...tally].sort(([a],[b])=>a.localeCompare(b));
 card.append(table(['Collection or weave','Products'],rows),add(el('div','','invoice-actions'),link('View Products','#products','nivi-zari'),link('View storefront collections','collections.html','nivi-zari')));
 parent.append(...heading('Collections','Review catalogue groups and manage what visitors see.'),card);
 if(mode==='live')renderStoreContent(parent,api);
 else parent.append(el('p','Storefront announcements are unavailable in demo mode.','notice'));
}
function adviserView(){
 parent.append(...heading('Sales adviser','Get ideas based on your stock, orders and upcoming occasions, not live market trends.'));
 const panel=el('div','','chat'),prompt=el('form','','chat-form');const q=input('For example: How can we grow sales this month?');
 q.required=true;q.maxLength=350;const submit=el('button','Ask adviser','solid');submit.type='submit';prompt.append(field('Ask Nivi',q),submit);
 const list=el('div','','chat-log');list.setAttribute('aria-live','polite');
 function draw(){list.replaceChildren();
  for(const {question,result} of chat){
   const item=add(el('article'),el('p','You: '+question,'dim'),el('h3',result.headline),el('p',result.summary));
   const actions=el('ol');for(const a of result.actions)actions.append(add(el('li'),el('strong',a.title+': '),el('span',a.detail)));item.append(actions);
   if(result.basis)item.append(el('p',result.basis,'dim'));
   if(result.season?.length){
    const occasions=el('ul');for(const event of result.season)occasions.append(el('li',event.name+' ('+event.date+'): '+event.idea));
    item.append(el('strong','Upcoming seasonal opportunities'),occasions);
   }
   list.append(item);
  }
 }
 function ask(s){if(!s.trim())return;q.value='';chat.push({question:s,result:salesAdvice(s,{orders,products,now:new Date()})});if(chat.length>8)chat.shift();draw()}
 const samples=['What can increase saree sales?','Which stocked sarees should I promote?','What campaign should I plan next?'];
 prompt.addEventListener('submit',e=>{e.preventDefault();ask(q.value)});
 const editorial=add(el('article','','card'),el('h2','December campaign idea'),el('p','Try a daytime wedding edit with in-stock red and emerald cottons. Compare clicks and orders with your main collection.'),el('p','Inspiration, not a Nivi demand forecast.','dim'),link('Source: Aza Fashions’ winter 2026 wedding guide','https://www.azafashions.com/blog/winter-indian-wedding-guest-outfits-2026/','pill'));
 panel.append(editorial,add(el('div','','suggestions'),...samples.map(s=>btn(s,()=>ask(s)))),prompt,list);parent.append(panel);draw();
}
function render(){
 if(mode==='signed-out')return;
 parent.replaceChildren();
 const pages={home,orders:orderView,products:productsView,invoices:invoiceView,adviser:adviserView,collections:collectionsView,content:collectionsView};
 pages[active]();
}
configure();
