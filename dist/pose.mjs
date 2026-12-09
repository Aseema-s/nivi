const assets=new URL('./movenet/',import.meta.url).href;
let loading;
export function getDetector(){
 if(!loading)loading=(async()=>{
  if(!window.tf){await new Promise((resolve,reject)=>{
   const tag=document.createElement('script');tag.src=assets+'tf.min.js';
   tag.onload=resolve;tag.onerror=()=>{tag.remove();reject(Error('Photo model runtime could not load.'))};
   document.head.append(tag);
  })}
  const tf=window.tf;
  await tf.setBackend('cpu');await tf.ready();
  const model=await tf.loadGraphModel(assets+'model.json');
  return {detect(canvas){
   const scale=256/Math.max(canvas.width,canvas.height);
   const w=Math.max(1,Math.round(canvas.width*scale)),h=Math.max(1,Math.round(canvas.height*scale));
   const padded=document.createElement('canvas');
   padded.width=32*Math.ceil(w/32);padded.height=32*Math.ceil(h/32);
   const c=padded.getContext('2d',{willReadFrequently:true});
   c.fillStyle='#000';c.fillRect(0,0,padded.width,padded.height);c.drawImage(canvas,0,0,w,h);
   return tf.tidy(()=>{
    const input=tf.browser.fromPixels(c.getImageData(0,0,padded.width,padded.height)).expandDims(0);
    const output=model.execute(input);
    const t=Array.isArray(output)?output[0]:output;
    if(t.shape.at(-1)!==56)throw Error('Unexpected response from photo model.');
    const values=t.dataSync(),people=[];
    for(let n=0;n<values.length;n+=56){
     if(values[n+55]<.20)continue;
     const points=Array.from({length:17},(_,i)=>({x:values[n+3*i+1]*padded.width/w,y:values[n+3*i]*padded.height/h,visibility:values[n+3*i+2]}));
     people.push(points);
    }
    return people;
   });
  }};
 })().catch(e=>{loading=null;throw e});
 return loading;
}
