import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {readFile,stat} from 'node:fs/promises';
import {createState} from './state-storage.mjs';
import {Readable} from 'node:stream';
import {join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {OAuth2Client} from 'google-auth-library';
import {createAdminHandler} from './admin-handler.mjs';
import {createZoho} from './zoho.mjs';
import {createBooksBridge} from './books-bridge.mjs';
import {createCheckout} from './checkout.mjs';
import {createTestIntents} from './test-intents.mjs';
import {createCatalogueCache} from './catalogue-cache.mjs';
import {createCatalogImages} from './catalog-images.mjs';
import {createProductGalleries} from './product-galleries.mjs';
import {capturedEvent} from './razorpay-webhook.mjs';
import {storeContent} from './store-content.mjs';
import {createCustomers,validateAddress} from './customer.mjs';
import {createCustomerProfiles,createShipmentTracking,trackingResponse} from './customer-records.mjs';
import {createOwnerInvoiceAlert} from './owner-invoice-alert.mjs';
import {createAdminInvoiceEmail} from './admin-invoice-email.mjs';
const env=process.env;
const port=Number(env.PORT||8787),host=env.HOST||'127.0.0.1',origin=env.SITE_ORIGIN||env.RENDER_EXTERNAL_URL||'http://localhost:'+port;
const web=new URL(origin);
if(web.origin!==origin||!(web.protocol==='https:'||(web.protocol==='http:'&&web.hostname==='localhost'&&host==='127.0.0.1')))throw Error('Use an exact HTTPS SITE_ORIGIN, or bind localhost to 127.0.0.1 for local testing.');
const googleClientId=env.GOOGLE_WEB_CLIENT_ID||'';
const google=new OAuth2Client(googleClientId);
const verifyGoogle=async(idToken,audience)=>(await google.verifyIdToken({idToken,audience})).getPayload();
const customers=createCustomers({verifyGoogle,clientId:googleClientId,origin,guestSecret:env.SESSION_SECRET});
const root=fileURLToPath(new URL('../dist/',import.meta.url));
const statePath=resolve(env.NIVI_STATE_DIR||fileURLToPath(new URL('./.local-data/',import.meta.url)));
const state=createState(statePath,env);
const staticCatalog=await readFile(join(root,'catalog.js'),'utf8');
const auditedCatalogue=JSON.parse(staticCatalog.slice(staticCatalog.indexOf('['),staticCatalog.indexOf(';\n')));
const photoBySku=new Map(auditedCatalogue.map(p=>[p.sku.toUpperCase(),p]));
const isId=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{4,100}$/.test(v);
const ledger={
 async read(id){
  if(!isId(id))throw Error('Invalid checkout record');
  try{return JSON.parse(await state.read(join(statePath,id+'.json'),'utf8'))}
  catch(e){if(e.code==='ENOENT')return null;throw e}
 },
 async claim(id,row){
  if(!isId(id))throw Error('Invalid checkout record');
  const path=join(statePath,id+'.json');
  try{await state.write(path,JSON.stringify(row),{exclusive:true})}
  catch(e){if(e.code==='EEXIST'){let prior;try{prior=JSON.parse(await state.read(path,'utf8'))}catch{prior={status:'pending'}}return {created:false,result:prior}}throw e}
  return {created:true};
 },
 async save(id,row){
  if(!isId(id))throw Error('Invalid checkout record');
  await state.write(join(statePath,id+'.json'),JSON.stringify(row));
 }
};
const hasBooks=['ZOHO_ORG_ID','ZOHO_CLIENT_ID','ZOHO_CLIENT_SECRET','ZOHO_REFRESH_TOKEN'].every(k=>env[k]);
const zoho=hasBooks?createZoho(env):null;
const isCompanyOrg=zoho?.organizationId==='60097612128';
const isTestOrg=!!zoho&&!isCompanyOrg&&!!env.ZOHO_TEST_ORG_ID&&zoho.organizationId===env.ZOHO_TEST_ORG_ID;
const ownerInvoiceAlert=isTestOrg?createOwnerInvoiceAlert({url:env.NIVI_OWNER_INVOICE_WEBHOOK_URL,token:env.NIVI_OWNER_INVOICE_WEBHOOK_TOKEN,organizationId:zoho.organizationId,ledger}):null;
const adminInvoiceEmail=isCompanyOrg?createAdminInvoiceEmail({
 apiKey:env.NIVI_RESEND_API_KEY,from:env.NIVI_INVOICE_EMAIL_FROM,
 to:env.NIVI_INVOICE_ADMIN_EMAIL||env.ADMIN_EMAILS?.trim(),zoho,ledger
}):null;
async function notifyOwner(receipt){
 try{await ownerInvoiceAlert?.(receipt)}catch{console.warn('Owner invoice webhook delivery needs review.')}
 try{await adminInvoiceEmail?.(receipt)}catch{console.warn('Admin invoice email delivery needs review.')}
}
const companyDraftCheckout=isCompanyOrg&&env.NIVI_A4_TEST_CHECKOUT==='true';
const keepDraftInvoice=companyDraftCheckout||env.NIVI_ZOHO_DRAFT_INVOICES==='true';
const checkoutCustomerId=companyDraftCheckout?env.ZOHO_A4_QA_CUSTOMER_ID:env.ZOHO_TEST_CUSTOMER_ID;
const txnSpec={order:['ZOHO_ORDER_KEY_FIELD_ID','cf_nivi_order_key'],invoice:['ZOHO_INVOICE_KEY_FIELD_ID','cf_nivi_invoice_key'],payment:['ZOHO_PAYMENT_KEY_FIELD_ID','cf_razorpay_payment_key']};
const requiredTxnFields=Object.entries(txnSpec).filter(([scope])=>!keepDraftInvoice||scope!=='payment');
const transactionFields=requiredTxnFields.every(([, [setting]])=>/^\d{5,24}$/.test(env[setting]||''))
 ?Object.fromEntries(requiredTxnFields.map(([scope,[setting,key]])=>[scope,{id:env[setting],key}]))
 :null;
const perBuyerRequested=env.NIVI_ZOHO_TEST_PER_BUYER==='true';
const testBuyerFieldId=isTestOrg&&perBuyerRequested&&/^\d{5,24}$/.test(env.ZOHO_TEST_BUYER_FIELD_ID||'')?env.ZOHO_TEST_BUYER_FIELD_ID:null;
const checkoutZoho=companyDraftCheckout&&env.ZOHO_A4_QA_REFRESH_TOKEN
 ?createZoho({...env,ZOHO_REFRESH_TOKEN:env.ZOHO_A4_QA_REFRESH_TOKEN}):zoho;
const booksOptions={testOrganizationId:env.ZOHO_TEST_ORG_ID,testCustomerId:checkoutCustomerId,testBuyerFieldId,razorpayClearingAccountId:env.ZOHO_RAZORPAY_CLEARING_ACCOUNT_ID,checkoutLedger:ledger,stockLocationId:env.ZOHO_STOCK_LOCATION_ID,deliveryFieldId:env.ZOHO_DELIVERY_FIELD_ID,deliveryFieldKey:env.ZOHO_DELIVERY_FIELD_API_NAME,transactionFields,keepDraftInvoice,companyDraftCheckout};
const books=zoho?createBooksBridge(zoho,booksOptions):null;
const checkoutBooks=checkoutZoho!==zoho?createBooksBridge(checkoutZoho,booksOptions):books;
const catalogueCache=books?createCatalogueCache(join(statePath,'catalogue-'+zoho.organizationId+'.json'),async()=>{
  const result=await books.listCatalogue();
  rememberActive(result.catalogue);
  return result.catalogue;
 },{state}):null;
const images=books?createCatalogImages(zoho,()=>books.listCatalogue()):null;
const gallery=books?createProductGalleries(join(statePath,'product-galleries',zoho.organizationId),state):null;
const galleryWrites=env.NIVI_DISABLE_GALLERY_WRITES!=='true';
let activeIds=new Set(),activeUntil=0,activeFetch=null;
function rememberActive(catalogue){activeIds=new Set(catalogue.map(p=>p.id));activeUntil=Date.now()+30000}
async function activeProduct(id,force=false){
 if(!books)return false;
 if(force||Date.now()>=activeUntil){
  if(!activeFetch)activeFetch=books.listCatalogue().then(r=>rememberActive(r.catalogue)).finally(()=>{activeFetch=null});
  await activeFetch;
 }
 return activeIds.has(id);
}
const editorial=books?storeContent(join(statePath,'store-editorial',zoho.organizationId),state):null;
const shipmentTracking=zoho?createShipmentTracking(statePath,zoho.organizationId,state):null;
const profiles=createCustomerProfiles(statePath,(zoho?.organizationId||'preview')+':'+googleClientId,state);
const localDelivery=isTestOrg||isCompanyOrg;
const allowProductWrites=isTestOrg||(isCompanyOrg&&env.NIVI_A4_PRODUCT_WRITES==='true');
const admin=googleClientId&&zoho&&env.ADMIN_EMAILS&&env.SESSION_SECRET?createAdminHandler({
 siteOrigin:origin,googleClientId,adminEmails:env.ADMIN_EMAILS.split(','),
 adminSubjects:JSON.parse(env.ADMIN_SUBJECTS_JSON||'{}'),sessionSecret:env.SESSION_SECRET,
 verifyGoogle,zoho,allowBooksWrites:isTestOrg,allowProductWrites,shipmentTracking,localDelivery,gallery,galleryWrites,activeProduct,onProductSaved:()=>catalogueCache.invalidate(),editorial,testPayments:listStaffTestPayments,
 readiness:async()=>{
  let catalogue='unavailable';try{catalogue=(await catalogueCache.read()).stale?'stale':'ready'}catch{}
  return {tenant:zoho.organizationId==='60097612128'?'a4':isTestOrg?'isolated-test':'other',catalogue,checkout:checkout?'test':'off',booksSync:!!checkout&&syncedPay,webhook:webhookReady,
   ownerInvoiceAlerts:ownerInvoiceAlert?'configured':'not-configured',gallery:gallery?'local':'off'};
 }
}):null;
const freshCatalogue=async()=>{
 if(!books)return null;
 const data=await books.listCatalogue();
 rememberActive(data.catalogue);
 return catalogueProducts(data.catalogue);
};
async function catalogueProducts(rows){
 images.record(rows);
 const products=rows.map(({imageVersion,...row})=>{
  const card=isCompanyOrg?null:photoBySku.get(String(row.sku).toUpperCase());
  return {...row,pricePaise:row.price,zohoItemId:row.id,image:imageVersion?'/api/nivi/catalog/images/'+row.id+'?v='+imageVersion:card?.image||'nivi-mark.svg',photoFallback:card?.image||null,slug:card?.slug||null};
 });
 return intents?intents.availability(products):products;
};
const sandboxOnly=env.NIVI_RAZORPAY_ONLY_TEST==='true'&&web.protocol==='http:'&&web.hostname==='localhost'&&host==='127.0.0.1'&&!!books;
const isolatedCheckout=isTestOrg&&env.NIVI_TEST_CHECKOUT==='true'&&
 (perBuyerRequested?!!testBuyerFieldId:!!checkoutCustomerId)&&
 (keepDraftInvoice||!!env.ZOHO_RAZORPAY_CLEARING_ACCOUNT_ID)&&!!transactionFields;
const companyCheckout=companyDraftCheckout&&!!admin&&/^\d{5,24}$/.test(checkoutCustomerId||'');
const syncedPay=!sandboxOnly&&!!googleClientId&&(isolatedCheckout||companyCheckout);
const keyReady=/^rzp_test_[a-z0-9]+$/i.test(env.RAZORPAY_TEST_KEY_ID||'')&&!!env.RAZORPAY_TEST_KEY_SECRET;
const intents=(syncedPay||sandboxOnly)&&keyReady?createTestIntents(join(statePath,'intents',createHash('sha256').update((sandboxOnly?[zoho.organizationId,env.RAZORPAY_TEST_KEY_ID,'razorpay-only']: [zoho.organizationId,env.RAZORPAY_TEST_KEY_ID,testBuyerFieldId?'per-buyer:'+testBuyerFieldId:checkoutCustomerId]).join(':')).digest('hex')),state):null;
const checkout=intents?createCheckout({keyId:env.RAZORPAY_TEST_KEY_ID,keySecret:env.RAZORPAY_TEST_KEY_SECRET,catalog:freshCatalogue,intents}):null;
const webhookSecret=env.RAZORPAY_TEST_WEBHOOK_SECRET||'';
const webhookReady=!!checkout&&webhookSecret.length>=16&&webhookSecret!==env.RAZORPAY_TEST_KEY_SECRET
 &&(web.protocol==='https:'||(web.hostname==='localhost'&&env.NIVI_TEST_WEBHOOK_LOCAL==='true'));
const receipts=new Map(),rate=new Map();
const ownerFolder=sub=>join(statePath,'receipts',createHash('sha256').update('buyer:'+sub).digest('hex'));
async function storeReceipt(sub,row){
 const dir=ownerFolder(sub);
 if(!isId(row.paymentId))throw Error('Invalid payment reference');
 try{await state.write(join(dir,row.paymentId+'.json'),JSON.stringify(row),{exclusive:true})}
 catch(e){if(e.code!=='EEXIST')throw e}
}
async function getReceipts(sub){
 const dir=ownerFolder(sub);let entries;try{entries=await state.list(dir)}catch(e){if(e.code==='ENOENT')return [];throw e}
 const rows=await Promise.all(entries.filter(x=>/^pay_[A-Za-z0-9]+\.json$/.test(x)).map(async x=>JSON.parse(await state.read(join(dir,x),'utf8'))));
 return rows.sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,100);
}
async function listStaffTestPayments(){
 if(!intents)return {enabled:false,items:[]};
 const scoped=(await intents.list()).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
 const items=[], readByOwner=new Map();
 for(const intent of scoped.slice(0,100)){
  if(!/^order_[a-z0-9]+$/i.test(intent.orderId||'')||typeof intent.owner!=='string')continue;
  // Customer receipts are not a staff response. Select only the fields needed for matching transactions.
  if(!readByOwner.has(intent.owner))readByOwner.set(intent.owner,await getReceipts(intent.owner));
  const receipt=readByOwner.get(intent.owner).find(row=>row.orderId===intent.orderId&&row.amount===intent.amount&&row.currency==='INR');
  if(!receipt)continue;
  const status=receipt.booksSync;
  if(!['review_required','not_applicable','confirmed'].includes(status)||!/^pay_[a-z0-9]+$/i.test(receipt.paymentId||''))continue;
  const journal=syncedPay?await ledger.read(receipt.paymentId):null;
  const invoiceId=/^\d{5,24}$/.test(receipt.invoiceId??'')?receipt.invoiceId:null;
  const alert=isTestOrg&&invoiceId&&status==='confirmed'?await ledger.read('owner-invoice-'+zoho.organizationId+'-'+invoiceId):null;
  items.push({orderId:intent.orderId,paymentId:receipt.paymentId,amount:receipt.amount,date:receipt.date,status,
   automationStage:journal?.orderId===intent.orderId?journal.stage:null,
   ownerAlert:alert?.status??(ownerInvoiceAlert?'not_sent':'not_configured'),
   salesOrderId:/^\d{5,24}$/.test(receipt.salesOrderId??'')?receipt.salesOrderId:null,
   invoiceId,...(receipt.invoiceNumber?{invoiceNumber:receipt.invoiceNumber}:{}),...(receipt.invoiceState?{invoiceState:receipt.invoiceState}:{})});
 }
 return {enabled:true,items,limited:scoped.length>100};
}
const hasShipmentLink=row=>!!shipmentTracking&&row.booksSync==='confirmed'&&row.booksOrgId===zoho.organizationId&&/^\d{5,24}$/.test(row.booksCustomerId??'')&&/^\d{5,24}$/.test(row.salesOrderId??'');
const customerTrackingURL=order=>'/api/nivi/customer/orders/'+order.orderId+'/tracking/photo';
function throttle(key,limit){const now=Date.now();if(rate.size>5000)for(const [k,v] of rate)if(v.until<=now)rate.delete(k);
 const item=rate.get(key);if(!item||item.until<=now){rate.set(key,{n:1,until:now+60000});return}
 if(++item.n>limit)throw Object.assign(Error('Too many requests. Please wait a minute.'),{status:429});
}
function error(status,message){return Object.assign(Error(message),{status})}
function json(body,status=200,headers={}){return Response.json(body,{status,headers:{'Cache-Control':'no-store',...headers}})}
async function readBody(req){
 if(!req.headers.get('content-type')?.startsWith('application/json'))throw error(415,'JSON required.');
 const reader=req.body?.getReader();if(!reader)throw error(400,'Request body required.');
 const chunks=[];let size=0;
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>16000){await reader.cancel();throw error(413,'Request body is too large.')}chunks.push(Buffer.from(value));}}
 finally{reader.releaseLock()}
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw error(400,'Invalid JSON.')}
}
async function finishPayment(receipt,owner){
   if(receipts.has(receipt.paymentId))return receipts.get(receipt.paymentId);
   const work=(async()=>{
    let prior;try{prior=JSON.parse(await state.read(join(ownerFolder(owner),receipt.paymentId+'.json'),'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
    if(prior){
     if(prior.orderId!==receipt.orderId||prior.paymentId!==receipt.paymentId||prior.amount!==receipt.amount||prior.currency!==receipt.currency)throw error(409,'Payment does not match the saved receipt.');
     if(prior.booksSync==='confirmed'||prior.booksSync==='not_applicable')await checkout.settle(receipt.receipt);
     await notifyOwner(prior);
     const {booksCustomerId,booksOrgId,...publicReceipt}=prior;return publicReceipt;
    }
    let booksSync=sandboxOnly?'not_applicable':'confirmed',zohoResult;
    if(syncedPay)try{
     const lines=(receipt.items??[{sku:receipt.sku,quantity:receipt.quantity}]).map(item=>{
      const match={id:item.zohoItemId};
      const rateMinor=item.pricePaise??item.unitPricePaise??item.rateMinor??(receipt.items?.length===1||!receipt.items?receipt.amount/Number(item.quantity):NaN);
      if(!match?.id||!Number.isInteger(rateMinor))throw Error('Unresolved item from verified checkout');
      return {itemId:match.id,quantity:item.quantity,rateMinor};
     });
     zohoResult=await checkoutBooks.syncVerifiedPayment({mode:'test',razorpayPaymentId:receipt.paymentId,razorpayOrderId:receipt.orderId,customerId:checkoutCustomerId,buyerRef:owner,lines,amountMinor:receipt.amount,currency:receipt.currency,paidAt:receipt.paidAt??new Date().toISOString()});
     if(zohoResult?.status&&zohoResult.status!=='completed'&&zohoResult.status!=='confirmed')booksSync='review_required';
    }catch{booksSync='review_required'}
    finally{if(syncedPay)catalogueCache.invalidate()}
    const items=(receipt.items??[]).map(({sku,name,quantity,pricePaise})=>({sku,name:name??sku,quantity,pricePaise}));
    const invoiceReference=zohoResult?.invoiceNumber?{invoiceNumber:zohoResult.invoiceNumber,invoiceState:zohoResult.invoiceState}:{};
    const out={...invoiceReference,items,orderId:receipt.orderId,paymentId:receipt.paymentId,amount:receipt.amount,currency:receipt.currency,status:receipt.status,booksSync,date:new Date().toISOString().slice(0,10),invoiceId:zohoResult?.invoiceId??null,salesOrderId:zohoResult?.salesOrderId??null};
    const verifiedBooksCustomer=syncedPay&&booksSync==='confirmed'&&zohoResult?.salesOrderId?(zohoResult.booksCustomerId??checkoutCustomerId):null;
    await storeReceipt(owner,{...out,...(verifiedBooksCustomer?{booksCustomerId:verifiedBooksCustomer,booksOrgId:zoho.organizationId}:{})});
    if(booksSync==='confirmed'||booksSync==='not_applicable')await checkout.settle(receipt.receipt);
    await notifyOwner(out);
    return out;
   })();
   receipts.set(receipt.paymentId,work);
   try{return await work}catch(e){receipts.delete(receipt.paymentId);throw e}
}
async function route(req,ip){
 const u=new URL(req.url),p=u.pathname,m=req.method;
 if(m==='GET'&&p==='/api/nivi/healthz')return json({ok:true});
 if(m==='GET'&&p==='/api/nivi/public-config')return json({customerGoogleClientId:isCompanyOrg?'':googleClientId,checkoutMode:checkout?'test':'off',checkoutBooksSync:!!checkout&&syncedPay,...(checkout&&(sandboxOnly||companyCheckout)?{guestTestCheckout:true}:{}),catalogMode:books?'zoho-books':'snapshot'});
 if(m==='GET'&&p==='/api/nivi/store-content'){
  const row=editorial?await editorial.read():null;
  return json(row?.enabled?row:{enabled:false});
 }
 if(m==='GET'&&p==='/api/nivi/catalog'){
  if(!books)return json({mode:'snapshot',catalogue:auditedCatalogue});
  const {rows,stale}=await catalogueCache.read();
  const products=await catalogueProducts(rows);
  const catalogue=await Promise.all(products.map(async row=>({...row,gallery:gallery?await gallery.list(row.id).catch(()=>[]):[]})));
  return json({mode:'zoho-books',catalogue,...(stale?{stale:true}:{})});
 }
 const galleryAsset=/^\/api\/nivi\/gallery\/(\d{5,24})\/([a-f0-9]{64})$/.exec(p);
 if((m==='GET'||m==='HEAD')&&galleryAsset){
  const file=gallery&&await activeProduct(galleryAsset[1])?await gallery.load(galleryAsset[1],galleryAsset[2]):null;
  if(!file)return json({error:'Product photo not found.'},404);
  return new Response(m==='HEAD'?null:file.bytes,{headers:{'Content-Type':file.type,'Content-Length':String(file.bytes.length),'Cache-Control':'public, max-age=60','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'}});
 }
 if(m==='POST'&&p==='/api/nivi/webhooks/razorpay/test'){
  if(!webhookReady)return json({error:'Razorpay Test Mode webhook is not configured.'},503);
  throttle(ip+':razorpay-webhook',120);
  const event=await capturedEvent(req,webhookSecret);
  if(!event)return json({received:true,handled:false});
  const proof=await checkout.confirmCapturedEvent(event.orderId,event.paymentId);
  if(!proof)return json({received:true,handled:false});
  await finishPayment(proof.receipt,proof.owner);
  return json({received:true,handled:true});
 }
 const photo=/^\/api\/nivi\/catalog\/images\/(\d{5,24})$/.exec(p);
 if(m==='GET'&&photo){
  if(!images)return json({error:'Product photo not found.'},404);
  const file=await images.load(photo[1],u.searchParams.get('v'));
  if(!file)return json({error:'Product photo not found.'},404);
  return new Response(file.bytes,{headers:{'Content-Type':file.type,'Cache-Control':'private, max-age=60','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'}});
 }
 if(m==='POST'&&p==='/api/nivi/customer/google'){
  if(isCompanyOrg)throw error(404,'Customer Google sign-in is unavailable.');
  throttle(ip+':customer-auth',12);
  const r=await customers.signin(req,await readBody(req));
  const staff=admin?.startFromVerifiedGoogle(req,r.verifiedClaims);
  const headers=new Headers({'Set-Cookie':r.cookie});if(staff)headers.append('Set-Cookie',staff);
  headers.set('Cache-Control','no-store');
  return Response.json({...r.body,admin:!!staff},{headers});
 }
 if(m==='POST'&&p==='/api/nivi/customer/logout')return json({ok:true},200,{'Set-Cookie':customers.signout(req)});
 if(m==='POST'&&p==='/api/nivi/checkout/guest'){
  if(!checkout||(!sandboxOnly&&!companyCheckout))throw error(404,'Guest test checkout is unavailable.');
  throttle(ip+':guest-test-checkout',12);
  const guest=customers.startTestGuest(req,{persistent:companyCheckout});
  return json(guest.body,200,{'Set-Cookie':guest.cookie});
 }
 const s=customers.current(req);
 if(m==='GET'&&p==='/api/nivi/customer/session')return s?json(customers.publicData(s)):json({error:'Sign in first.'},401);
 if(p==='/api/nivi/customer/profile'&&(m==='GET'||m==='PUT')){
  if(!s||s.guest)return json({error:'Sign in first.'},401);
  if(m==='GET')return json({profile:await profiles.get(s.sub)});
  if(!customers.canWrite(req,s))throw error(403,'Sign in again to update your delivery details.');
  throttle(s.sub+':customer-profile',15);
  const body=await readBody(req);
  if(!body||typeof body!=='object'||Array.isArray(body))throw error(400,'Enter profile details.');
  return json({profile:await profiles.save(s.sub,Object.hasOwn(body,'profile')?body.profile:body)});
 }
 const customerTrackingPhoto=/^\/api\/nivi\/customer\/orders\/(order_[A-Za-z0-9]{5,40})\/tracking\/photo$/.exec(p);
 if(m==='GET'&&customerTrackingPhoto){
  if(!s)return json({error:'Sign in first.'},401);
  throttle(s.sub+':tracking-photo',30);
  const matches=(await getReceipts(s.sub)).filter(row=>row.orderId===customerTrackingPhoto[1]&&hasShipmentLink(row));
  if(matches.length!==1)return json({error:'Tracking photo not found.'},404);
  const order=matches[0];
  const linked=await zoho.getOrderContext(order.salesOrderId);
  if(linked.customerId!==order.booksCustomerId||linked.reference!==order.orderId)return json({error:'Tracking photo not found.'},404);
  const file=await shipmentTracking.load(order.salesOrderId);
  return file?trackingResponse(file):json({error:'Tracking photo not found.'},404);
 }
 if(m==='GET'&&p==='/api/nivi/customer/orders'){
  if(!s)return json({error:'Sign in first.'},401);
  const receipts=await getReceipts(s.sub);
  const items=isCompanyOrg?receipts.filter(item=>item.booksOrgId===zoho.organizationId):receipts;
  if(books){
   const groups=new Map();
   for(const item of items){
    const id=item.booksOrgId===zoho.organizationId?item.booksCustomerId:!item.booksOrgId&&!testBuyerFieldId?env.ZOHO_TEST_CUSTOMER_ID:null;
    if(!id||!item.salesOrderId||(!isTestOrg&&!hasShipmentLink(item)))continue;
    if(!groups.has(id))groups.set(id,[]);groups.get(id).push(item);
   }
   for(const [id,group] of groups){
    try{
     const byId=new Map((await books.listCustomerOrders(id)).map(o=>[o.id,o]));
     for(const order of group){const found=byId.get(order.salesOrderId);if(found){
      order.deliveryStatus=found.deliveryStatus;order.booksOrderNumber=found.number;
      if(hasShipmentLink(order)&&found.reference===order.orderId){
       order.deliveryStatus=await shipmentTracking.getDelivery(order.salesOrderId)??order.deliveryStatus;
       const track=await shipmentTracking.get(order.salesOrderId,customerTrackingURL(order));
       if(track)order.tracking={...track,imageUrl:track.image};
      }
     }}
    }catch{/* Existing receipts remain available during a Books outage. */}
   }
  }
  const pending=checkout?await checkout.pending({buyerRef:s.sub}):[];
  return json({items:items.map(({booksCustomerId,booksOrgId,...row})=>row),pending:pending.filter(row=>!items.some(order=>order.orderId===row.orderId))});
 }
 if(m==='POST'&&p.startsWith('/api/nivi/checkout/')){
  if(!checkout)throw error(503,'Razorpay Test Mode is not configured.');
  if(!customers.canWrite(req,s)||(s.guest&&!sandboxOnly&&!companyCheckout))throw error(403,'Sign in again to continue.');
  if(companyCheckout&&!s.guest)throw error(403,'Start guest checkout from your bag.');
  if(s.guest)throttle(ip+':guest-checkout',18);
  throttle(s.sub+':checkout',18);
  if(p.endsWith('/orders')&&receipts.size>=2000)throw error(503,'Test checkout capacity reached.');
  const body=await readBody(req);
  if(p==='/api/nivi/checkout/orders'){
   if(!s.guest)validateAddress(body.address); // do not persist real customer address in this test-only checkout
   return json(await checkout.open(body,{buyerRef:s.sub}));
  }
  if(p==='/api/nivi/checkout/verify'||p==='/api/nivi/checkout/recover'){
   const receipt=p.endsWith('/recover')?await checkout.recover(body.orderId,{buyerRef:s.sub}):await checkout.verify(body,{buyerRef:s.sub});
   return json(await finishPayment(receipt,s.sub));
  }
 }
 if(admin){
  if(p==='/api/nivi/auth/google')throttle(ip+':staff-auth',12);
  return admin(req);
 }
 return json({error:'Staff integration is not configured on this local installation.'},503);
}
const media={html:'text/html; charset=utf-8',mjs:'text/javascript; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',svg:'image/svg+xml',json:'application/json',bin:'application/octet-stream',txt:'text/plain; charset=utf-8'};
async function serve(pathname,method,out){
 if(method!=='GET'&&method!=='HEAD'){out.writeHead(405);out.end();return}
 const name=pathname==='/'?'index.html':decodeURIComponent(pathname).slice(1);
 if(!name||name.split('/').some(p=>!p||p.startsWith('.')||p.includes('\\')||p.includes('\0'))){out.writeHead(404);out.end();return}
 if(isCompanyOrg&&name==='catalog.js'){
  out.writeHead(200,{'content-type':media.js,'cache-control':'no-store','x-content-type-options':'nosniff'});
  out.end(method==='HEAD'?undefined:'const CATALOG = [];');
  return;
 }
 const file=resolve(root,name);if(!file.startsWith(resolve(root)+sep)){out.writeHead(404);out.end();return}
 let info;try{info=await stat(file)}catch{}
 if(!info?.isFile()){out.writeHead(404);out.end('Not found');return}
 const type=media[file.split('.').at(-1)]||'application/octet-stream';
 out.writeHead(200,{'content-type':type,'content-length':info.size,'x-content-type-options':'nosniff','referrer-policy':'strict-origin-when-cross-origin','cache-control':'no-cache'});
 if(method==='HEAD'){out.end();return}
 createReadStream(file).on('error',()=>out.destroy()).pipe(out);
}
const server=createServer({requestTimeout:30000,headersTimeout:15000,maxHeaderSize:16000},async(incoming,outgoing)=>{
 try{
  if(!incoming.url?.startsWith('/')||incoming.url.startsWith('//'))throw error(400,'Invalid request.');
  const url=new URL(origin+incoming.url);
  if(!url.pathname.startsWith('/api/nivi/')){await serve(url.pathname,incoming.method,outgoing);return}
  const request=new Request(url,{method:incoming.method,headers:incoming.headers,...(['GET','HEAD'].includes(incoming.method)?{}:{body:Readable.toWeb(incoming),duplex:'half'})});
  const result=await route(request,incoming.socket.remoteAddress||'local');
  const headers=Object.fromEntries(result.headers.entries());
  if(result.headers.has('set-cookie'))headers['set-cookie']=result.headers.getSetCookie();
  outgoing.writeHead(result.status,headers);outgoing.end(Buffer.from(await result.arrayBuffer()));
 }catch(e){
  if(outgoing.headersSent){outgoing.destroy();return}
  const status=Number.isInteger(e.status)&&e.status>=400&&e.status<=599?e.status:502;
  outgoing.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});outgoing.end(JSON.stringify({error:e.status?e.message:'The Nivi service could not complete the request.'}));
 }
});
server.listen(port,host,()=>console.log('Nivi is ready: '+origin+'  |  Staff: '+origin+'/admin.html'));
