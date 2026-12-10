import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {HttpError,readProduct} from './zoho.mjs';
import {TRACKING_BODY_BYTES,trackingResponse} from './customer-records.mjs';

const cookieName='__Host-nivi_admin', maxAge=60*60*4, fieldLimit=16*1024, fileLimit=6*1024*1024;
const safeEqual=(x,y)=>{
 if(typeof x!=='string'||typeof y!=='string'||x.length!==y.length)return false;
 const a=Buffer.from(x),b=Buffer.from(y);
 return a.length===b.length&&timingSafeEqual(a,b);
};
const privateHeaders={
 'cache-control':'no-store',
 'x-content-type-options':'nosniff',
 'cross-origin-resource-policy':'same-origin',
 'x-frame-options':'DENY',
 'referrer-policy':'no-referrer'
};
const json=(body,status=200,headers={})=>Response.json(body,{status,headers:{...privateHeaders,...headers}});
const cookie=(v,ttl=maxAge)=>cookieName+'='+v+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+ttl;

async function bodyWithin(req,limit){
 const len=req.headers.get('content-length');
 if(len!==null&&(!/^\d+$/.test(len)||Number(len)>limit))throw new HttpError(413,'Request is too large');
 if(!req.body)return new Uint8Array();
 const chunks=[];let size=0;
 const reader=req.body.getReader();
 while(true){
  const {done,value}=await reader.read();
  if(done)break;
  size+=value.byteLength;
  if(size>limit){await reader.cancel().catch(()=>{});throw new HttpError(413,'Request is too large')}
  chunks.push(Buffer.from(value));
 }
 return Buffer.concat(chunks,size);
}
async function readJson(req,limit=fieldLimit){
 if((req.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()!=='application/json')
  throw new HttpError(415,'Expected JSON');
 const bytes=await bodyWithin(req,limit);
 try{
  const data=JSON.parse(Buffer.from(bytes).toString('utf8'));
  if(data===null||typeof data!=='object'||Array.isArray(data))throw Error();
  return data;
 }catch{throw new HttpError(400,'Invalid JSON')}
}
async function readForm(req){
 const type=req.headers.get('content-type')||'';
 if(!type.toLowerCase().startsWith('multipart/form-data;'))throw new HttpError(415,'Expected multipart form data');
 const bytes=await bodyWithin(req,fileLimit);
 try{return await new Response(bytes,{headers:{'Content-Type':type}}).formData()}
 catch{throw new HttpError(400,'Could not parse product form')}
}
function safePage(url) {
 const s=url.searchParams.get('page')??'1';
 if(!/^\d{1,4}$/.test(s)||Number(s)<1)throw new HttpError(422,'Invalid page');
 return Number(s);
}

export function createAdminHandler({siteOrigin,googleClientId,adminEmails,adminSubjects={},sessionSecret,verifyGoogle,zoho,allowBooksWrites=true,allowProductWrites=allowBooksWrites,gallery,galleryWrites=false,activeProduct,readiness,editorial,testPayments,shipmentTracking,onProductSaved,localDelivery=false,now=()=>Date.now()}){
 const origin=new URL(siteOrigin);
 if((origin.protocol!=='https:'&&!(origin.protocol==='http:'&&origin.hostname==='localhost'))||origin.origin!==siteOrigin)throw Error('SITE_ORIGIN must be an exact HTTPS origin without trailing slash');
 if(!googleClientId||typeof verifyGoogle!=='function'||!zoho)throw Error('Missing Google or Zoho configuration');
 const allow=new Set(adminEmails.map(x=>x.trim().toLowerCase()).filter(Boolean));
 if(!allow.size||[...allow].some(x=>!/^\S+@\S+\.\S+$/.test(x)))throw Error('A valid ADMIN_EMAILS allowlist is required');
 if(!sessionSecret||Buffer.byteLength(sessionSecret)<32)throw Error('SESSION_SECRET must have at least 32 bytes of random entropy');
 const sign=x=>createHmac('sha256',sessionSecret).update('v1:'+x).digest('base64url');
 const sessions=new Map(); // session revocation within one process
 function current(req){
  const raw=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);
  if(!raw||raw.length>512)return null;
  const [id,signature,extra]=raw.split('.');
  if(!id||!signature||extra!==undefined||!safeEqual(sign(id),signature))return null;
  const s=sessions.get(id);
  if(!s)return null;
  if(s.exp<=now()||!allow.has(s.email)){sessions.delete(id);return null}
  return s;
 }
 function start(user){
  for(const [id,s] of sessions)if(s.exp<=now())sessions.delete(id);
  if(sessions.size>=1000)throw new HttpError(503,'Admin session capacity reached');
  const id=randomBytes(32).toString('base64url');
  const s={id,email:user.email,sub:user.sub,csrf:randomBytes(32).toString('base64url'),exp:now()+maxAge*1000};
  sessions.set(id,s);
  return {s,set:cookie(id+'.'+sign(id))};
 }
 const tracking=!!shipmentTracking;
 const trackingURL=id=>'/api/nivi/admin/orders/'+id+'/tracking/photo';
 const view=({email,csrf})=>({email,csrf,booksReadOnly:!allowBooksWrites,booksProductWrites:!!allowProductWrites,tracking,...(localDelivery?{localDelivery:true}:{})});
 function eligibleGoogle(g){
  const email=typeof g?.email==='string'?g.email.toLowerCase():'';
  if(!g||g.email_verified!==true||typeof g.sub!=='string'||!g.sub||!allow.has(email))return null;
  const subject=Object.hasOwn(adminSubjects,email)?adminSubjects[email]:null;
  const trustedEmail=email.endsWith('@gmail.com')||typeof g.hd==='string'&&Boolean(g.hd);
  if((subject&&g.sub!==subject)||(!subject&&!trustedEmail))return null;
  return {email,sub:g.sub};
 }
 function login(req,user){
  const old=current(req);if(old)sessions.delete(old.id);
  return start(user);
 }
 async function handler(req){
  try{
   const url=new URL(req.url),p=url.pathname,method=req.method;
   const isMutation=!['GET','HEAD','OPTIONS'].includes(method);
   if(isMutation&&req.headers.get('origin')!==origin.origin)throw new HttpError(403,'Request origin is not authorized');
   if(method==='GET'&&p==='/api/nivi/config')return json({googleClientId,booksReadOnly:!allowBooksWrites,booksProductWrites:!!allowProductWrites,tracking,...(localDelivery?{localDelivery:true}:{})});
   if(method==='POST'&&p==='/api/nivi/auth/google'){
    const {credential}=await readJson(req);
    if(typeof credential!=='string'||credential.length>10000||credential.split('.').length!==3)throw new HttpError(400,'Google credential is required');
    let g;try{g=await verifyGoogle(credential,googleClientId)}catch{throw new HttpError(401,'Google sign-in could not be verified')}
    const user=eligibleGoogle(g);
    if(!user)return json({error:'This Google account is not approved for the admin workspace',code:'staff_account_not_approved'},403);
    const {s,set}=login(req,user);return json(view(s),200,{'set-cookie':set});
   }
   const s=current(req);
   if(!s)throw new HttpError(401,'Sign in as a Nivi admin');
   if(isMutation&&!safeEqual(s.csrf,req.headers.get('x-csrf-token')))throw new HttpError(403,'Request verification failed; reload and try again');
    if(method==='GET'&&p==='/api/nivi/session')return json(view(s));
    if(method==='GET'&&p==='/api/nivi/readiness'&&readiness)return json(await readiness());
    if(method==='GET'&&p==='/api/nivi/test-payments'&&testPayments)return json(await testPayments());
    if(p==='/api/nivi/store-content/manage'&&editorial){
     if(method==='GET')return json(await editorial.read());
     if(method==='PUT')return json(await editorial.save(await readJson(req)));
    }
    const galleryPath=/^\/api\/nivi\/gallery\/manage\/(\d{5,24})$/.exec(p);
    if(galleryPath&&['GET','POST'].includes(method)){
     if(!gallery||!activeProduct)throw new HttpError(503,'Gallery storage is not configured');
     if(method==='POST'&&!galleryWrites)throw new HttpError(403,'Gallery uploads are disabled');
     const itemId=galleryPath[1];if(!await activeProduct(itemId,true))throw new HttpError(404,'No active Zoho item matches this selection');
     if(method==='GET')return json({gallery:await gallery.list(itemId)});
     const type=req.headers.get('content-type')||'';
     if(!type.toLowerCase().startsWith('multipart/form-data;'))throw new HttpError(415,'Expected multipart form data');
     const raw=await bodyWithin(req,25*1024*1024);
     let form;try{form=await new Response(raw,{headers:{'Content-Type':type}}).formData()}catch{throw new HttpError(400,'Could not parse gallery uploads')}
     const parts=[...form.entries()];
     if(!parts.length||parts.length>12||new Set(parts.map(([role])=>role)).size!==parts.length||parts.some(([role,file])=>!/^(front|back|border|close-up|pallu|fabric|detail-[1-6])$/.test(role)||typeof file==='string'||!file.size||file.size>8*1024*1024))
      throw new HttpError(422,'Choose up to 12 distinct gallery slots and images up to 8 MiB each');
     const files=await Promise.all(parts.map(async ([role,file])=>({role,bytes:Buffer.from(await file.arrayBuffer())})));
     try{return json({gallery:await gallery.save(itemId,files,{merge:true})})}
     catch(e){if(Number.isInteger(e?.status)&&e.status>=400&&e.status<500)throw new HttpError(e.status,e.message);throw new HttpError(503,'Gallery storage could not save these images. Try again or check the storage connection.')}
    }
   if(method==='POST'&&p==='/api/nivi/logout'){
    sessions.delete(s.id);return json({ok:true},200,{'set-cookie':cookie('',0)});
   }

   const pdf=/^[/]api[/]nivi[/](orders|invoices)[/](\d{5,24})[/]pdf$/.exec(p);
   if(method==='GET'&&pdf){
    const [,kind,id]=pdf;
    const bytes=await zoho.fetchDocumentPdf(kind,id);
    const filename=(kind==='orders'?'sales-order-':'invoice-')+id+'.pdf';
    return new Response(bytes,{headers:{...privateHeaders,'content-type':'application/pdf','content-disposition':'attachment; filename="'+filename+'"','content-length':String(bytes.length)}});
   }
   const trackingPath=/^\/api\/nivi\/admin\/orders\/(\d{5,24})\/tracking(\/photo)?$/.exec(p);
   if(trackingPath){
    if(!shipmentTracking)throw new HttpError(503,'Shipment tracking is not configured');
    const [,id,photo]=trackingPath, image=trackingURL(id);
    if(method==='GET'&&photo){
     const file=await shipmentTracking.load(id);
     if(!file)throw new HttpError(404,'Tracking photo not found');
     return trackingResponse(file);
    }
    if(method==='GET'&&!photo)return json({tracking:await shipmentTracking.get(id,image)});
    if(method==='POST'&&!photo){
     const data=await readJson(req,TRACKING_BODY_BYTES);
     const result=await shipmentTracking.save(id,data,image,async()=>{
      const order=await zoho.getOrderContext(id);
      const status=(localDelivery?await shipmentTracking.getDelivery(id):null)??order.deliveryStatus;
      if(!['packed','ready_to_dispatch'].includes(status))throw new HttpError(409,'Mark this order as Packed or Ready to dispatch before adding tracking.');
     });
     return json({tracking:result});
    }
    throw new HttpError(405,'Unsupported tracking action');
   }
   if(method==='GET'&&p==='/api/nivi/orders'){
    const page=await zoho.listOrders(safePage(url));
    if(!shipmentTracking)return json(page);
    return json({...page,items:await Promise.all(page.items.map(async row=>{
     const id=String(row.salesorder_id??row.id??'');
     if(!/^\d{5,24}$/.test(id))return {...row,tracking:null};
     const status=localDelivery?await shipmentTracking.getDelivery(id):null;
     return {...row,nivi_delivery:status??row.nivi_delivery,tracking:await shipmentTracking.get(id,trackingURL(id))};
    }))});
   }
   if(method==='GET'&&p==='/api/nivi/invoices')return json(await zoho.listInvoices(safePage(url)));
   if(method==='GET'&&p==='/api/nivi/products')return json(await zoho.listProducts(safePage(url)));
   if(method==='POST'&&p==='/api/nivi/products'){
    if(!allowProductWrites)throw new HttpError(403,'Zoho Books product uploads are disabled in Nivi');
    const saved=await zoho.upsertProduct(readProduct(await readForm(req)));
    onProductSaved?.();
    return json(saved);
   }
   const localMatch=/^\/api\/nivi\/orders\/(\d{5,24})\/delivery$/.exec(p);
   if(method==='PATCH'&&localMatch&&localDelivery){
    const {status,expected}=await readJson(req);
    const id=localMatch[1];
    return json(await shipmentTracking.setDelivery(id,status,expected,()=>zoho.getOrderContext(id)));
   }
   if(isMutation&&!allowBooksWrites)throw new HttpError(403,'This Zoho Books organisation is read-only in Nivi');
   const match=p.match(/^\/api\/nivi\/orders\/(\d{5,24})\/delivery$/);
   if(method==='PATCH'&&match){const {status}=await readJson(req);return json(await zoho.delivery(match[1],status))}
   return json({error:'Not found'},404);
  }catch(e){const status=Number.isInteger(e?.status)&&e.status>=400&&e.status<=599?e.status:502;return json({error:status<500||e instanceof HttpError?e.message:'Admin service request failed'},status)}
 }
 return Object.assign(handler,{canUseCustomerSession(s){return !!s&&!s.guest&&!!eligibleGoogle({email:s.email,sub:s.sub,hd:s.googleDomain,email_verified:true})},startFromVerifiedGoogle(req,claims){
  if(req.headers.get('origin')!==origin.origin)return null;
  const user=eligibleGoogle(claims);
  return user?login(req,user).set:null;
 }});
}
