import {imageVersion} from './catalog-images.mjs';
import {createHash} from 'node:crypto';
import {HttpError} from './zoho.mjs';
const id=x=>typeof x==='string'&&/^\d{5,24}$/.test(x)?x:typeof x==='number'&&Number.isSafeInteger(x)&&/^\d{5,24}$/.test(String(x))?String(x):null;
const text=x=>typeof x==='string'?x.trim():'';
const decimal=x=>(typeof x==='number'||typeof x==='string')&&/^\d+(\.\d+)?$/.test(String(x).trim())&&Number.isFinite(Number(x))?Number(x):null;
const minor=x=>{const n=decimal(x);if(n===null)return null;const cents=Math.round(n*100);return Number.isSafeInteger(cents)&&Math.abs(n*100-cents)<1e-6?cents:null};
const reject=(condition,code,msg)=>{if(!condition)throw new HttpError(code,msg)};
export function createBooksBridge(zoho,{testOrganizationId,testCustomerId,testBuyerFieldId,razorpayClearingAccountId,checkoutLedger,stockLocationId,deliveryFieldId,deliveryFieldKey,transactionFields,keepDraftInvoice=false,companyDraftCheckout=false}={}){
 const request=zoho.request.bind(zoho);
 const scopedTest=()=>id(testOrganizationId)&&id(testOrganizationId)!=='60097612128'&&id(zoho.organizationId)===id(testOrganizationId);
 const scopedCompanyDraft=()=>companyDraftCheckout&&keepDraftInvoice&&id(zoho.organizationId)==='60097612128'&&id(testCustomerId)&&!testBuyerFieldId;
 const buyerKey=owner=>createHash('sha256').update(JSON.stringify(['nivi-test-buyers-v1',id(testOrganizationId),owner])).digest('hex');
 const field=(scope,value)=>transactionFields?.[scope]?[{customfield_id:transactionFields[scope].id,value}]:[];
 function verifyField(doc,scope,value){
  if(!transactionFields?.[scope])return;
  const cfg=transactionFields[scope];
  const saved=doc?.custom_field_hash?.[cfg.key]??doc?.custom_fields?.find(f=>String(f.customfield_id)===cfg.id)?.value;
  reject(saved===value,409,'Zoho did not confirm the transaction custom field. Manual review is required.');
 }
 async function list(path,key,query={}){
  const rows=[];
  for(let page=1;page<=50;page++){
   const r=await request(path,{query:{...query,page,per_page:100}});
   reject(Array.isArray(r?.[key]),502,'Zoho Books returned an unexpected list');
   rows.push(...r[key]);
   if(r.page_context?.has_more_page!==true)return rows;
  }
  throw new HttpError(503,'Zoho Books pagination limit exceeded. No partial results returned.');
 }
 async function listCatalogue(){
  const rows=await list('/items','items',{filter_by:'Status.Active'});
  const catalogue=rows.flatMap(p=>{
   const itemId=id(p.item_id),name=text(p.name||p.item_name),sku=text(p.sku),price=minor(p.rate);
   if(!itemId||!name||!sku||price===null||price<=0||p.status==='inactive'||p.product_type==='service')return [];
   // On-hand is not sellable stock. If a location is selected, never substitute global stock.
   const location=stockLocationId&&Array.isArray(p.locations)?p.locations.find(l=>id(l.location_id)===id(stockLocationId)):null;
   const values=stockLocationId?(location&&location.status!=='inactive'?[location.location_actual_available_stock,location.location_available_stock]:[]):[p.actual_available_stock,p.available_stock];
   const stock=values.map(decimal).find(v=>v!==null)??null;
   return [{id:itemId,sku,name,description:text(p.description),rate:price/100,price,stock,weave:text(p.cf_weave??p.custom_field_hash?.cf_weave),category:text(p.category_name??p.cf_category??p.custom_field_hash?.cf_category),imageVersion:imageVersion(p)}];
  });
  return {mode:'zoho-books',catalogue,fetchedAt:new Date().toISOString()};
 }
 async function listCustomerOrders(customerId){
  reject(id(customerId),401,'A verified Zoho customer identifier is required');
  return (await list('/salesorders','salesorders',{customer_id:customerId})).filter(o=>id(o.customer_id)===id(customerId)).map(o=>({id:id(o.salesorder_id),number:text(o.salesorder_number),reference:text(o.reference_number),date:text(o.date),status:text(o.status),deliveryStatus:text((deliveryFieldId&&Array.isArray(o.custom_fields)?o.custom_fields.find(f=>id(f.customfield_id)===id(deliveryFieldId))?.value:null)??o.custom_field_hash?.[deliveryFieldKey||'cf_nivi_delivery_status']),total:minor(o.total),currency:text(o.currency_code)})).filter(o=>o.id);
 }
 async function syncTestContact(owner){
  reject(scopedTest()&&id(testBuyerFieldId)&&typeof owner==='string'&&owner.length>0&&owner.length<=256,503,'Per-buyer sync requires an isolated Zoho test organisation and unique contact field.');
  const value=buyerKey(owner), key='cf_nivi_buyer_key';
  // Test accounting never stores real shopper names, email, phone, or address.
  const name='Nivi Test Shopper '+value.slice(0,24);
  const result=await request('/contacts',{method:'PUT',uniqueContact:{key,value},data:{contact_name:name,contact_type:'customer',custom_fields:[{customfield_id:id(testBuyerFieldId),value}]}});
  const contactId=id(result?.contact?.contact_id);
  reject(contactId,502,'Zoho did not confirm the contact identifier.');
  const {contact}=await request('/contacts/'+contactId);
  const field=contact?.custom_field_hash?.[key]??contact?.custom_fields?.find(x=>id(x.customfield_id)===id(testBuyerFieldId))?.value;
  reject(id(contact?.contact_id)===contactId&&contact.contact_type==='customer'&&contact.status==='active'&&contact.contact_name===name&&field===value,409,'Zoho did not confirm the matching test contact. No sales order was written.');
  return contactId;
 }
 async function syncVerifiedPayment(input){
  reject((scopedTest()||scopedCompanyDraft())&&(id(testBuyerFieldId)||id(testCustomerId))&&(keepDraftInvoice||id(razorpayClearingAccountId))&&typeof checkoutLedger?.claim==='function'&&typeof checkoutLedger?.save==='function',503,'A configured Zoho test customer and reconciliation ledger are required. Company tests can only create drafts.');
  const {mode,razorpayPaymentId:pay,razorpayOrderId:order,customerId,buyerRef,lines,amountMinor,currency,paidAt}=input;
  const date=new Date(paidAt);
  reject(mode==='test'&&/^pay_[A-Za-z0-9]{5,40}$/.test(pay)&&/^order_[A-Za-z0-9]{5,40}$/.test(order)&&(id(testBuyerFieldId)?typeof buyerRef==='string'&&buyerRef.length>0&&buyerRef.length<=256:id(customerId)===id(testCustomerId))&&currency==='INR'&&Number.isSafeInteger(amountMinor)&&amountMinor>0&&Number.isFinite(date.valueOf())&&Array.isArray(lines)&&lines.length>0&&lines.length<=50,422,'Verified test payment details are invalid');
  const line_items=lines.map(({itemId,quantity,rateMinor})=>{
   reject(id(itemId)&&Number.isSafeInteger(quantity)&&quantity>0&&quantity<=50&&Number.isSafeInteger(rateMinor)&&rateMinor>0,422,'Invalid verified purchase line');
   return {item_id:id(itemId),quantity,rate:rateMinor/100};
  });
  const day=date.toISOString().slice(0,10);
  let customer_id=id(customerId);
  const party=id(testBuyerFieldId)?{buyerKey:buyerKey(buyerRef)}:{customer_id};
  if(scopedCompanyDraft()){
   const {contact}=await request('/contacts/'+customer_id);
   reject(id(contact?.contact_id)===customer_id&&contact.contact_name==='NiVi QA Checkout TEST ONLY'&&
    contact.contact_type==='customer'&&contact.status==='active'&&!contact.email,409,
    'A4 checkout requires the active NiVi QA contact without an email address.');
  }
  const fingerprint=createHash('sha256').update(JSON.stringify({order,...party,line_items,amountMinor,currency,day})).digest('hex');
  let state={status:'processing',fingerprint,stage:id(testBuyerFieldId)?'before_customer':'before_sales_order',paymentId:pay,orderId:order};
  const claimed=await checkoutLedger.claim(pay,state);
  if(!claimed?.created){const record=claimed?.result;reject(record?.fingerprint===fingerprint,409,'Test payment does not match its reconciliation record');reject(record?.status==='completed',409,'Test payment is already in progress or needs manual reconciliation. No write was repeated.');return record;}
  const save=async(fields)=>{state={...state,...fields};await checkoutLedger.save(pay,state)};
  const verifyLines=doc=>{
   const actual=doc?.line_items;
   reject(Array.isArray(actual)&&actual.length===line_items.length,409,'Zoho did not confirm the expected invoice line items. Manual reconciliation is required.');
   const expected=[...line_items].sort((a,b)=>a.item_id.localeCompare(b.item_id));
   const received=actual.map(row=>({item_id:id(row?.item_id),quantity:row?.quantity,rate:minor(row?.rate)})).sort((a,b)=>String(a.item_id).localeCompare(String(b.item_id)));
   reject(received.every((row,index)=>row.item_id===expected[index].item_id&&row.quantity===expected[index].quantity&&row.rate===minor(expected[index].rate)),409,'Zoho line items, quantities or selling prices differ from the captured order. Manual reconciliation is required.');
  };
  const verifyDoc=(doc,key)=>{
   const recordId=id(doc?.[key]);reject(recordId,502,'Zoho did not return a document identifier. Check Zoho before retrying.');
   reject(id(doc.customer_id)===customer_id&&minor(doc.total)===amountMinor&&String(doc.currency_code).toUpperCase()===currency,409,'Zoho document totals, currency or customer differ from the captured test payment. Manual reconciliation is required.');
   verifyLines(doc);
   return recordId;
  };
  try{
   if(id(testBuyerFieldId)){
    customer_id=await syncTestContact(buyerRef);
    await save({booksCustomerId:customer_id,stage:'before_sales_order'});
   }
   const created=(await request('/salesorders',{method:'POST',data:{customer_id,date:day,reference_number:order,line_items,...(scopedCompanyDraft()?{notes:'NIVI QA — RAZORPAY TEST ONLY. DO NOT FULFIL.'}:{}),...(transactionFields?{custom_fields:field('order',order)}:{})}})).salesorder;
   await save({salesOrderId:id(created?.salesorder_id),stage:'sales_order_response'});verifyDoc(created,'salesorder_id');verifyField(created,'order',order);
   await save({stage:'before_invoice'});
   const invoice=(await request('/invoices/fromsalesorder',{method:'POST',query:{salesorder_id:state.salesOrderId}})).invoice;
   await save({invoiceId:id(invoice?.invoice_id),stage:'invoice_response'});verifyDoc(invoice,'invoice_id');
   let verifiedInvoice=invoice;
   if(transactionFields){
    await save({stage:'before_invoice_field'});
    await request('/invoice/'+state.invoiceId+'/customfields',{method:'PUT',data:{custom_fields:field('invoice',order)}});
    const tagged=(await request('/invoices/'+state.invoiceId)).invoice;
    verifyDoc(tagged,'invoice_id');verifyField(tagged,'invoice',order);
    verifiedInvoice=tagged;
   }
   const invoiceNumber=text(verifiedInvoice.invoice_number);
   const invoiceReference=invoiceNumber?{invoiceNumber}:{};
   if(keepDraftInvoice){
    reject(String(verifiedInvoice.status).toLowerCase()==='draft'&&invoiceNumber,409,'Zoho did not confirm a numbered draft invoice.');
    await save({...invoiceReference,invoiceState:'draft',status:'completed',stage:'complete'});
    return state;
   }
   if(!['sent','paid','partial','overdue','unpaid'].includes(String(invoice.status).toLowerCase())){
    await save({stage:'before_mark_sent'});
    const marked=await request('/invoices/'+state.invoiceId+'/status/sent',{method:'POST'});
    reject(marked?.code===0,502,'Zoho did not confirm the invoice status. Check Books before retrying.');
   }
   await save({stage:'before_payment'});
   const amount=amountMinor/100;
   const payment=(await request('/customerpayments',{method:'POST',data:{customer_id,payment_mode:'others',description:'Razorpay test payment',date:day,amount,reference_number:pay,account_id:id(razorpayClearingAccountId),invoices:[{invoice_id:state.invoiceId,amount_applied:amount}],...(transactionFields?{custom_fields:field('payment',pay)}:{})}})).payment;
   const booksPaymentId=id(payment?.payment_id);
   await save({booksPaymentId,stage:'payment_response'});
   reject(booksPaymentId,502,'Zoho did not confirm the test payment record. Check Zoho before retrying.');
   const applied=payment.invoices;
   reject(id(payment.customer_id)===customer_id&&minor(payment.amount)===amountMinor&&
    String(payment.currency_code).toUpperCase()===currency&&payment.reference_number===pay&&
    Array.isArray(applied)&&applied.length===1&&id(applied[0]?.invoice_id)===state.invoiceId&&
    minor(applied[0]?.amount_applied)===amountMinor,409,'Zoho payment did not match the verified capture and linked invoice. Manual reconciliation is required.');
   verifyField(payment,'payment',pay);
   await save({...invoiceReference,status:'completed',stage:'complete'});return state;
  }catch(error){try{await save({status:'needs_reconciliation'});}catch{}throw new HttpError(error?.status??502,'Test payment was not fully reconciled in Books. Check its reconciliation record before any retry.');}
 }
 return {listCatalogue,listCustomerOrders,syncVerifiedPayment};
}
