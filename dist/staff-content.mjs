const el=(name,text='',className='')=>{const x=document.createElement(name);if(text)x.textContent=text;if(className)x.className=className;return x};
export function renderStoreContent(parent,api){
 const title=el('h1','Store content'),card=el('section','','card'),status=el('p','Loading your banner.','status');
 status.setAttribute('role','status');
 parent.append(title,card);card.append(el('h2','Storefront announcement'),el('p','Display a launch, collection or offer message. This does not change prices, apply discounts or write to Zoho.','dim'),status);
 (async()=>{
  try{
   const row=await api('store-content/manage');if(!card.isConnected)return;
   const form=el('form','','store-content-form'), headline=el('input'), message=el('input'), enabled=el('input'), save=el('button','Save announcement','solid');
   headline.value=row.headline||'';headline.maxLength=70;message.value=row.message||'';message.maxLength=160;enabled.type='checkbox';enabled.checked=row.enabled===true;save.type='submit';
   const label=(text,input)=>{const x=el('label');x.append(el('span',text),input);return x};
   const shown=label('Show on storefront',enabled);shown.className='store-content-toggle';
   form.append(label('Headline (70 characters)',headline),label('Message (160 characters, optional)',message),shown,save);
   status.before(form);status.textContent='';
   form.addEventListener('submit',async e=>{
    e.preventDefault();save.disabled=true;
    try{
     const updated=await api('store-content/manage',{method:'PUT',body:{enabled:enabled.checked,headline:headline.value,message:message.value}});
     headline.value=updated.headline;message.value=updated.message;status.textContent=updated.enabled?'Announcement visible on the storefront.':'Announcement saved and hidden.';
    }catch(e){status.textContent=e.message||'Could not save the announcement.'}finally{save.disabled=false}
   });
  }catch(e){status.textContent='Store content editing is unavailable. Open the authorised staff workspace.'}
 })();
}
