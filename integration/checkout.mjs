import {createHmac,timingSafeEqual,createHash} from 'node:crypto';
import {HttpError} from './zoho.mjs';

const root='https://api.razorpay.com/v1';
const channel='INR';
const idPattern=/^[a-z0-9_-]{12,90}$/i;
const skuPattern=/^[a-z0-9][a-z0-9_-]{0,63}$/i;
const gatewayOrder=/^order_[a-z0-9]+$/i, gatewayPayment=/^pay_[a-z0-9]+$/i;
function normalize(input) {
 if(!input||typeof input!=='object')throw new HttpError(422,'Invalid checkout request');
 const rows=input.items??[{sku:input.sku,quantity:input.quantity}];
 if(!Array.isArray(rows)||!rows.length||rows.length>30)throw new HttpError(422,'A bag needs 1 to 30 lines');
 const lines=new Map();
 for(const row of rows){
  const {sku,quantity}=row??{};
  if(typeof sku!=='string'||!skuPattern.test(sku)||!Number.isSafeInteger(quantity)||quantity<1||quantity>20)throw new HttpError(422,'Invalid SKU or quantity');
  const key=sku.toUpperCase(), total=(lines.get(key)||0)+quantity;
  if(total>20)throw new HttpError(422,'Maximum quantity is 20 per item');
  lines.set(key,total);
 }
 return [...lines].sort(([a],[b])=>a.localeCompare(b)).map(([sku,quantity])=>({sku,quantity}));
}
function buyer(options){
 const id=options?.buyerRef;
 if(typeof id!=='string'||id.length===0||id.length>256)throw new HttpError(401,'A checkout buyer session is required');
 return id;
}
function stableReceipt(id,buyerRef){
 return 'nivi_'+createHash('sha256').update(JSON.stringify([buyerRef,id])).digest('hex').slice(0,32);
}
function sign(secret,order,payment) {
 return createHmac('sha256',secret).update(order+'|'+payment).digest();
}

