import type {Track} from '../../core/types';
import {recordingKey,validateReference,type ReferencePackage} from './reference';

const database='zenix-karaoke-references-v2';
async function request<T>(mode:IDBTransactionMode,run:(store:IDBObjectStore)=>IDBRequest<T>,signal?:AbortSignal):Promise<T>{
  signal?.throwIfAborted();
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const open=indexedDB.open(database,1);
    open.onupgradeneeded=()=>open.result.createObjectStore('references',{keyPath:'recordingKey'});
    open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);
    open.onblocked=()=>reject(Error('音高参考库正被其他窗口占用'));
  });
  try{return await new Promise<T>((resolve,reject)=>{
    signal?.throwIfAborted();const tx=db.transaction('references',mode);
    const abort=()=>tx.abort();signal?.addEventListener('abort',abort,{once:true});
    const result=run(tx.objectStore('references'));
    const cleanup=()=>signal?.removeEventListener('abort',abort);
    tx.oncomplete=()=>{cleanup();resolve(result.result);};
    tx.onabort=tx.onerror=()=>{cleanup();reject(signal?.aborted?signal.reason:tx.error);};
  });}finally{db.close();}
}
export async function saveReference(reference:ReferencePackage,signal?:AbortSignal){
  const checked=await validateReference(reference);signal?.throwIfAborted();
  await request('readwrite',store=>store.put(checked),signal);
}
export async function readReference(track:Track,signal?:AbortSignal,expectedModel?:string):Promise<ReferencePackage|undefined>{
  const key=await recordingKey(track);signal?.throwIfAborted();
  const cached=await request('readonly',store=>store.get(key),signal);
  if(!cached)return;
  try{const reference=await validateReference(cached);signal?.throwIfAborted();
    if(expectedModel&&reference.source==='generated'&&reference.modelVersion!==expectedModel)return;
    return reference.recordingKey===key?reference:undefined;}
  catch(error){if(signal?.aborted)throw error;return;}
}
