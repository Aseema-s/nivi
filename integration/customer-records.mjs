import {createHash} from 'node:crypto';
import {localState} from './state-storage.mjs';
import {join} from 'node:path';
import {validateAddress} from './customer.mjs';
import {rasterType} from './product-galleries.mjs';

export const TRACKING_IMAGE_BYTES=1024*1024;
export const TRACKING_BODY_BYTES=4*Math.ceil(TRACKING_IMAGE_BYTES/3)+4096;
const fail=(status,message)=>Object.assign(new Error(message),{status});
const orderOK=id=>typeof id==='string'&&/^\d{5,24}$/.test(id);
const invalid=/[\p{Cc}\p{Bidi_Control}]/u;
const trackingPhotoId=/^[a-f0-9]{64}$/;
const hash=x=>createHash('sha256').update(x).digest('hex');

async function optional(state,path){
 try{return await state.read(path)}catch(e){if(e.code==='ENOENT')return null;throw e}
}
const readJson=async (state,path)=>{const data=await optional(state,path);return data?JSON.parse(data.toString('utf8')):null};
export function createCustomerProfiles(root,tenant,state=localState){
 const directory=join(root,'customer-profiles',hash(tenant));
 function owner(sub){
  if(typeof sub!=='string'||!sub||sub.length>128)throw fail(401,'Sign in to manage your profile.');
  return hash('google-sub:'+sub)+'.json';
 }
 async function get(sub){return readJson(state,join(directory,owner(sub)))}
 async function save(sub,input){
  const key=owner(sub);
  if(input===null){await state.remove(join(directory,key)).catch(e=>{if(e.code!=='ENOENT')throw e});return null}
  const profile=validateAddress(input);
  if(Object.values(profile).some(v=>invalid.test(v)))throw fail(422,'Remove control characters from the delivery details.');
  await state.write(join(directory,key),JSON.stringify(profile));
  return profile;
 }
 return {get,save};
}
function photoData(value){
 if(value===undefined||value===null)return value;
 if(typeof value!=='string')throw fail(422,'Choose a JPEG, PNG or WebP tracking photo.');
 if(value.length>TRACKING_BODY_BYTES)throw fail(413,'Tracking photo is larger than 1 MiB.');
 const match=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
 if(!match||match[2].length%4)throw fail(422,'Choose a JPEG, PNG or WebP tracking photo.');
 const bytes=Buffer.from(match[2],'base64');
 if(bytes.length>TRACKING_IMAGE_BYTES)throw fail(413,'Tracking photo is larger than 1 MiB.');
 if(bytes.toString('base64')!==match[2])throw fail(422,'Tracking photo is not encoded correctly.');
 let type;try{type=rasterType(bytes)}catch{throw fail(422,'Choose a valid JPEG, PNG or WebP tracking photo.')}
 if(type!==match[1])throw fail(422,'Tracking photo type does not match the file.');
 return {bytes,type};
}
export function trackingResponse(file){
 return new Response(file.bytes,{headers:{'content-type':file.type,'content-length':String(file.bytes.length),
  'cache-control':'private, no-store','x-content-type-options':'nosniff','cross-origin-resource-policy':'same-origin',
  'x-frame-options':'DENY','content-security-policy':"default-src 'none'; sandbox",'referrer-policy':'no-referrer'}});
}
export function createShipmentTracking(root,org,state=localState){
 if(!orderOK(org))throw new TypeError('Invalid tracking organization');
 const directory=join(root,'shipment-tracking',org);
 const writing=new Set();
 const folder=id=>{if(!orderOK(id))throw fail(404,'Order not found.');return join(directory,id)};
 const deliveryTransitions={
  not_set:['new','packed'],new:['packed','cancelled'],packed:['ready_to_dispatch','shipped','cancelled'],
  ready_to_dispatch:['shipped','cancelled'],shipped:['out_for_delivery','delivered'],
  out_for_delivery:['delivered'],delivered:[],cancelled:[]
 };
 const deliveryFile='delivery.json';
 async function getDelivery(id){
  return (await readJson(state,join(folder(id),deliveryFile)))?.status??null;
 }
 async function setDelivery(id,status,expected,readOrder){
  if(writing.has(id))throw fail(409,'An order update is already in progress.');
  writing.add(id);
  try{
   const order=await readOrder();
   const current=await getDelivery(id)??order.deliveryStatus??'not_set';
   if(current===status)return {status};
   if(current!==expected)throw fail(409,'The delivery status changed. Refresh orders and try again.');
   if(!Object.hasOwn(deliveryTransitions,current)||!deliveryTransitions[current].includes(status))
    throw fail(422,'Choose a valid next delivery stage.');
   await state.write(join(folder(id),deliveryFile),JSON.stringify({status}));
   return {status};
  }finally{writing.delete(id)}
 }
 const record=id=>readJson(state,join(folder(id),'tracking.json'));
 async function get(id,imageUrl){
  const row=await record(id);
  return row?{carrier:row.carrier,code:row.code,image:row.photo?imageUrl:null}:null;
 }
 async function load(id){
  const row=await record(id);
  if(!row?.photo||!trackingPhotoId.test(row.photo))return null;
  const bytes=await optional(state,join(folder(id),row.photo));
  return bytes?{bytes,type:row.type}:null;
 }
 async function save(id,input,imageUrl,verifyPacked){
  const path=folder(id);
  const carrier=typeof input.carrier==='string'?input.carrier.normalize('NFC').trim():'';
  const code=typeof input.code==='string'?input.code.trim():'';
  if(!carrier||carrier.length>60||invalid.test(carrier)||!/^[A-Za-z0-9][A-Za-z0-9 _.\/-]{0,79}$/.test(code))
   throw fail(422,'Enter the carrier (1–60 characters) and a valid tracking code (1–80 characters).');
  const pic=photoData(input.image);
  if(writing.has(id))throw fail(409,'A tracking update is already in progress.');
  writing.add(id);
  try{
   await verifyPacked();
   const prior=await record(id),meta={carrier,code,photo:prior?.photo??null,type:prior?.type??null};
   if(pic){meta.photo=hash(pic.bytes);meta.type=pic.type;await state.write(join(path,meta.photo),pic.bytes)}
   if(pic===null){meta.photo=null;meta.type=null}
   await state.write(join(path,'tracking.json'),JSON.stringify(meta));
   if(prior?.photo&&prior.photo!==meta.photo&&trackingPhotoId.test(prior.photo))
    await state.remove(join(path,prior.photo)).catch(e=>{if(e.code!=='ENOENT')throw e});
   return {carrier,code,image:meta.photo?imageUrl:null};
  }finally{writing.delete(id)}
 }
 return {get,load,save,getDelivery,setDelivery};
}
