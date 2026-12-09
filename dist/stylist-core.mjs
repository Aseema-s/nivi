const required=[0,5,6,11,12,13,14,15,16];
const confidence=(p)=>Math.min(p?.visibility??1,p?.presence??1);
export function checkFraming(people){
 if(!Array.isArray(people)||!people.length) return {ok:false,reason:'crop'};
 if(people.length!==1) return {ok:false,reason:'group'};
 const pose=people[0];
 if(!required.every(i=>{
  const p=pose[i],limit=i>=13?.23:.35;
  return p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>.006&&p.x<.994&&p.y>.012&&p.y<(i>=15?.978:.99)&&confidence(p)>=limit;
 }))return {ok:false,reason:'crop'};
 const y=(indices)=>indices.reduce((s,i)=>s+pose[i].y,0)/indices.length;
 const head=pose[0].y, shoulder=y([5,6]), hip=y([11,12]), feet=y([15,16]);
 if(!(head+.018<shoulder&&shoulder+.065<hip&&hip+.13<feet&&feet-head>=.30))return {ok:false,reason:'crop'};
 return {ok:true,pose};
}
const tones={red:0,maroon:350,orange:28,brown:35,mustard:49,yellow:55,green:127,emerald:145,teal:177,turquoise:182,blue:215,navy:225,indigo:245,purple:275,violet:285,pink:333,black:null,ivory:null,cream:null,white:null,beige:null,grey:null,gray:null,charcoal:null};
const warm=hue=>hue!==null&&(hue<=70||hue>=310);
const distance=(a,b)=>Math.min(Math.abs(a-b),360-Math.abs(a-b));
const colourPattern=new RegExp('\\b('+Object.keys(tones).join('|')+')\\b','i');
function productColour(product){
 return [product.name,product.description].map(text=>String(text??'').match(colourPattern)?.[0].toLowerCase()).find(Boolean)??null;
}
function rgbToHsl(r,g,b){
 r/=255;g/=255;b/=255;const max=Math.max(r,g,b),min=Math.min(r,g,b),l=(max+min)/2,d=max-min;
 if(!d)return [0,0,l];
 const s=d/(1-Math.abs(2*l-1));const angle=max===r?((g-b)/d+6)%6:max===g?(b-r)/d+2:(r-g)/d+4;
 return [angle*60,s,l];
}
export function outfitTone(canvas,pose){
 const px=canvas.getContext('2d',{willReadFrequently:true});
 const shoulder=[(pose[5].x+pose[6].x)/2,(pose[5].y+pose[6].y)/2],hip=[(pose[11].x+pose[12].x)/2,(pose[11].y+pose[12].y)/2];
 const width=Math.min(.18,Math.max(.035,Math.abs(pose[5].x-pose[6].x)*.42))*canvas.width;
 const tall=(hip[1]-shoulder[1])*canvas.height;
 const x=Math.max(0,Math.floor((shoulder[0]*.48+hip[0]*.52)*canvas.width-width/2)),y=Math.max(0,Math.floor(shoulder[1]*canvas.height+tall*.35));
 const w=Math.max(1,Math.min(canvas.width-x,Math.floor(width))),h=Math.max(1,Math.min(canvas.height-y,Math.floor(tall*.42)));
 const data=px.getImageData(x,y,w,h).data, buckets=new Array(12).fill(0);let colored=0,total=0;
 for(let i=0;i<data.length;i+=16){const [angle,s,l]=rgbToHsl(data[i],data[i+1],data[i+2]);total++;if(s<.28||l<.09||l>.89)continue;buckets[Math.round(angle/30)%12]+=s;colored++}
 const m=Math.max(...buckets);if(colored<total*.28||m<buckets.reduce((a,b)=>a+b,0)*.34)return {hue:null,label:'neutral or mixed'};
 const hue=buckets.indexOf(m)*30;const labels=['red','orange','yellow','yellow-green','green','green','teal','blue','blue','violet','purple','pink'];
 return {hue,label:labels[hue/30]};
}
const styles={
 jhumka:'Antique-gold temple jhumkas',
 pearls:'Ivory pearl drop studs',
 silver:'Oxidised-silver lotus studs',
 bangles:'Slim antique-gold bangles',
 clutch:'Champagne potli bag',
 juttis:'Tan embroidered juttis',
 brooch:'Pearl saree pin',
};

