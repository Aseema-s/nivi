import {localState} from './state-storage.mjs';
import {join} from 'node:path';

// This journal belongs to one local server and one dedicated set of test accounts.
export function createTestIntents(folder,state=localState){
 const key=/^nivi_[a-f0-9]{32}$/;
 async function list(){
  let entries;
  try{entries=await state.list(folder)}catch(e){if(e.code==='ENOENT')return [];throw e}
  const names=entries.filter(n=>key.test(n.slice(0,-5))&&n.endsWith('.json'));
  return Promise.all(names.map(async name=>JSON.parse(await state.read(join(folder,name),'utf8'))));
 }
 async function save(row){
  if(!key.test(row.receipt))throw Error('Invalid intent reference');
  await state.write(join(folder,row.receipt+'.json'),JSON.stringify(row));
 }
 async function availability(products){
  const held=new Map();
  for(const row of await list()){
   if(row.stage==='complete')continue;
   for(const p of row.items)held.set(p.sku,(held.get(p.sku)||0)+p.quantity);
  }
  return products.map(p=>({...p,stock:Number.isSafeInteger(p.stock)?Math.max(0,p.stock-(held.get(p.sku.toUpperCase())||0)):null}));
 }
 return {save,list,availability};
}
