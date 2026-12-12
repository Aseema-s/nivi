'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const el=(t,s='',c='')=>{const n=document.createElement(t);if(s)n.textContent=s;if(c)n.className=c;return n};
 const mk=(label,action,cl='subtle')=>{const b=el('button',label,cl);b.type='button';b.addEventListener('click',action);return b};
 const nav=$('accountLink'), status=$('commerceStatus');
 const states=['Andaman and Nicobar Islands','Andhra Pradesh','Arunachal Pradesh','Assam','Bihar','Chandigarh','Chhattisgarh','Dadra and Nagar Haveli and Daman and Diu','Delhi','Goa','Gujarat','Haryana','Himachal Pradesh','Jammu and Kashmir','Jharkhand','Karnataka','Kerala','Ladakh','Lakshadweep','Madhya Pradesh','Maharashtra','Manipur','Meghalaya','Mizoram','Nagaland','Odisha','Puducherry','Punjab','Rajasthan','Sikkim','Tamil Nadu','Telangana','Tripura','Uttar Pradesh','Uttarakhand','West Bengal'];
 let cfg={},customer=null,profile=null,failedUpdate=false,cartRequest=null;
 const scripts=new Map();
 // Only a signed-in shopper's sample address, scoped to this browser tab.
 const draftKey='nivi:sample-address:v1';
 const draftFields={name:100,phone:15,street:250,city:100,state:100,pincode:6};
 function clearAddressDraft(){try{sessionStorage.removeItem(draftKey)}catch{}}
 function restoreAddressDraft(form){
  let saved;try{saved=JSON.parse(sessionStorage.getItem(draftKey)||'null')}catch{}
  if(!saved||saved.owner!==customer?.email||!Number.isFinite(saved.at)||Date.now()-saved.at>2*60*60*1000||saved.at>Date.now()||!saved.fields){clearAddressDraft();return false}
  for(const [key,max] of Object.entries(draftFields)){
   const field=form.elements.namedItem(key),value=saved.fields[key];
   if(field&&typeof value==='string'&&value.length<=max&&(key!=='state'||states.includes(value)))field.value=value;
  }
  return true;
 }
 function rememberAddressDraft(form){
  if(!customer?.email)return;
  const fields={};
  for(const [key,max] of Object.entries(draftFields)){
   const field=form.elements.namedItem(key);fields[key]=String(field?.value??'').slice(0,max);
  }
  try{sessionStorage.setItem(draftKey,JSON.stringify({owner:customer.email,at:Date.now(),fields}))}catch{}
 }
 const api=async(path,method='GET',data)=>{
  const headers={Accept:'application/json'};
  if(method!=='GET'){headers['Content-Type']='application/json';if(customer?.csrf)headers['X-CSRF-Token']=customer.csrf}
  const r=await fetch('/api/nivi/'+path,{method,headers,credentials:'same-origin',...(data===undefined?{}:{body:JSON.stringify(data)})});
  if(!r.headers.get('content-type')?.includes('json'))throw Error('This private preview isn’t connected.');
  const x=await r.json();if(!r.ok){const err=Error(x.error||'The request did not finish.');err.status=r.status;throw err}return x;
 };
 function loadScript(uri){
  if(!scripts.has(uri))scripts.set(uri,new Promise((resolve,reject)=>{
   const s=document.createElement('script');
   const timer=setTimeout(failed,10000);
   function failed(){clearTimeout(timer);s.remove();reject(Error('The connection could not load. Retry in Chrome if you are using an in-app browser.'))}
   s.src=uri;s.async=true;s.onload=()=>{clearTimeout(timer);resolve()};s.onerror=failed;document.head.append(s);
  }).catch(e=>{scripts.delete(uri);throw e}));
  return scripts.get(uri);
 }
 function restorePanel(){if($('bagPage')?.querySelector('form'))return;const panel=$('panel');if(!panel.open)panel.showModal()}
 function openGateway(gateway){const panel=$('panel');if(panel.open)panel.close();try{gateway.open()}catch(e){restorePanel();throw e}}
 function setNav(){if(nav){nav.textContent=customer?.name?.trim()?.split(/\s+/)[0]||'Login';nav.setAttribute('aria-label',customer?'My account and orders':'Customer login')}}
 function modal(title,subtitle){
  const panel=$('panel'),body=$('panelBody'),header=el('div','','nivi-account-banner'),content=el('div','','nivi-account-content');
  header.append(el('p','NIVI PRIVATE SHOPPING','eyebrow'),el('h2',title),el('p',subtitle));
  body.replaceChildren(header,content);if(!panel.open)panel.showModal();return content;
 }
 function orderLoading(){
  const hint=el('p');hint.setAttribute('role','status');hint.dataset.loading='true';
  const fold=el('span','','nivi-loading-mark');fold.setAttribute('aria-hidden','true');
  hint.append(fold,el('span','Loading your orders…'));return hint;
 }
 function updateOrderHint(hint,message){delete hint.dataset.loading;hint.textContent=message}
 function authUI(body,after,{redirectStaff=true}={}){
  const auth=el('div','','nivi-auth');body.append(auth);
  if(!cfg.customerGoogleClientId){
   auth.append(el('p','Google sign-in is unavailable in this preview.','checkout-help'));return;
  }
  const holder=el('div','','nivi-google'),msg=el('p','','checkout-status');
  const retry=mk('Retry Google sign-in',renderGoogle);retry.hidden=true;
  msg.setAttribute('role','status');auth.append(holder,msg,retry);
  let attempt=0;
  function renderGoogle(){
   const version=++attempt;
   retry.hidden=true;holder.replaceChildren();msg.textContent='Loading Google sign-in...';
   const timer=setTimeout(()=>{
    if(version!==attempt||!holder.isConnected)return;
    msg.textContent="Google sign-in is taking longer than expected. Retry, or open this local store in Chrome if you're in an in-app browser.";
    retry.hidden=false;
   },6000);
   loadScript('https://accounts.google.com/gsi/client').then(()=>{
    if(version!==attempt||!holder.isConnected){clearTimeout(timer);return}
    const g=window.google?.accounts?.id;if(!g)throw Error('Google sign-in did not load.');
    g.initialize({client_id:cfg.customerGoogleClientId,callback:async result=>{
     if(version!==attempt||!holder.isConnected)return;
     clearTimeout(timer);msg.textContent='Signing in...';
     try{customer=await api('customer/google','POST',{credential:result.credential});profile=null;
      if(redirectStaff&&customer.admin===true){window.location.assign('/admin.html');return}
      setNav();if(version===attempt&&holder.isConnected)after()}
     catch(e){msg.textContent=e.message;retry.hidden=false}
    }});
    g.renderButton(holder,{theme:'filled_black',type:'standard',shape:'pill',text:'continue_with',width:232});
    if(holder.childElementCount){clearTimeout(timer);msg.textContent='';}
   }).catch(e=>{
    clearTimeout(timer);
    if(version!==attempt||!holder.isConnected)return;
    msg.textContent=e.message;retry.hidden=false;
   });
  }
  renderGoogle();
 }
 function accountPhoto(p){
  if(!p?.image||p.image==='nivi-mark.svg')return null;
  const img=el('img','','nivi-account-product-photo');img.loading='lazy';img.decoding='async';img.width=80;img.height=88;img.alt='';
  img.addEventListener('error',()=>img.remove(),{once:true});img.src=p.image;return img;
 }
 function handleExpired(e){
  if(e.status!==401)return false;
  customer=null;profile=null;cartRequest=null;clearAddressDraft();setNav();openAccount();return true;
 }
 function shoppingAction(id){
  $('panel').close();
  const target=$(id);
  if(id==='saved'&&target?.getAttribute('aria-pressed')==='true')$('shop')?.scrollIntoView();
  else target?.click();
 }
 function localLists(){
  const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem('nivi-preview:'+key))??fallback}catch{return fallback}};
  const saved=read('saved',[]),bag=read('bag',{});
  const quantity=bag&&typeof bag==='object'?Object.values(bag).filter(n=>Number.isInteger(n)&&n>0&&n<=9).reduce((a,b)=>a+b,0):0;
  return [Array.isArray(saved)?saved.filter(v=>typeof v==='string').length:0,quantity];
 }
 function openAccount(){
  if(!cfg.customerGoogleClientId&&!customer){modal('My orders','Orders paid from this browser appear here.');return}
  const body=modal(customer?'My account':'Customer login',customer?'Your profile, sarees and orders in one place.':'Continue with Google to save your profile and view orders.');
  if(customer?.guest){body.append(mk('View test payments',showOrders));return}
  if(!customer){authUI(body,openAccount);const staff=el('a','Super Admin sign-in','nivi-account-link');staff.href='/admin.html';body.append(staff);return}
  const [saved,bag]=localLists(),actions=el('div','','nivi-account-actions');
  const hello=el('div','','nivi-profile-hello');hello.append(el('strong',customer.name||'Nivi shopper'),el('p',customer.email));
  actions.append(mk('♡ Saved ('+saved+')',()=>shoppingAction('saved')),mk('Bag ('+bag+')',()=>shoppingAction('bag')),mk('My orders',showOrders,'nivi-zari'));
  if(customer.admin===true){const admin=el('a','Super Admin','nivi-account-link');admin.href='/admin.html';actions.append(admin)}
  const profileBox=el('section','','nivi-profile-box');
  body.append(hello,actions,profileBox,mk('Sign out',async()=>{
   try{await api('customer/logout','POST');window.google?.accounts?.id?.disableAutoSelect();clearAddressDraft();customer=null;profile=null;cartRequest=null;setNav();openAccount()}
   catch(e){if(!handleExpired(e))body.append(el('p',e.message,'checkout-help'))}
  }));
  loadProfile(profileBox);
 }
 async function loadProfile(box){
  const owner=customer, hint=el('p','Loading your profile…','checkout-status');hint.setAttribute('role','status');
  box.replaceChildren(el('h3','Delivery profile'),hint);
  let saved;
  try{const data=await api('customer/profile');if(!box.isConnected||customer!==owner)return;saved=data.profile??null;profile=saved}
  catch(e){if(!box.isConnected||customer!==owner||handleExpired(e))return;hint.textContent=e.message;box.append(mk('Retry',()=>loadProfile(box)));return}
  const form=el('form','','payment-form'),fields=el('div','','checkout-fields'),msg=el('p','','checkout-status');msg.setAttribute('role','status');
  const summary=el('p',saved?'Update the delivery details you want Nivi to remember.':'Save a delivery name and address for next time.');
  fields.append(field('name','Full name',{autocomplete:'name'}),field('phone','Mobile number',{type:'tel',autocomplete:'tel'}),field('street','House, street and area',{autocomplete:'street-address',wide:true}),field('city','City or town',{autocomplete:'address-level2'}),field('state','State or union territory',{autocomplete:'address-level1'}),field('pincode','PIN code',{autocomplete:'postal-code'}));
  const values={name:customer.name||'',state:'',...(saved??{})};
  for(const key of Object.keys(draftFields)){const node=fields.querySelector('[name="'+key+'"]');if(node&&typeof values[key]==='string')node.value=values[key]}
  const save=el('button','Save delivery profile','primary');save.type='submit';
  hint.replaceWith(summary);form.append(fields,save,msg);box.append(form);
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(save.disabled)return;
   save.disabled=true;msg.textContent='Saving…';
   try{const result=await api('customer/profile','PUT',Object.fromEntries(new FormData(form)));if(customer!==owner)return;profile=result.profile??null;msg.textContent='Delivery profile saved.'}
   catch(e){if(box.isConnected&&customer===owner&&!handleExpired(e))msg.textContent=e.message}
   finally{save.disabled=false}
  });
 }
 function appendDelivery(row,order){
  const status=String(order.deliveryStatus||'').trim(),state=status.toLowerCase().replace(/[_-]+/g,' ');
  const aliases=new Map([['order placed',0],['placed',0],['confirmed',0],['new',0],['packed',1],['ready to dispatch',2],['shipped',3],['dispatched',3],['in transit',3],['out for delivery',4],['delivered',5]]);
  if(status||order.booksSync==='confirmed'){
   const steps=['Order placed','Packed','Ready to dispatch','Shipped','Out for delivery','Delivered'];
   const active=aliases.get(state)??(!status?0:null);
   if(active===null){row.append(el('p',status,'nivi-tracking-status'))}
   else{
    const progress=el('ol','','nivi-order-progress');progress.setAttribute('aria-label','Shipment progress');
    steps.forEach((label,idx)=>{const step=el('li',label);if(idx===active)step.setAttribute('aria-current','step');if(idx<active)step.dataset.complete='true';progress.append(step)});
    row.append(progress)
   }
  }
  const tracking=order.tracking;if(!tracking||typeof tracking!=='object')return;
  const box=el('div','','nivi-courier-card'),carrier=String(tracking.carrier||'Courier');
  box.append(el('strong',carrier+' tracking'));
  if(typeof tracking.code==='string'&&tracking.code){const code=el('code',tracking.code);box.append(code);if(navigator.clipboard?.writeText){
   const notice=el('p','','checkout-status');notice.setAttribute('role','status');
   box.append(mk('Copy tracking code',async()=>{try{await navigator.clipboard.writeText(tracking.code);notice.textContent='Tracking code copied.'}catch{notice.textContent='Select the tracking code to copy it.'}}),notice);
  }}
  if(/^st[ .-]*courier/i.test(carrier)){const track=el('a','Track with ST Courier','subtle');track.href='https://stcourier.com/track/shipment';track.target='_blank';track.rel='noopener';box.append(track)}
  const imgSrc=tracking.imageUrl??tracking.photoUrl;
  if(typeof imgSrc==='string'&&/^\/api\/nivi\/customer\/[\w/.-]+$/.test(imgSrc)){
   const img=el('img','','nivi-courier-barcode');img.alt='Courier barcode for this order';img.loading='lazy';img.decoding='async';img.addEventListener('error',()=>img.remove(),{once:true});img.src=imgSrc;box.append(img);
  }
  row.append(box);
 }
 function addOrderLayouts(content){
  const options=[['gallery','Royal Gallery'],['editorial','Editorial Split'],['certificate','Silk Certificate']];
  const wrapper=el('div','','nivi-orders-layout'), group=el('div');
  group.setAttribute('role','group');group.setAttribute('aria-label','Order card style');
  let active='gallery';
  try{
   const stored=localStorage.getItem('nivi:order-card-style');
   if(options.some(([key])=>key===stored))active=stored;
  }catch{}
  const controls=options.map(([key,label])=>mk(label,()=>{
   select(key);
   try{localStorage.setItem('nivi:order-card-style',key)}catch{}
  }));
  function select(key){
   content.dataset.layout=key;
   controls.forEach((control,i)=>control.setAttribute('aria-pressed',String(options[i][0]===key)));
  }
  group.append(...controls);
  wrapper.append(el('span','Card style'),group);
  content.prepend(wrapper);
  select(active);
 }
 async function showOrders(){
  const body=modal('My orders','Your order history.'),marker=orderLoading();
  body.classList.add('nivi-orders-content');body.append(marker);
  try{
   const data=await api('customer/orders');
   if(!customer)try{customer=await api('customer/session')}catch{}
   if(!marker.isConnected)return;
   const count=data.items.length+(data.pending?.length||0);
   if(count){
    const subtitle=body.previousElementSibling?.querySelector('p:last-child');
    if(subtitle)subtitle.textContent='Orders placed from this browser · '+count+(count===1?' order':' orders');
    marker.hidden=true;
    if(data.items.length)addOrderLayouts(body);
   }else updateOrderHint(marker,'No test orders yet.');
   for(const o of data.items){
    const row=el('article','','order-history-row'),summary=el('div','','nivi-order-summary');
    summary.append(el('strong',o.booksOrderNumber||o.orderId),el('span',new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(o.amount/100)+' · '+o.date));
    row.append(summary,el('p',o.booksSync==='not_applicable'?'Razorpay test payment. No Zoho record was created.':o.booksSync==='confirmed'?(o.invoiceState==='draft'?'Zoho Books draft invoice '+o.invoiceNumber:'Test payment recorded in Zoho.'):'Test payment captured. Zoho reconciliation needs review.'));appendDelivery(row,o);
    if(Array.isArray(o.items)&&o.items.length){
     const list=el('ul','','nivi-receipt-lines');
     for(const p of o.items){
      const entry=el('li');const current=(window.NIVI_CATALOG??[]).find(x=>x.sku===p.sku);
      const img=accountPhoto(current);if(img)entry.append(img);
      entry.append(el('span',(p.name||current?.name||p.sku)+' × '+p.quantity));list.append(entry);
     }
     row.append(list);
    }
    body.append(row);
   }
   for(const order of data.pending??[]){
    const row=el('article','','order-history-row'),feedback=el('p','Test payment not confirmed in Nivi. Check payment status before trying again.');feedback.setAttribute('role','status');
    const action=async resume=>{
     for(const b of row.querySelectorAll('button'))b.disabled=true;
     try{
      await api('checkout/recover','POST',{orderId:order.orderId});
      return showOrders();
     }catch(e){
      feedback.textContent=e.message;
      if(!resume||e.message!=='Razorpay hasn’t captured a payment for this order yet.'){
       for(const b of row.querySelectorAll('button'))b.disabled=false;return;
      }
     }
     try{
      await loadScript('https://checkout.razorpay.com/v1/checkout.js');
      const release=()=>{restorePanel();for(const b of row.querySelectorAll('button'))b.disabled=false;};
      const r=new window.Razorpay({key:order.keyId,order_id:order.orderId,amount:order.amount,currency:order.currency,name:'Nivi',description:'NiVi sarees',modal:{ondismiss:release},handler:async result=>{restorePanel();
       try{await api('checkout/verify','POST',result);showOrders()}
       catch(e){feedback.textContent=e.message+' Check payment status before paying again.';release();}
      }});
      openGateway(r);
     }catch(e){feedback.textContent=e.message;for(const b of row.querySelectorAll('button'))b.disabled=false;}
    };
    row.append(el('strong',order.orderId),feedback,mk('Check test payment',()=>action(false)),mk('Resume test checkout',()=>action(true)));body.append(row);
   }
  }catch(e){if(marker.isConnected&&!handleExpired(e))updateOrderHint(marker,e.message)}
 }
 function field(name,label,{type='text',required=true,autocomplete,wide=false}={}){
  const holder=el('label','',wide?'address-wide':'');
  let i;
  if(name==='state'){
   i=el('select');i.add(new Option('Select your state or union territory',''));for(const s of states)i.add(new Option(s,s));i.value='Tamil Nadu';
  }else if(name==='street'){i=el('textarea');i.rows=2;i.maxLength=250}
  else{i=el('input');i.type=type;i.maxLength=name==='pincode'?6:name==='phone'?15:100;}
  if(autocomplete)i.autocomplete=autocomplete;
  if(name==='pincode'){i.inputMode='numeric';i.pattern='[1-9][0-9]{5}';i.placeholder='600001'}
  if(name==='phone'){i.inputMode='tel';i.placeholder='+91 or 10-digit mobile'}
  i.name=name;i.required=required;holder.append(el('span',label),i);return holder;
 }
 async function checkoutUI(body,items,onPaid,summary){
  if(!window.NIVI_COMMERCE.test){body.append(el('p','Test checkout is not configured.','checkout-help'));return}
  if(cfg.guestTestCheckout&&(!customer||(!customer.guest&&!cfg.customerGoogleClientId))){
   const waiting=el('p','Preparing test checkout…','checkout-help');
   waiting.setAttribute('role','status');
   body.replaceChildren(waiting);
   try{customer=await api('checkout/guest','POST',{})}
   catch(e){waiting.textContent=e.message;body.append(mk('Try again',()=>checkoutUI(body,items,onPaid,summary)));return}
   if(!waiting.isConnected)return;
  }
  if(!customer){
   body.replaceChildren(el('h2','Sign in for test checkout'),el('p','Sign in with Google to continue. Your bag stays here; no real payment or delivery will take place.','checkout-help'));
   authUI(body,()=>checkoutUI(body,items,onPaid,summary),{redirectStaff:false});return;
  }
  const guest=!!customer.guest;
  const title=el('h1','Checkout');
  const layout=el('div','','payment-layout');
  const details=el('section','','payment-card');
  details.append(el('h2',guest?'Payment':'Delivery and payment'));
  layout.append(details);
  body.replaceChildren(title,layout);
  if(summary){
   const order=el('aside','','payment-card');
   const lines=el('ul','','payment-lines');
   for(const line of summary.lines){
    const row=el('li');
    row.append(el('span',line.name+' × '+line.quantity),el('strong',line.total));
    lines.append(row);
   }
   const total=el('p','','payment-total');
   total.append(el('span','Total'),el('strong',summary.total));
   order.append(el('h2','Order summary'),lines,total,mk('Back to bag',summary.back));
   layout.append(order);
  }
  
  const form=el('form','','payment-form'),fields=el('div','','checkout-fields'),msg=el('p','','checkout-status');msg.setAttribute('role','status');
  fields.append(field('name','Full name',{autocomplete:'name'}),field('phone','Mobile number',{type:'tel',autocomplete:'tel'}),field('street','House, street and area',{autocomplete:'street-address',wide:true}),field('city','City or town',{autocomplete:'address-level2'}),field('state','State or union territory',{autocomplete:'address-level1'}),field('pincode','PIN code',{autocomplete:'postal-code'}));
  const pay=el('button','Continue to payment','primary');pay.type='submit';
  if(!guest)form.append(fields);
  const draftOption=el('label','','checkout-draft'),remember=el('input');
  remember.type='checkbox';remember.checked=restoreAddressDraft(form);
  draftOption.append(remember,el('span','Keep this sample address in this tab'));
  const syncDraft=()=>remember.checked?rememberAddressDraft(form):clearAddressDraft();
  remember.addEventListener('change',syncDraft);
  fields.addEventListener('input',()=>{if(remember.checked)rememberAddressDraft(form)});
  if(!guest)form.append(draftOption);
  const retry=mk('Check payment status',()=>{},'subtle');
  retry.hidden=true;
  form.append(pay,msg,retry);details.append(form);
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(pay.disabled)return;
   if(!window.NIVI_COMMERCE.test){msg.textContent='Stock verification is temporarily unavailable. Try again shortly.';return;}
   const address=Object.fromEntries(new FormData(form));
   const fingerprint=JSON.stringify(items.map(({sku,quantity})=>[sku,quantity]).sort());
   const checkoutKey='nivi-checkout:'+fingerprint;
   if(cartRequest?.fingerprint!==fingerprint){
    let prior;try{prior=sessionStorage.getItem(checkoutKey)}catch{}
    cartRequest={fingerprint,id:prior||crypto.randomUUID()};
   }
   try{sessionStorage.setItem(checkoutKey,cartRequest.id)}catch{}
   const requestId=cartRequest.id;
   pay.disabled=true;msg.textContent='Preparing payment…';
   try{
    await loadScript('https://checkout.razorpay.com/v1/checkout.js');
    const order=await api('checkout/orders','POST',{items,address,requestId});
    const r=new window.Razorpay({key:order.keyId,order_id:order.orderId,amount:order.amount,currency:order.currency,name:'Nivi',description:'NiVi sarees',prefill:{email:customer.email},theme:{color:'#344e41'},modal:{ondismiss:()=>{restorePanel();pay.disabled=false;msg.textContent='Payment window closed. Continue to reopen this payment.'}},handler:result=>{restorePanel();retry.onclick=()=>verify(result);return verify(result);}});
    async function verify(result){
      retry.hidden=true;
      msg.textContent='Verifying payment…';
      try{
       const receipt=await api('checkout/verify','POST',result);
       try{sessionStorage.removeItem(checkoutKey)}catch{}
       clearAddressDraft();onPaid();cartRequest=null;
       body.replaceChildren(el('h2','Payment confirmed'),el('p','Reference: '+receipt.paymentId),el('p',receipt.booksSync==='not_applicable'?'Razorpay confirmed the test payment. No Zoho record or delivery was created.':receipt.booksSync==='confirmed'?(receipt.invoiceState==='draft'?'Zoho Books draft invoice '+receipt.invoiceNumber+' is ready for review.':'The Zoho Books test order, invoice and payment are recorded.'):'Razorpay captured the test payment, but Zoho needs a reconciliation check. Don’t pay again.','checkout-help'),mk('View my orders',showOrders));
      }catch{msg.textContent='Payment verification is temporarily unavailable. Check the status of this payment below.';pay.disabled=true;retry.hidden=false}
    }
    r.on('payment.failed',()=>{msg.textContent='The test payment did not complete.';pay.disabled=false});
    openGateway(r);
   }catch(e){msg.textContent=e.message;pay.disabled=false;pay.textContent='Retry payment setup'}
  });
 }
 window.NIVI_COMMERCE={test:false,checkout:checkoutUI};
 nav?.addEventListener('click',openAccount);
 window.niviCatalogueStatus=stale=>{
  const enabled=cfg.checkoutMode==='test'&&!stale;
  const changed=window.NIVI_COMMERCE.test!==enabled;
  window.NIVI_COMMERCE.test=enabled;
  status.textContent=stale?'Stock updates are temporarily delayed. Checkout will resume when stock is verified.':'';
  if(changed&&!document.querySelector('#bagPage form'))window.niviCatalogReady?.();
 };
 async function retryCatalogue(){
  for(const delay of [1500,3000,6000]){
   await new Promise(resolve=>setTimeout(resolve,delay));
   try{
    const fresh=await api('catalog');
    if(!fresh.stale&&Array.isArray(fresh.catalogue)){
     window.niviUseCatalogue(fresh.catalogue,fresh);
     window.niviCatalogueStatus(false);
     return;
    }
   }catch{}
  }
 }
 async function init(){
  const loading=$('niviCatalogLoading'),grid=$('grid');
  if(loading){loading.hidden=false;grid?.setAttribute('aria-busy','true')}
  try{
   cfg=await api('public-config');
   window.NIVI_CONFIGURED_CATALOG=cfg.catalogMode;
   if(cfg.catalogMode==='zoho-books'){
    try{const fresh=await api('catalog');if(!Array.isArray(fresh.catalogue))throw Error('Catalogue unavailable.');window.niviUseCatalogue(fresh.catalogue,fresh);failedUpdate=!!fresh.stale;}
    catch{failedUpdate=true;status.textContent='Zoho stock could not be checked. Test payments are disabled.';}
   }
   window.niviCatalogueStatus(failedUpdate);
   if(cfg.customerGoogleClientId||cfg.guestTestCheckout)try{customer=await api('customer/session');if(!customer.guest)setNav()}catch{}
   if(failedUpdate&&cfg.catalogMode==='zoho-books'){
    void retryCatalogue();
   }
  }catch{}
  finally{if(loading)loading.hidden=true;grid?.removeAttribute('aria-busy');window.niviCatalogReady?.()}
 }
 $('ordersEntry')?.addEventListener('click',()=>customer||!cfg.customerGoogleClientId?showOrders():openAccount());
 init();
})();