function pairing(look,tone,occasion,direction,usedPairs,usedEarrings){
 const {p,color,hue,zari}=look;
 const details=[p.name,p.weave,p.description].filter(Boolean).join(' ');
 const brightBorder=zari||/\bgold(?:en)?\b/i.test(details);
 const silverBorder=/\bsilver\b/i.test(details);
 const patterned=/\b(print(?:ed)?|ikat|ajrak[h]?|floral|kalamkari|checks?)\b/i.test(details);
 const dressy=/\b(silk|banarasi|kanchipuram)\b/i.test(details);
 const isFestive=occasion==='festive',isOffice=occasion==='work';
 const target=tone.hue===null?null:(tone.hue+(direction==='contrast'?180:0))%360;
 const accent=hue??target;
 const colorLabel=color??'saree';
 const saree=color?color+' saree':'saree';
 const earrings=[
  {key:'jhumka',score:(isFestive?5:isOffice?-4:0)+(brightBorder?5:0)+(warm(accent)?2:0)+(dressy?1:0)-(silverBorder?7:0)-(patterned?2:0),tip:brightBorder&&!silverBorder?'Antique gold picks up the '+(zari?'zari':'gold detail')+' on this '+saree+'.':warm(accent)?'Warm gold echoes the '+(hue===null&&tone.hue!==null?tone.label+' tones in your outfit':colorLabel+' tones')+'.':'The temple shape adds a festive accent to the '+saree+'.'},
  {key:'pearls',score:(isOffice?4:1)+(patterned?4:0)+(accent===null?2:0)+(isFestive&&silverBorder?2:0),tip:patterned?'Small ivory drops leave room for the pattern on this '+saree+'.':isOffice?'The small pearl drops keep this '+saree+' understated for office wear.':'Ivory pearls add a soft highlight beside the '+saree+'.'},
  {key:'silver',score:(silverBorder?8:0)+(accent!==null&&!warm(accent)?4:0)+(!isFestive?2:0)-(brightBorder?3:0),tip:silverBorder?'The oxidised silver repeats the silvery detail on this '+saree+'.':accent!==null&&!warm(accent)?'Cool silver complements '+(hue===null&&tone.hue!==null?'the '+tone.label+' tones in your outfit':'the '+colorLabel+' palette')+'.':'The muted silver gives this '+saree+' a subtle accent.'},
 ];
 const extras=[
  {key:'bangles',score:(brightBorder?4:0)+(isFestive?4:0)-(isOffice?3:0),tip:brightBorder?'A slim gold stack echoes the metallic detail on this '+saree+'.':'A small gold stack adds a festive touch at the wrist.'},
  {key:'clutch',score:(isFestive?5:0)+(dressy?2:0),tip:'A champagne potli gives the '+saree+' a soft contrast and leaves the pallu visible.'},
  {key:'brooch',score:(isOffice?6:0)+(patterned?1:0),tip:'A small pearl pin holds the pallu neatly at the shoulder.'},
  {key:'juttis',score:(!isFestive&&!isOffice?5:0)+(patterned?2:0),tip:'Tan juttis ground the '+saree+' with a warm neutral for everyday wear.'},
 ];
 const pairs=earrings.flatMap(earring=>extras.map(extra=>{
  const key=earring.key+':'+extra.key;
  const score=earring.score+extra.score-(usedEarrings.has(earring.key)?2:0)-(earring.key==='silver'&&extra.key==='bangles'?5:0);
  return {key,score,items:[earring,extra]};
 })).sort((a,b)=>b.score-a.score);
 const choice=pairs.find(pair=>!usedPairs.has(pair.key))??pairs[0];
 usedPairs.add(choice.key);
 usedEarrings.add(choice.items[0].key);
 return choice.items.map(({key,tip})=>({image:'accessories/'+key+'.svg',name:styles[key],tip}));
}

export function rankSarees(catalog,tone,occasion,colourDirection){
 const preferred=colourDirection==='contrast'?(tone.hue===null?null:(tone.hue+180)%360):tone.hue;
 const ranked=catalog.filter(p=>Number.isFinite(p.stock)&&p.stock>0).map((p,i)=>{
  const color=productColour(p),hue=tones[color]??null,zari=/\bzari\b/i.test([p.name,p.description].join(' ')),sungudi=/\bsungudi\b/i.test([p.name,p.weave].join(' '));
  let score=preferred===null?(occasion==='work'&&['navy','black','brown'].includes(color)?3:0):hue===null?1.5:3*(1-distance(hue,preferred)/180);
  score+=occasion==='festive'?(zari?1.8:0)+(warm(hue)?.45:0):occasion==='work'?(sungudi?1.35:0)+(['navy','black','brown','green'].includes(color)?.7:0):(sungudi?1.45:0);
  const why=tone.hue===null?'Your photo reads neutral or mixed, so this pick is led by your occasion.':(colourDirection==='contrast'?'Picked to introduce contrast':'Picked to sit alongside your outfit palette')+' ('+tone.label+').';
  return {p,color,hue,zari,score,i,why};
 }).sort((a,b)=>b.score-a.score||a.i-b.i).slice(0,3);
 const usedPairs=new Set(),usedEarrings=new Set();
 return ranked.map(look=>({...look,accessories:pairing(look,tone,occasion,colourDirection,usedPairs,usedEarrings)}));
}
