export type SaleSubmission={
  id:string;event:string|null;customer?:string;items:{variant:string;quantity:number;price:number;discount:number}[];
  payments:{method:'upi'|'cash'|'card';amount:number}[];
}
export type QueuedSale={key:string;actor:string;sale:SaleSubmission;created:string;error?:string}
const channel='pending-sales'

async function useStore<T>(mode:IDBTransactionMode,operation:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T> {
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('cobraa-business-offline',1)
    request.onupgradeneeded=()=>request.result.createObjectStore(channel,{keyPath:'key'})
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
    request.onblocked=()=>reject(new Error('Close other Business Manager tabs and retry.'))
  })
  try {
    return await new Promise<T>((resolve,reject)=>{
      const transaction=db.transaction(channel,mode)
      const request=operation(transaction.objectStore(channel))
      transaction.oncomplete=()=>resolve(request.result)
      transaction.onabort=()=>reject(transaction.error??new Error('Device storage is unavailable.'))
      transaction.onerror=()=>reject(transaction.error??new Error('Device storage is unavailable.'))
    })
  } finally {db.close()}
}

export const getPendingSales=async(actor:string)=>(await useStore('readonly',store=>store.getAll()) as QueuedSale[])
  .filter(row=>row.actor===actor).sort((a,b)=>a.created.localeCompare(b.created))
export const storePendingSale=(row:QueuedSale)=>useStore('readwrite',store=>store.put(row))
export const clearPendingSale=(key:string)=>useStore('readwrite',store=>store.delete(key))
