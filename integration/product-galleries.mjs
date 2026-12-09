import {createHash} from 'node:crypto';
import {localState} from './state-storage.mjs';
import {isAbsolute,join} from 'node:path';

export const GALLERY_ROLES=Object.freeze(['front','back','border','close-up','pallu','fabric','detail-1','detail-2','detail-3','detail-4','detail-5','detail-6']);
export const GALLERY_IMAGE_BYTES=8*1024*1024;
export const GALLERY_BATCH_BYTES=24*1024*1024;
const roles=new Set(GALLERY_ROLES);
const idOK=id=>typeof id==='string'&&/^\d{5,24}$/.test(id);
const digestOK=d=>typeof d==='string'&&/^[a-f0-9]{64}$/.test(d);
const mimeOK=new Set(['image/jpeg','image/png','image/webp']);
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const url=(id,digest)=>'/api/nivi/gallery/'+id+'/'+digest;
const hex=b=>createHash('sha256').update(b).digest('hex');

const dimensionsOK=(width,height)=>width>=1&&height>=1&&width<=12000&&height<=12000&&width*height<=40_000_000;
const pngMagic=Buffer.from([137,80,78,71,13,10,26,10]);
function jpegDimensions(b){
 if(b.length<14||b[0]!==255||b[1]!==216||b.at(-2)!==255||b.at(-1)!==217)return false;
 for(let i=2;i+4<b.length;){
  if(b[i++]!==255)return false;
  while(b[i]===255)i++;
  const marker=b[i++];
  if(marker===0xda||marker===0xd9||i+2>b.length)return false;
  const length=b.readUInt16BE(i);
  if(length<2||i+length>b.length)return false;
  if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker)){
   return length>=8&&dimensionsOK(b.readUInt16BE(i+5),b.readUInt16BE(i+3));
  }
  i+=length;
 }
 return false;
}
function webpDimensions(b){
 if(b.length<25||b.toString('ascii',0,4)!=='RIFF'||b.readUInt32LE(4)!==b.length-8||b.toString('ascii',8,12)!=='WEBP')return false;
 const chunk=b.toString('ascii',12,16),size=b.readUInt32LE(16);
 if(size+20>b.length)return false;
 if(chunk==='VP8X')return size===10&&b.length>=30&&dimensionsOK(1+b.readUIntLE(24,3),1+b.readUIntLE(27,3));
 if(chunk==='VP8L'&&size>=5&&b[20]===0x2f){
  const x=b.readUInt32LE(21);return dimensionsOK(1+(x&0x3fff),1+((x>>>14)&0x3fff));
 }
 if(chunk==='VP8 '&&size>=10&&b[23]===0x9d&&b[24]===1&&b[25]===0x2a){
  return dimensionsOK(b.readUInt16LE(26)&0x3fff,b.readUInt16LE(28)&0x3fff);
 }
 return false;
}
export function rasterType(b){
 if(b.length>=33&&b.subarray(0,8).equals(pngMagic)&&b.readUInt32BE(8)===13&&b.toString('ascii',12,16)==='IHDR'&&dimensionsOK(b.readUInt32BE(16),b.readUInt32BE(20)))return 'image/png';
 if(jpegDimensions(b))return 'image/jpeg';
 if(webpDimensions(b))return 'image/webp';
 throw fail('Use a valid JPEG, PNG or WebP product photo (up to 40 megapixels).');
}
async function readOptional(state,path){try{return await state.read(path);}catch(e){if(e.code==='ENOENT')return null;throw e;}}
export function createProductGalleries(directory,state=localState){
 if(typeof directory!=='string'||!isAbsolute(directory))throw new TypeError('Gallery directory must be an absolute path.');
 const folder=id=>join(directory,id), writes=new Map();
 const publicRows=(id,rows)=>rows.map(r=>({role:r.role,url:url(id,r.digest)}));
 async function manifest(id){
  if(!idOK(id))return [];
  const bytes=await readOptional(state,join(folder(id),'manifest.json'));
  if(!bytes)return [];
  const rows=JSON.parse(bytes.toString());
  if(!Array.isArray(rows)||rows.length>12||rows.some(r=>!roles.has(r?.role)||!digestOK(r?.digest)||!mimeOK.has(r?.type)))throw fail('Invalid gallery manifest.',500);
  return rows;
 }
 async function list(id){return publicRows(id,await manifest(id));}
 async function save(id,photos,{merge=false}={}){
  if(!idOK(id))throw fail('Choose a valid Zoho item.');
  if(!Array.isArray(photos)||!photos.length||photos.length>12)throw fail('Choose 1 to 12 product photos.');
  const used=new Set(),seen=new Set();let total=0;
  const rows=photos.map(({role,bytes})=>{
   if(!roles.has(role)||used.has(role))throw fail('Use each gallery angle at most once.');
   used.add(role);
   if(!Buffer.isBuffer(bytes)&&!(bytes instanceof Uint8Array))throw fail('Photo bytes are required.');
   const b=Buffer.from(bytes);
   total+=b.length;
   if(!b.length||b.length>GALLERY_IMAGE_BYTES||total>GALLERY_BATCH_BYTES)throw fail('Gallery limit: 8 MB per photo and 24 MB per upload.',413);
   const type=rasterType(b),digest=hex(b);
   if(seen.has(digest))throw fail('Use a different photo for each gallery angle.');
   seen.add(digest);
   return {role,type,digest,bytes:b};
  }).sort((a,b)=>GALLERY_ROLES.indexOf(a.role)-GALLERY_ROLES.indexOf(b.role));
  const previous=writes.get(id);
  const pending=(previous?previous.catch(()=>undefined):Promise.resolve()).then(async()=>{
   const kept=merge?(await manifest(id)).filter(x=>!used.has(x.role)):[];
   if(kept.some(x=>seen.has(x.digest)))throw fail('Use a different photo for each gallery angle.');
   const meta=[...kept,...rows.map(({role,type,digest})=>({role,type,digest}))]
     .sort((a,b)=>GALLERY_ROLES.indexOf(a.role)-GALLERY_ROLES.indexOf(b.role));
   for(const row of rows)await state.write(join(folder(id),row.digest),row.bytes);
   await state.write(join(folder(id),'manifest.json'),JSON.stringify(meta));
   return publicRows(id,meta);
  });
  writes.set(id,pending);
  try{return await pending;}finally{if(writes.get(id)===pending)writes.delete(id);}
 }
 async function load(id,digest){
  if(!idOK(id)||!digestOK(digest))return null;
  const record=(await manifest(id)).find(row=>row.digest===digest);
  if(!record)return null;
  const bytes=await readOptional(state,join(folder(id),digest));
  if(!bytes||bytes.length>GALLERY_IMAGE_BYTES||hex(bytes)!==digest)return null;
  return {bytes,type:record.type};
 }
 return {list,save,load};
}
