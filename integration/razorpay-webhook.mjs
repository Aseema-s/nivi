import {createHmac,timingSafeEqual} from 'node:crypto';
import {HttpError} from './zoho.mjs';

export async function boundedBody(req,limit){
 const header=req.headers.get('content-length');
 if(header!==null&&(!/^\d+$/.test(header)||Number(header)>limit))throw new HttpError(413,'Request is too large');
 const reader=req.body?.getReader();if(!reader)throw new HttpError(400,'Request body is required');
 let size=0;const parts=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
  if(size>limit){await reader.cancel().catch(()=>{});throw new HttpError(413,'Request is too large')}
  parts.push(Buffer.from(value));
 }}finally{reader.releaseLock()}
 return Buffer.concat(parts,size);
}
export async function capturedEvent(req,secret){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||''))throw new HttpError(415,'JSON required');
 const signature=req.headers.get('x-razorpay-signature')||'';
 const eventId=req.headers.get('x-razorpay-event-id')||'';
 if(!/^[a-f0-9]{64}$/i.test(signature)||!/^[A-Za-z0-9_-]{1,160}$/.test(eventId))throw new HttpError(403,'Invalid webhook headers');
 const body=await boundedBody(req,128*1024);
 if(!timingSafeEqual(createHmac('sha256',secret).update(body).digest(),Buffer.from(signature,'hex')))throw new HttpError(403,'Invalid webhook signature');
 let data;try{data=JSON.parse(body.toString('utf8'))}catch{throw new HttpError(400,'Invalid webhook JSON')}
 if(!data||typeof data.event!=='string')throw new HttpError(422,'Invalid webhook event');
 if(data.event!=='payment.captured')return null;
 const p=data.payload?.payment?.entity;
 if(!p||typeof p.id!=='string'||!/^pay_[a-z0-9]{5,40}$/i.test(p.id)||typeof p.order_id!=='string'||!/^order_[a-z0-9]{5,40}$/i.test(p.order_id))throw new HttpError(422,'Invalid webhook payment');
 return {eventId,orderId:p.order_id,paymentId:p.id};
}
