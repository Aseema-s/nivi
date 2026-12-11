import {setTimeout as delay} from 'node:timers/promises';

const emailPattern=/^[A-Za-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const invoicePattern=/^\d{5,24}$/;

export function createAdminInvoiceEmail({apiKey,from,to,zoho,ledger,fetcher=fetch}){
 if(!apiKey&&!from)return null;
 if(!apiKey||/[\r\n]/.test(apiKey)||!emailPattern.test(from||'')||!emailPattern.test(to||''))
  throw Error('Set the invoice email API key, sender, and one admin email address.');

 return async function emailInvoice(receipt){
  if(receipt.booksSync!=='confirmed'||!invoicePattern.test(receipt.invoiceId??''))return;
  const key='admin-invoice-email-'+zoho.organizationId+'-'+receipt.invoiceId;
  if(await ledger.read(key))return;
  const pdf=await zoho.fetchDocumentPdf('invoices',receipt.invoiceId);
  const number=String(receipt.invoiceNumber||receipt.invoiceId).replace(/[^A-Za-z0-9_-]/g,'_').slice(0,80);
  const body=JSON.stringify({
   from:'NiVi <'+from+'>',
   to:[to],
   subject:'NiVi '+(receipt.invoiceState==='draft'?'draft ':'')+'invoice '+number,
   text:'Zoho Books invoice '+number+' is attached.',
   attachments:[{filename:'NiVi-invoice-'+number+'.pdf',content:Buffer.from(pdf).toString('base64')}],
  });
  const claim=await ledger.claim(key,{status:'delivery_unknown'});
  if(!claim.created)return;

  for(let attempt=0;attempt<3;attempt++){
   if(attempt)await delay(500*attempt);
   let response;
   try{
    response=await fetcher('https://api.resend.com/emails',{
     method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),body,
     headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json','Idempotency-Key':key},
    });
   }catch{continue}
   if(response.ok){
    const {id}=await response.json();
    if(typeof id!=='string'||!id)throw Error('Invoice email acceptance could not be verified.');
    await ledger.save(key,{status:'accepted',messageId:id});
    return;
   }
   if(response.status!==429&&response.status<500){
    await ledger.save(key,{status:'failed',providerStatus:response.status});
    throw Error('Invoice email was rejected.');
   }
  }
  throw Error('Invoice email delivery needs review.');
 };
}
