const WEAVE_HINTS=[
 [/\b(?:kanchi(?:puram)?|kanjeevaram)[\s-]+cotton\b/i,'Kanchi Cotton','Cotton Sarees'],
 [/\bsungudi\b/i,'Sungudi','Cotton Sarees'],
 [/\bbanarasi\b/i,'Banarasi','Silk Sarees'],
 [/\b(?:kanchipuram|kanjeevaram)\b/i,'Kanchipuram','Silk Sarees'],
 [/\borganza\b/i,'','Organza Sarees'],
 [/\blinen\b/i,'','Linen Sarees'],
 [/\bsilk[\s-]*cotton\b/i,'','Silk Cotton Sarees'],
 [/\bcotton\b/i,'','Cotton Sarees'],
 [/\bsilk\b/i,'','Silk Sarees'],
];
const COLOURS=['Red','Orange','Mustard','Yellow','Olive','Green','Teal','Blue','Indigo','Purple','Pink','Rose','Ivory','Charcoal'];
const filenameColours=/(?:^|\b)(navy(?: blue)?|emerald(?: green)?|forest green|sage(?: green)?|mustard(?: yellow)?|cream|ivory|beige|white|black|charcoal|grey|gray|maroon|burgundy|brown|red|orange|yellow|olive|green|teal|blue|indigo|purple|pink|rose)(?:\b|$)/i;
const hsl=(r,g,b)=>{
 r/=255;g/=255;b/=255;
 const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min,l=(max+min)/2;
 if(d===0)return [0,0,l];
 return [60*((max===r?((g-b)/d+6)%6:max===g?(b-r)/d+2:(r-g)/d+4)),d/(1-Math.abs(2*l-1)),l];
};
const colourIndex=(r,g,b)=>{
 const [h,s,l]=hsl(r,g,b);
 if(l>.79&&s<.32)return 12;
 if(l<.22||s<.15)return 13;
 return Math.round(h/30)%12;
};
function colourRead(image){
 const {data,width,height}=image??{};
 if(!data||!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||data.length<width*height*4)return {colour:'',strong:false,signature:null};
 const edge=new Float64Array(14),centre=new Float64Array(14);
 const grid=[];
 const p=(x,y)=>{const a=(Math.min(height-1,Math.floor(y*height))*width+Math.min(width-1,Math.floor(x*width)))*4;return [data[a],data[a+1],data[a+2],data[a+3]]};
 for(let y=0;y<32;y++)for(let x=0;x<32;x++){
  const a=(x+.5)/32,b=(y+.5)/32;
  const sample=p(a,b);
  if(sample[3]<96)continue;
  const index=colourIndex(...sample);
  if(a<.1||a>.9||b<.1||b>.9)edge[index]++;
  else if(a>.26&&a<.74&&b>.27&&b<.82)centre[index]++;
 }
 const centreCount=centre.reduce((a,b)=>a+b,0),edgeCount=edge.reduce((a,b)=>a+b,0);
 if(!centreCount)return {colour:'',strong:false,signature:null};
 const scores=Array.from(centre,(n,i)=>{
  const interior=n/centreCount, margin=edgeCount?edge[i]/edgeCount:0;
  return interior*(1-.50*margin)*(i>=12?.64:1);
 });
 for(let y=0;y<5;y++)for(let x=0;x<5;x++){
  const a=p((x+.5)/5,(y+.5)/5);
  grid.push(a[3]<96?[-1,-1,-1]:a.slice(0,3).map(c=>Math.round(c/16)));
 }
 const ordered=scores.map((v,i)=>[v,i]).sort((a,b)=>b[0]-a[0]);
 const top=ordered[0][1],strength=centre[top]/centreCount, delta=ordered[0][0]-ordered[1][0];
 return {colour:strength>.15?COLOURS[top]:'',strong:strength>=.47&&delta>=.18,signature:{grid,aspect:Math.log(width/height)}};
}
export function suggestPhoto(imageData,filename=''){
 const safely=String(filename).replace(/\.[a-z0-9]{2,5}$/i,'').replace(/[_-]+/g,' ').replace(/[^a-z0-9 ]/gi,' ').replace(/\s+/g,' ').trim();
 const photo=colourRead(imageData);
 const hint=filenameColours.exec(safely)?.[1]?.toLowerCase();
 const hintedColour=hint?hint.replace(/\b\w/g,x=>x.toUpperCase()):'';
 const known=WEAVE_HINTS.find(([pattern])=>pattern.test(safely));
 const colour=photo.strong?photo.colour:hintedColour||photo.colour||'Unclear';
 const weave=known?.[1]||'';
 const category=known?.[2]||'Unclassified';
 const tags=[colour==='Unclear'?'':colour,weave||'Saree'].filter(Boolean);
 let name=tags.join(' ');
 if(!/saree/i.test(name))name+=' Saree';
 return {name,colour,category,weave,confidence:photo.strong&&!known?'high':'review',
 notes:[photo.strong?'Colour estimated from the centre of the photo.':hintedColour?'Colour suggested by the filename.':'Check the colour against the original item.',
 known?'Category suggested from filename. Confirm the fabric and weave.':'Photo alone cannot establish the fabric or weave. Choose the category before publishing.',
 'Confirm SKU, price, and opening stock from your records.'].join(' '),signature:photo.signature};
}
export function similarPhoto(a,b){
 const x=a?.signature,y=b?.signature;
 if(!x||!y||x.grid?.length!==25||y.grid?.length!==25||Math.abs(x.aspect-y.aspect)>.14)return false;
 let difference=0;
 for(let i=0;i<25;i++)for(let c=0;c<3;c++)difference+=Math.abs(x.grid[i][c]-y.grid[i][c]);
 return difference/75<.85;
}
const RETIRED=/cancel|return|refund|failed|void|draft/i;
const ACTIVE=/transit|dispatch|shipp|out.for.delivery|processing|pack|pending|placed|confirm|paid|ready|new|open/i;
function num(v){const n=Number(v);return Number.isFinite(n)?n:0}
function dated(v){if(v==null||v==='')return NaN;return new Date(v).getTime()}
const fixedEvents=[
 [1,14,'Pongal planning window','Build a traditional cotton edit and publish an order-by date. Verify the local festival date before posting.'],
 [8,15,'Independence Day','Try a curated tricolour-inspired edit without assuming demand.'],
 [12,25,'Christmas','Pair jewel-toned drapes with a gift-ready checklist.'],
 [12,31,'New Year’s Eve','Style occasion looks with jewellery and blouse suggestions.'],
];
function nextSeason(now){
 const t=now.valueOf(), year=now.getFullYear();
 return [year,year+1].flatMap(y=>fixedEvents.map(([m,d,name,idea])=>({name,idea,date:new Date(Date.UTC(y,m-1,d)).toISOString().slice(0,10)}))).filter(e=>{
  const date=new Date(e.date).valueOf();return date>=t-86400000&&date<=t+86400000*75;
 }).sort((a,b)=>a.date.localeCompare(b.date)).slice(0,3);
}
export function salesAdvice(question,{orders=[],products=[],now=new Date()}={}){
 const input=String(question||'').toLowerCase();
 const date=new Date(now);
 if(!Number.isFinite(date.valueOf()))throw new TypeError('Expected a valid comparison date');
 const end=date.valueOf(), day=86400000;
 const usable=orders.filter(o=>!RETIRED.test(String(o.status??o.fulfilment??'')));
 const window=(from,to)=>usable.filter(o=>{const time=dated(o.date??o.createdAt??o.created_at??o.orderDate);return time>=end-from*day&&time<=end-to*day});
 const recent=window(30,0),previous=window(60,30.00001);
 const counts=new Map(), matchingProducts=new Map(products.map(p=>[String(p.sku??p.id??p.name),p]));
 for(const o of recent){
  const lines=o.items??o.line_items??o.lineItems??(o.product||o.sku?[{name:o.product,sku:o.sku,quantity:o.quantity??1}]:[]);
  for(const line of Array.isArray(lines)?lines:[]){
   const key=String(line.sku??line.id??line.item_id??line.name??line.product??'');
   if(!key)continue;
   const old=counts.get(key),product=matchingProducts.get(key);
   const label=String(product?.name??line.name??line.product??key);
   counts.set(key,{name:label,units:(old?.units??0)+Math.max(0,num(line.quantity??line.qty??1)),stock:product?.stock});
  }
 }
 const ranked=[...counts.values()].filter(x=>x.units>0).sort((a,b)=>b.units-a.units||a.name.localeCompare(b.name));
 const active=usable.filter(o=>ACTIVE.test(String(o.status??o.fulfilment??''))).length;
 const low=products.filter(p=>p.stock!=null&&num(p.stock)>0&&num(p.stock)<=2);
 const season=nextSeason(date);
 const trend=/trend|upcoming|season|festival|pongal|winter/.test(input);
 const delivery=/deliver|shipping|dispatch|order status|fulfil|fulfill/.test(input);
 const stock=/stock|inventory|product|catalog|catalogue/.test(input);
 const headlines=delivery?'Clear the delivery queue':stock?'Give shelf space to the proven picks':trend?'Plan the next collection around what you can measure':'Three practical ways to grow Nivi sales';
 const actions=[];
 if(delivery){actions.push({title:'Check orders still in progress',detail:active?active+' eligible order(s) are not yet marked delivered. Check packed and dispatched orders first and make status updates when confirmed.':'No in-progress orders were found in the supplied data.'})}
 if(ranked.length){const eligible=ranked.find(x=>x.stock==null||num(x.stock)>0);if(eligible)actions.push({title:'Put '+eligible.name+' in front',detail:eligible.units+' unit(s) appear in the last 30 days. Confirm available stock before featuring it, then track product clicks and conversion.'});}
 if(low.length&&(stock||actions.length<2))actions.push({title:'Check low-stock best candidates',detail:'Review '+low.slice(0,3).map(x=>x.name??x.sku).join(', ')+' before planning a promotion. Only advertise stock you can fulfil.'});
 if(season.length&&(trend||actions.length<3))actions.push({title:season[0].name,detail:season[0].idea});
 actions.push({title:/content|reel|instagram|trend/.test(input)?'Test short styling videos':'Test a complete-look offer',detail:'Show one saree in two ways with a clear product link. Compare product clicks and purchases against a similar post before repeating.'});
 if(actions.length<3)actions.push({title:'Ask real shoppers what nearly stopped them',detail:'Record recurring questions about fabric, blouse pieces, delivery, and returns. Use the answers to improve the product pages.'});
 const summary=recent.length?recent.length+' eligible order(s) in the latest 30 days versus '+previous.length+' in the previous 30 days. These are store signals, not market trends.':'No eligible recent orders in the supplied data. Treat these as ideas to test, not evidence of demand.';
 return {headline:headlines,summary,actions:actions.slice(0,3),basis:'Based on supplied store records and calendar dates. No live market or social trend feed was used.',season};
}