export function createCheckout({keyId,keySecret,catalog,currency=channel,fetcher=fetch,maxPending=1500,intents}={}){
 if(typeof keyId!=='string'||!/^rzp_test_[a-z0-9]+$/i.test(keyId)||!keySecret||typeof keySecret!=='string')throw Error('Razorpay test keys are required');
 if(currency!==channel)throw Error('This checkout starter only supports INR');
 if(!Array.isArray(catalog)&&typeof catalog!=='function')throw Error('A trusted server-side catalogue is required');
 const requests=new Map(), orders=new Map();
 let queue=Promise.resolve();
 const serial=fn=>{const next=queue.then(fn);queue=next.catch(()=>{});return next};
 const output=row=>Object.freeze({keyId,orderId:row.orderId,receipt:row.receipt,amount:row.amount,currency:row.currency,items:row.items});
 const headers={Authorization:'Basic '+Buffer.from(keyId+':'+keySecret).toString('base64'),Accept:'application/json'};
 async function api(path,data,retryRead=true){
  let r;
  try{
   r=await fetcher(root+path,{method:data===undefined?'GET':'POST',headers:{...headers,...(data===undefined?{}:{'Content-Type':'application/json'})},body:data===undefined?undefined:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(15000)});
  }catch{
   if(data===undefined&&retryRead)return api(path,undefined,false);
   throw new HttpError(502,'Could not reach Razorpay. Retry to check this same payment attempt.');
  }
  if(!r.ok)throw new HttpError(502,'Razorpay test mode rejected the checkout request');
  try{return await r.json()}catch{throw new HttpError(502,'Razorpay test mode returned an invalid response')}
 }
 async function prepare(lines,buyerRef,initial){
  if(intents){
   const prior=(await intents.list()).find(row=>row.receipt===initial.receipt);
   if(prior){
    initial.writing=true;
    if(prior.fingerprint!==initial.fingerprint)throw new HttpError(409,'This checkout request ID already belongs to a different bag');
    if(!prior.orderId){
     const result=await api('/orders?'+new URLSearchParams({receipt:prior.receipt,count:'10'}));
     const matches=Array.isArray(result.items)?result.items.filter(row=>row.receipt===prior.receipt):[];
     const match=matches[0];
     if(matches.length!==1||!gatewayOrder.test(match.id||'')||match.amount!==prior.amount||match.currency!==prior.currency)
      throw new HttpError(409,'Razorpay has not confirmed this payment attempt. Check its status before starting another payment.');
     Object.assign(prior,{orderId:match.id,stage:'open'});
     await intents.save(prior);
    }
    if(prior.stage==='complete')throw new HttpError(409,'This test order already finished. Check My orders.');
    orders.set(prior.orderId,{...prior,verification:null});
    return output(prior);
   }
  }
  const products=typeof catalog==='function'?await catalog(lines.map(x=>x.sku)):catalog;
  if(!Array.isArray(products))throw new HttpError(503,'Trusted catalogue is unavailable');
  const confirmed=Object.freeze(lines.map(x=>{
   const candidates=products.filter(p=>String(p?.sku??'').toUpperCase()===x.sku);
   const p=candidates[0];
   if(!p||candidates.length!==1||!Number.isSafeInteger(p.pricePaise)||p.pricePaise<1||!Number.isSafeInteger(p.stock))throw new HttpError(422,'The bag contains a product with unknown price or stock');
   if(p.stock<x.quantity)throw new HttpError(409,'One or more bag items have insufficient stock');
   return Object.freeze({...x,pricePaise:p.pricePaise,...(typeof p.name==='string'?{name:p.name}:{}),...(typeof p.zohoItemId==='string'?{zohoItemId:p.zohoItemId}:{})});
  }));
  const amount=confirmed.reduce((sum,p)=>sum+p.quantity*p.pricePaise,0);
  if(!Number.isSafeInteger(amount)||amount<100||amount>100000000)throw new HttpError(422,'Test checkout amount is outside supported limits');
  const row={owner:buyerRef,receipt:initial.receipt,fingerprint:initial.fingerprint,items:confirmed,amount,currency,stage:'creating',createdAt:new Date().toISOString()};
  if(intents)await intents.save(row);
  initial.writing=true;
  const remote=await api('/orders',{amount,currency,receipt:initial.receipt,partial_payment:false});
  if(typeof remote.id!=='string'||!gatewayOrder.test(remote.id)||remote.amount!==amount||remote.currency!==currency||remote.receipt!==initial.receipt)throw new HttpError(502,'Razorpay did not confirm the expected order details');
  if(orders.has(remote.id))throw new HttpError(502,'Unexpected duplicate payment order identifier');
  Object.assign(row,{orderId:remote.id,stage:'open'});
  if(intents)await intents.save(row);
  orders.set(remote.id,{...row,verification:null});
  return output(row);
 }
 function open(input,options){
  const buyerRef=buyer(options), lines=normalize(input), {requestId}=input;
  if(typeof requestId!=='string'||!idPattern.test(requestId))throw new HttpError(422,'A stable request ID is required');
  const receipt=stableReceipt(requestId,buyerRef), fingerprint=JSON.stringify(lines);
  const prev=requests.get(receipt);
  if(prev){
   if(prev.fingerprint!==fingerprint)throw new HttpError(409,'This checkout request ID already belongs to a different bag');
   return prev.promise;
  }
  if(requests.size>=maxPending)throw new HttpError(503,'The test checkout session is at capacity');
  const initial={receipt,fingerprint,writing:false};
  const attempted=(intents?serial(()=>prepare(lines,buyerRef,initial)):prepare(lines,buyerRef,initial)).catch(error=>{
   // No payment provider operation was attempted: safe to retry the same key.
   if(!initial.writing||intents)requests.delete(receipt);
   // Once the provider write is attempted, do not issue another for this key on timeout or uncertainty.
   throw error;
  });
  initial.promise=attempted;requests.set(receipt,initial);
  return attempted;
 }
 async function confirm(data,paymentId){
  const actual=await api('/payments/'+paymentId);
  if(actual.id!==paymentId||actual.order_id!==data.orderId||actual.amount!==data.amount||actual.currency!==data.currency)throw new HttpError(402,'The payment does not match this test order');
  if(actual.status!=='captured'||actual.captured===false)throw new HttpError(409,'Test payment is not captured yet. Do not mark this order paid.');
  if(actual.amount_refunded>0||actual.refund_status&&actual.refund_status!=='none')throw new HttpError(409,'The test payment has been refunded');
  const result={receipt:data.receipt,orderId:data.orderId,paymentId,items:data.items,amount:data.amount,currency:data.currency,status:'captured',paidAt:Number.isSafeInteger(actual.created_at)&&actual.created_at>0&&actual.created_at<1e10?new Date(actual.created_at*1000).toISOString():data.createdAt};
  if(data.items.length===1)Object.assign(result,{sku:data.items[0].sku,quantity:data.items[0].quantity});
  data.verified=Object.freeze(result);
  return data.verified;
 }
 async function findOwned(orderId,buyerRef){
  let data=orders.get(orderId);
  if(!data&&intents){
   const prior=(await intents.list()).find(row=>row.orderId===orderId);
   data=orders.get(orderId);
   if(!data&&prior&&prior.owner===buyerRef){data={...prior,verification:null};orders.set(orderId,data);}
  }
  if(!data||data.owner!==buyerRef)throw new HttpError(404,'No test order belongs to this checkout session');
  return data;
 }
 async function verify(input,options){
  const buyerRef=buyer(options);
  const {razorpay_order_id:orderId,razorpay_payment_id:paymentId,razorpay_signature:signature}=input??{};
  if(typeof orderId!=='string'||!gatewayOrder.test(orderId)||typeof paymentId!=='string'||!gatewayPayment.test(paymentId)||typeof signature!=='string'||!/^[0-9a-f]{64}$/i.test(signature))throw new HttpError(422,'Invalid Razorpay payment callback');
  const data=await findOwned(orderId,buyerRef);
  if(!timingSafeEqual(sign(keySecret,data.orderId,paymentId),Buffer.from(signature,'hex')))throw new HttpError(403,'Invalid Razorpay payment signature');
  return verifyPayment(data,paymentId);
 }
 function verifyPayment(data,paymentId){
  if(data.verified){
   if(data.verified.paymentId!==paymentId)throw new HttpError(409,'A different payment has already been verified for this order');
   return Promise.resolve(data.verified);
  }
  if(data.verification){
   if(data.verification.paymentId!==paymentId)throw new HttpError(409,'Another payment is being verified for this order');
   return data.verification.promise;
  }
  const promise=confirm(data,paymentId).finally(()=>{data.verification=null});
  data.verification={promise,paymentId};
  return promise;
 }
 async function recover(orderId,options){
  const buyerRef=buyer(options);
  if(typeof orderId!=='string'||!gatewayOrder.test(orderId))throw new HttpError(422,'Invalid test order identifier');
  const data=await findOwned(orderId,buyerRef);
  if(data.verified)return data.verified;
  const payments=await api('/orders/'+orderId+'/payments');
  if(!Array.isArray(payments.items))throw new HttpError(502,'Razorpay did not return a payment list');
  const captured=payments.items.filter(p=>p.status==='captured'&&p.order_id===orderId&&gatewayPayment.test(p.id));
  if(captured.length===0)throw new HttpError(409,'Razorpay hasn’t captured a payment for this order yet.');
  if(captured.length!==1)throw new HttpError(409,'More than one captured payment needs manual review.');
  return verifyPayment(data,captured[0].id);
 }
 async function pending(options){
  const buyerRef=buyer(options);
  return (intents?await intents.list():[]).filter(r=>r.owner===buyerRef&&r.stage!=='complete'&&r.orderId).map(output);
 }
 async function settle(receipt){
  if(!intents)return;
  const row=(await intents.list()).find(row=>row.receipt===receipt);
  if(!row?.orderId)throw Error('Checkout intent could not be verified');
  if(row.stage!=='complete')await intents.save({...row,stage:'complete'});
  requests.delete(receipt);
 }
 // Only the server's signature-verified webhook may call this method.
 async function confirmCapturedEvent(orderId,paymentId){
  if(!intents||!gatewayOrder.test(orderId)||!gatewayPayment.test(paymentId))return null;
  const known=orders.get(orderId)??(await intents.list()).find(row=>row.orderId===orderId);
  if(!known?.owner)return null;
  const data=await findOwned(orderId,known.owner);
  return {owner:known.owner,receipt:await verifyPayment(data,paymentId)};
 }
 return {open,verify,recover,pending,settle,confirmCapturedEvent};
}

