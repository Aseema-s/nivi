import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
const id=()=>randomBytes(32).toString('base64url');
const cookie='__Host-nivi_customer',life=4*60*60*1000,guestLife=30*24*60*60*1000;
const secure=(value,age=life/1000)=>cookie+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+age;
const equals=(x,y)=>{if(!x||!y)return false;const a=Buffer.from(x),b=Buffer.from(y);return a.length===b.length&&timingSafeEqual(a,b)};
export function createCustomers({verifyGoogle,clientId,origin,guestSecret,now=Date.now}){
 const sessions=new Map();
 const signGuest=(scope,value)=>createHmac('sha256',guestSecret).update('nivi-guest:'+scope+':'+value).digest('base64url');
 function signedGuest(token){
  if(!guestSecret||typeof token!=='string'||!/^g\.[A-Za-z0-9_-]{43}\.\d{13}\.[A-Za-z0-9_-]{43}$/.test(token))return null;
  const [,sid,timestamp,signature]=token.split('.');
  const expires=Number(timestamp);
  const proof=sid+'.'+timestamp;
  if(expires<=now()||!equals(signature,signGuest('session',proof)))return null;
  return {sid,sub:'test-guest:'+sid,email:'',name:'',csrf:signGuest('csrf',proof),guest:true,expires};
 }
 const current=req=>{
  const sid=(req.headers.get('cookie')||'').split(';').map(v=>v.trim()).find(v=>v.startsWith(cookie+'='))?.slice(cookie.length+1);
  const restored=signedGuest(sid);
  if(restored)return restored;
  const s=sid&&sessions.get(sid);
  if(!s||s.expires<=now()){if(sid)sessions.delete(sid);return null}
  return s;
 };
 const publicData=({email,name,csrf,guest})=>({email,name,csrf,...(guest?{guest:true}:{})});
 const canWrite=(req,s)=>!!s&&req.headers.get('origin')===origin&&equals(s.csrf,req.headers.get('x-csrf-token'));
 return {current,publicData,canWrite,
  startTestGuest(req,{persistent=false}={}){
   if(req.headers.get('origin')!==origin)throw Object.assign(Error('Invalid checkout origin'),{status:403});
   const previous=current(req);
   if(persistent){
    if(!guestSecret)throw Object.assign(Error('Guest session storage is unavailable'),{status:503});
    const proof=(previous?.guest?previous.sub.slice('test-guest:'.length):id())+'.'+(now()+guestLife);
    const token='g.'+proof+'.'+signGuest('session',proof);
    return {body:publicData(signedGuest(token)),cookie:secure(token,guestLife/1000)};
   }
   if(previous)return {body:publicData(previous),cookie:secure(previous.sid)};
   for(const [key,session] of sessions)if(session.expires<=now())sessions.delete(key);
   if(sessions.size>=1000)throw Object.assign(Error('Checkout session capacity reached'),{status:503});
   const sid=id(),session={sid,sub:'test-guest:'+id(),email:'',name:'',csrf:id(),guest:true,expires:now()+life};
   sessions.set(sid,session);
   return {body:publicData(session),cookie:secure(sid)};
  },
  async signin(req,body){
   if(req.headers.get('origin')!==origin)throw Object.assign(Error('Invalid sign-in origin'),{status:403});
   if(!clientId)throw Object.assign(Error('Google sign-in not configured'),{status:503});
   const credential=body?.credential;
   if(typeof credential!=='string'||credential.length>10000||credential.split('.').length!==3)throw Object.assign(Error('Google credential required'),{status:400});
   let user;try{user=await verifyGoogle(credential,clientId)}catch{throw Object.assign(Error('Google sign-in could not be verified'),{status:401})}
   const email=String(user?.email??'').toLowerCase();
   if(user?.email_verified!==true||(!email.endsWith('@gmail.com')&&!user?.hd)||typeof user?.sub!=='string'||!user.sub||user.sub.length>128)throw Object.assign(Error('Use a Gmail or Google Workspace account'),{status:403});
   for(const [k,s] of sessions)if(s.expires<=now())sessions.delete(k);
   if(sessions.size>=1000)throw Object.assign(Error('Sign-in capacity reached'),{status:503});
   const prev=current(req);if(prev)sessions.delete(prev.sid);
   const sid=id(),s={sid,sub:user.sub,email,name:String(user.name??'').slice(0,100),csrf:id(),expires:now()+life};
   sessions.set(sid,s);return {body:publicData(s),cookie:secure(sid),verifiedClaims:user};
  },
  signout(req){
   const s=current(req);if(!canWrite(req,s))throw Object.assign(Error('Sign-in verification required'),{status:403});
   sessions.delete(s.sid);return secure('',0);
  }
 };
}
export const states=Object.freeze(['Andaman and Nicobar Islands','Andhra Pradesh','Arunachal Pradesh','Assam','Bihar','Chandigarh','Chhattisgarh','Dadra and Nagar Haveli and Daman and Diu','Delhi','Goa','Gujarat','Haryana','Himachal Pradesh','Jammu and Kashmir','Jharkhand','Karnataka','Kerala','Ladakh','Lakshadweep','Madhya Pradesh','Maharashtra','Manipur','Meghalaya','Mizoram','Nagaland','Odisha','Puducherry','Punjab','Rajasthan','Sikkim','Tamil Nadu','Telangana','Tripura','Uttar Pradesh','Uttarakhand','West Bengal']);
export function validateAddress(value){
 const names=['name','street','city','state','pincode','phone'];
 const out=Object.fromEntries(names.map(k=>[k,typeof value?.[k]==='string'?value[k].normalize('NFC').trim():'']));
 out.phone=out.phone.replace(/[\s-]/g,'').replace(/^\+91(?=\d{10}$)/,'');
 if(out.name.length<2||out.name.length>100||out.street.length<6||out.street.length>250||out.city.length<2||out.city.length>80||!states.includes(out.state)||!/^[1-9][0-9]{5}$/.test(out.pincode)||!/^[6-9][0-9]{9}$/.test(out.phone))throw Object.assign(Error('Enter a valid Indian delivery address, 6-digit PIN code and 10-digit mobile number.'),{status:422});
 return out;
}
