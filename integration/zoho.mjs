export class HttpError extends Error {
  constructor(status,message) { super(message); this.status=status }
}
export const statuses={
 new:'New',packed:'Packed',ready_to_dispatch:'Ready to dispatch',shipped:'Shipped',out_for_delivery:'Out for delivery',delivered:'Delivered',cancelled:'Cancelled'
};
const regions={
 in:['https://accounts.zoho.in','https://www.zohoapis.in'],
 us:['https://accounts.zoho.com','https://www.zohoapis.com'],
 eu:['https://accounts.zoho.eu','https://www.zohoapis.eu'],
 au:['https://accounts.zoho.com.au','https://www.zohoapis.com.au'],
 ca:['https://accounts.zohocloud.ca','https://www.zohoapis.ca'],
 jp:['https://accounts.zoho.jp','https://www.zohoapis.jp']
};
const asId=(raw)=>{const x=typeof raw==='number'&&Number.isSafeInteger(raw)?String(raw):raw;return typeof x==='string'&&/^\d{5,24}$/.test(x)?x:null};
const text=(x)=>typeof x==='string'?x.trim():'';
const skuRule=/^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/;
export function readProduct(form) {
 const rawRate=text(form.get('rate')), rawSku=text(form.get('sku'));
 const buy=text(form.get('purchaseRate')),rawUnit=text(form.get('unit'));
 const intent=text(form.get('intent'));
 if(intent&&intent!=='create'&&intent!=='edit')throw new HttpError(422,'Invalid product action');
 if(form.has('stock')||form.has('stock_on_hand')||form.has('openingStock'))throw new HttpError(422,'Stock on hand is managed in Zoho Books, not by product photo uploads.');
 if(buy&&!/^\d{1,8}(\.\d{1,2})?$/.test(buy))throw new HttpError(422,'Purchase rate must be zero or more, with at most two decimals');
 if(rawUnit&&!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,19}$/u.test(rawUnit))throw new HttpError(422,'Enter a valid Zoho usage unit');
 const p={sku:rawSku.toUpperCase(),name:text(form.get('name')),unit:rawUnit||'pcs',unitSpecified:!!rawUnit,...(buy?{purchaseRate:Number(buy)}:{}),description:text(form.get('description')),rate:Number(rawRate),image:form.get('image')};
 if(!skuRule.test(rawSku)||!p.name||p.name.length>130||!/^\d{1,8}(\.\d{1,2})?$/.test(rawRate)||p.rate<=0||p.unit.length>20||p.description.length>2000) throw new HttpError(422,'A reviewed SKU, name and price are required');
 if(p.image!==null&&!(p.image instanceof File)) throw new HttpError(422,'The image field must be a file');
 if(p.image&&!p.image.size) p.image=null;
 if(intent)p.intent=intent;
 return p;
}
async function imageFile(x) {
 if(!x)return null;
 if(x.size>5*1024*1024)throw new HttpError(413,'Photo limit is 5 MB');
 const b=new Uint8Array(await x.slice(0,12).arrayBuffer());
 const ext=b[0]===255&&b[1]===216&&b[2]===255?'jpg':b[0]===137&&b[1]===80&&b[2]===78&&b[3]===71&&b[4]===13&&b[5]===10&&b[6]===26&&b[7]===10?'png':null;
 if(!ext||(x.type!==(ext==='jpg'?'image/jpeg':'image/png')))throw new HttpError(422,'Upload a JPEG or PNG product photo');
 return {blob:x,name:'nivi-photo.'+ext};
}
function records(result,key) {
 if(!Array.isArray(result[key])) throw new HttpError(502,'Zoho response did not contain the expected records');
 return result[key];
}
export function createZoho(env,fetcher=fetch) {
 const region=regions[env.ZOHO_REGION||'in'];
 if(!region) throw new Error('Unsupported Zoho region');
 const [accountOrigin,apiOrigin]=region;
 const [org,clientId,clientSecret,refreshToken]=['ZOHO_ORG_ID','ZOHO_CLIENT_ID','ZOHO_CLIENT_SECRET','ZOHO_REFRESH_TOKEN'].map(k=>env[k]);
 if(!asId(org)||!clientId||!clientSecret||!refreshToken)throw new Error('Zoho Books configuration is incomplete');
 let cached=null,refreshing;
 async function fetchResponse(url,options,service){
  try{return await fetcher(url,options)}
  catch{throw new HttpError(503,'Could not reach '+service+'. Check network connectivity and the configured Zoho region.')}
 }
 async function refresh(){
  const body=new URLSearchParams({client_id:clientId,client_secret:clientSecret,grant_type:'refresh_token',refresh_token:refreshToken});
  const r=await fetchResponse(accountOrigin+'/oauth/v2/token',{method:'POST',body,signal:AbortSignal.timeout(12000),redirect:'error'},'Zoho Accounts');
  let j;try{j=await r.json()}catch{throw new HttpError(502,'Zoho Accounts returned an invalid token response.')}
  if(!r.ok||!j?.access_token){
   if(j?.error==='invalid_grant'||j?.error==='invalid_code'||j?.error==='invalid_token')
    throw new HttpError(401,'Zoho rejected the refresh grant. It may be expired or revoked; verify the data-centre region and authorize a fresh offline grant.');
   if(j?.error==='invalid_client')
    throw new HttpError(401,'Zoho rejected the OAuth client. Verify the client ID, client secret and data-centre region.');
   throw new HttpError(502,'Zoho authorization could not be refreshed. Verify the refresh grant and OAuth configuration.');
  }
  const ttl=Number(j.expires_in)||3600;
  return cached={value:j.access_token,expiry:Date.now()+Math.max(30,ttl-60)*1000};
 }
 async function token(){
  if(cached&&cached.expiry>Date.now())return cached.value;
  if(!refreshing)refreshing=refresh().finally(()=>{refreshing=null});
  return (await refreshing).value;
 }
 async function request(path,{method='GET',data,query={},multipart,uniqueContact}={},retry=true){
  const url=new URL(apiOrigin+'/books/v3'+path);
  url.searchParams.set('organization_id',org);
  for(const [k,v] of Object.entries(query))url.searchParams.set(k,String(v));
  const access=await token();
  const headers={Authorization:'Zoho-oauthtoken '+access,Accept:'application/json'};
  if(uniqueContact){
   if(path!=='/contacts'||method!=='PUT'||uniqueContact.key!=='cf_nivi_buyer_key'||!/^[a-f0-9]{64}$/.test(uniqueContact.value))throw new HttpError(422,'Invalid contact key');
   Object.assign(headers,{'X-Unique-Identifier-Key':uniqueContact.key,'X-Unique-Identifier-Value':uniqueContact.value,'X-Upsert':'true'});
  }
  let body;
  if(multipart){body=new FormData();body.set('JSONString',JSON.stringify(data));body.set('image',multipart.blob,multipart.name);}
  else if(data!==undefined){headers['Content-Type']='application/json';body=JSON.stringify(data)}
  const r=await fetchResponse(url,{method,headers,body,signal:AbortSignal.timeout(20000),redirect:'error'},'Zoho Books API');
  if(r.status===401&&retry){
   try{await r.body?.cancel()}catch{}
   if(cached?.value===access)cached=null;
   return request(path,{method,data,query,multipart,uniqueContact},false);
  }
  if(r.status===429)throw new HttpError(503,'Zoho Books is rate limiting requests. Try again shortly.');
  let j;try{j=await r.json()}catch{throw new HttpError(502,'Zoho Books returned an unexpected response')}
  if(Number(j?.code)===57){
   const resource=path.startsWith('/item')?'items':path.startsWith('/salesorder')?'salesorders':path.startsWith('/salesorders')?'salesorders':path.startsWith('/invoice')?'invoices':path.startsWith('/invoices')?'invoices':path.startsWith('/customerpayments')?'customerpayments':path.startsWith('/contacts')?'contacts':'Books resource';
   const operation=method==='GET'?'READ':method==='POST'?'CREATE':method==='PUT'?'UPDATE':method==='DELETE'?'DELETE':'READ';
   throw new HttpError(403,'Zoho denied this '+resource+' action. Grant ZohoBooks.'+resource+'.'+operation+' and confirm the user has access to the configured organisation.');
  }
  if(r.status===401)throw new HttpError(401,'Zoho rejected the refreshed access token. Verify the OAuth grant, data-centre region and organization access.');
  if(r.status===403)throw new HttpError(403,'Zoho denied access to this Books resource. Check the granted scope and organization membership.');
  if(r.status===404)throw new HttpError(404,'Zoho Books could not find this resource. Check the configured organization ID and data-centre region.');
  if(Number(j?.code)===1001)throw new HttpError(422,'Zoho rejected the submitted data or required organization fields. Review the item, customer and tax configuration.');
  if(!r.ok||Number(j?.code)!==0){
   const code=Number.isSafeInteger(Number(j?.code))?' (API code '+Number(j.code)+')':'';
   throw new HttpError(502,'Zoho Books rejected the request'+code+'. Check organization access, permissions and the submitted fields.');
  }
  return j;
 }
 async function fetchItemImage(itemId,retry=true){
  const id=asId(itemId);if(!id)throw new HttpError(404,'Photo not found');
  const url=new URL(apiOrigin+'/books/v3/items/'+id+'/image');
  url.searchParams.set('organization_id',org);
  const access=await token();
  const r=await fetchResponse(url,{method:'GET',headers:{Authorization:'Zoho-oauthtoken '+access,Accept:'*/*'},signal:AbortSignal.timeout(18000),redirect:'error'},'Zoho Books API');
  if(r.status===401&&retry){await r.body?.cancel();if(cached?.value===access)cached=null;return fetchItemImage(id,false)}
  if(r.status===404){await r.body?.cancel();return null}
  if(!r.ok){await r.body?.cancel();throw new HttpError(r.status===429?503:502,'Zoho could not return the product photo')}
  const type=(r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase(), max=5*1024*1024;
  if(!['image/jpeg','image/png','image/webp'].includes(type)||Number(r.headers.get('content-length')??0)>max||!r.body){await r.body?.cancel();return null}
  const reader=r.body.getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();return null}chunks.push(Buffer.from(value))}}
  finally{reader.releaseLock()}
  const bytes=Buffer.concat(chunks,size);
  const safe=type==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:
   type==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):
   bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
  return safe?{bytes,type}:null;
 }

 async function fetchDocumentPdf(kind,documentId,retry=true){
  const id=asId(documentId);
  const invoice=kind==='invoices';
  if(!id||(!invoice&&kind!=='orders'))throw new HttpError(404,'Document not found');
  const url=new URL(apiOrigin+'/books/v3/'+(invoice?'invoices/pdf':'salesorders'));
  url.searchParams.set('organization_id',org);
  url.searchParams.set(invoice?'invoice_ids':'salesorder_ids',id);
  if(!invoice)url.searchParams.set('accept','pdf');
  const access=await token();
  const r=await fetchResponse(url,{method:'GET',headers:{Authorization:'Zoho-oauthtoken '+access,Accept:'*/*'},signal:AbortSignal.timeout(20000),redirect:'error'},'Zoho Books API');
  if(r.status===401&&retry){
   await r.body?.cancel();if(cached?.value===access)cached=null;
   return fetchDocumentPdf(kind,id,false);
  }
  const max=10*1024*1024, type=(r.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
  if(!r.ok||!['application/pdf','application/octet-stream'].includes(type)||!r.body||Number(r.headers.get('content-length')??0)>max){
   await r.body?.cancel();
   if(r.status===404)throw new HttpError(404,'This document was not found in the connected Zoho Books organisation.');
   if(r.status===401||r.status===403)throw new HttpError(403,'The connected Zoho Books credential cannot export this document.');
   throw new HttpError(r.status===429?503:502,'Zoho Books could not return the PDF. Try opening the document in Zoho Books.');
  }
  const reader=r.body.getReader(),chunks=[];let size=0;
  try{
   while(true){
    const {done,value}=await reader.read();if(done)break;
    size+=value.byteLength;
    if(size>max){await reader.cancel();throw new HttpError(502,'The Zoho Books PDF exceeds the 10 MB download limit.')}
    chunks.push(Buffer.from(value));
   }
  }finally{reader.releaseLock()}
  const bytes=Buffer.concat(chunks,size);
  if(bytes.toString('ascii',0,5)!=='%PDF-'||!bytes.subarray(-1024).toString('ascii').trimEnd().endsWith('%%EOF'))
   throw new HttpError(502,'Zoho Books did not return a valid PDF. Try opening the document in Zoho Books.');
  return bytes;
 }
 function list(path,key,page) {
  return request(path,{query:{page,per_page:50}}).then(j=>({items:records(j,key),page,hasMore:j.page_context?.has_more_page===true}));
 }
 async function listProducts(page){
  const j=await request('/items',{query:{page,per_page:50,filter_by:'Status.Active'}});
  const optional=v=>v===null||v===undefined||(typeof v==='string'&&!v.trim())||!Number.isFinite(Number(v))?null:Number(v);
  const items=records(j,'items').map(x=>({sku:text(x.sku),description:text(x.description),unit:text(x.unit),purchaseRate:optional(x.purchase_rate),stockOnHand:optional(x.stock_on_hand)}));
  return {items,page,hasMore:j.page_context?.has_more_page===true};
 }
 async function findSku(sku){
  const found=[];
  for(let page=1;page<=50;page++){
   const r=await request('/itemmasters',{query:{page,per_page:100}});
   for(const item of records(r,'item_masters')){
    for(const v of (Array.isArray(item.item_variants)?item.item_variants:[])){
     if(String(v.sku??'').toUpperCase()===sku)found.push({item,v});
    }
   }
   if(found.length>1)throw new HttpError(409,'More than one Zoho product matches that SKU');
   if(!r.page_context?.has_more_page)return found[0]||null;
  }
  throw new HttpError(503,'Catalog lookup exceeded its safety limit. No new item was written.');
 }
 async function listedSku(sku){
  const matches=[];
  for(let page=1;page<=20;page++){
   const result=await request('/items',{query:{sku,page,per_page:100}});
   matches.push(...records(result,'items').filter(row=>String(row.sku||'').toUpperCase()===sku));
   if(matches.length>1)throw new HttpError(409,'More than one Zoho product matches that SKU');
   if(result.page_context?.has_more_page!==true)return matches[0]||null;
  }
  throw new HttpError(503,'Zoho SKU lookup exceeded its safety limit.');
 }
 async function confirmed(action,product,picture,before){
  try{
   const row=await listedSku(product.sku), id=asId(row?.item_id);
   if(!id||row.status==='inactive'||(row.name||row.item_name)!==product.name||Number(row.rate)!==product.rate||text(row.description)!==product.description)throw Error();
   if(product.purchaseRate!==undefined&&Number(row.purchase_rate)!==product.purchaseRate)throw Error();
   if(product.unitSpecified&&text(row.unit).toLowerCase()!==product.unit.toLowerCase())throw Error();
   if(picture){
    const after=row.image_document_id||row.image_id;
    const prior=before?.image_document_id||before?.image_id;
    if(!after||(prior&&prior===after)||!await fetchItemImage(id))throw Error();
   }
   return {action,item:{item_id:id,sku:product.sku,name:product.name},imageVerified:picture?true:null};
  }catch(error){
   if(error instanceof HttpError)throw new HttpError(error.status,'Zoho may have saved this product, but read-back verification failed: '+error.message+' Check the exact SKU in Zoho Books before retrying.');
   throw new HttpError(502,'Zoho may have saved this product, but the item or new photo could not be verified. Check the exact SKU in Zoho Books before retrying.');
  }
 }
 const activeSkus=new Set();
 async function upsertProduct(p){
  if(activeSkus.has(p.sku))throw new HttpError(409,'A write for this SKU is already running');
  activeSkus.add(p.sku);
  try{
   const picture=await imageFile(p.image);
   const purchase=p.purchaseRate!==undefined?{purchase_rate:p.purchaseRate,can_be_purchased:true,...(asId(env.ZOHO_PURCHASE_ACCOUNT_ID)?{purchase_account_id:env.ZOHO_PURCHASE_ACCOUNT_ID}:{})}:{};
   const before=await listedSku(p.sku);
   if(p.intent==='create'&&before)throw new HttpError(409,'This SKU already exists. Open the existing product to edit it.');
   if(p.intent==='edit'&&!before)throw new HttpError(409,'This SKU is no longer available in Zoho. Refresh the catalogue.');
   if(!before&&await findSku(p.sku))throw new HttpError(409,'A Zoho product variant already uses this SKU. No change was made.');
   if(before){
    const id=asId(before.item_id);
    if(!id)throw new HttpError(502,'Zoho omitted a safe item identifier');
    const {item_variant:variant}=await request('/itemvariants/'+id);
    if(asId(variant?.variant_id)!==id||text(variant.sku).toUpperCase()!==p.sku||variant.status==='inactive')
     throw new HttpError(409,'Zoho did not confirm the active product variant for this SKU. No change was made.');
    await request('/itemvariants/'+id,{method:'PUT',data:{variant_name:p.name,rate:p.rate,description:p.description,...(p.unitSpecified?{unit:p.unit}:{}),...purchase},multipart:picture});
    return await confirmed('updated',p,picture,before);
   }
   const extra={};
   if(asId(env.ZOHO_SALES_ACCOUNT_ID))extra.account_id=env.ZOHO_SALES_ACCOUNT_ID;
   if(asId(env.ZOHO_PURCHASE_ACCOUNT_ID))extra.purchase_account_id=env.ZOHO_PURCHASE_ACCOUNT_ID;
   if(asId(env.ZOHO_INVENTORY_ACCOUNT_ID))extra.inventory_account_id=env.ZOHO_INVENTORY_ACCOUNT_ID;
   if(env.ZOHO_DEFAULT_HSN)extra.hsn_or_sac=env.ZOHO_DEFAULT_HSN;
   const data={item_master_name:p.name,description:p.description,product_type:'goods',unit:p.unit,
    ...extra,...purchase,item_variants:[{variant_name:p.name,rate:p.rate,sku:p.sku,...(p.description?{description:p.description}:{}),...(p.purchaseRate!==undefined?{purchase_rate:p.purchaseRate}:{})}]};
   await request('/itemmasters',{method:'POST',data,multipart:picture});
   return await confirmed('created',p,picture,null);
  } finally { activeSkus.delete(p.sku) }
 }
 async function delivery(id,status){
  const field=asId(env.ZOHO_DELIVERY_FIELD_ID);
  if(!field)throw new HttpError(503,'The Zoho delivery-status custom field is not configured');
  if(!asId(id)||!Object.hasOwn(statuses,status))throw new HttpError(422,'Invalid delivery status or order identifier');
  const data={custom_fields:[{customfield_id:field,label:env.ZOHO_DELIVERY_FIELD_LABEL||'Nivi Delivery Status',index:Number(env.ZOHO_DELIVERY_FIELD_INDEX)||1,value:statuses[status]}]};
  await request('/salesorder/'+id+'/customfields',{method:'PUT',data});
  return {status};
 }
 function normalizedDelivery(row){
  const customId=asId(env.ZOHO_DELIVERY_FIELD_ID),key=env.ZOHO_DELIVERY_FIELD_API_NAME;
  const value=(customId&&Array.isArray(row.custom_fields)?row.custom_fields.find(f=>asId(f.customfield_id)===customId)?.value:undefined)
   ??(key&&row.custom_field_hash&&Object.hasOwn(row.custom_field_hash,key)?row.custom_field_hash[key]:null)
   ??row.delivery_status??row.status;
  const normalized=String(value??'').trim().toLowerCase().replace(/\s+/g,'_');
  return Object.hasOwn(statuses,normalized)?normalized:null;
 }
 const listOrders=async page=>{
  const result=await list('/salesorders','salesorders',page);
  return {...result,items:result.items.map(row=>({...row,nivi_delivery:normalizedDelivery(row)}))};
 };
 async function getOrderContext(id){
  if(!asId(id))throw new HttpError(404,'Order not found.');
  const {salesorder:row}=await request('/salesorders/'+id);
  if(asId(row?.salesorder_id)!==id)throw new HttpError(404,'Order not found.');
  return {id,customerId:asId(row.customer_id),reference:text(row.reference_number),deliveryStatus:normalizedDelivery(row)};
 }
 return {request,fetchItemImage,fetchDocumentPdf,organizationId:org,listProducts,listOrders,getOrderContext,listInvoices:page=>list('/invoices','invoices',page),upsertProduct,delivery};
}
