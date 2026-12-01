import { useState } from 'react'
import { inr } from './costing.ts'
import { api,Area,Field,paise,Problem,Select,useAction,useResource } from './ui.tsx'

type Detail={items:{id:string;name:string;quantity:number;variant_id:string|null;returned:number}[];
  refunds:{id:string;amount_paise:number;return_quantity:number;reason:string;replacement_sale_id:string|null}[]}
export function SaleAdjustments({sale,revision,refresh}:{sale:string;revision:number;refresh:()=>void}) {
  const detail=useResource<Detail>('sales/'+sale+'/refunds',revision)
  const [id,setId]=useState(()=>crypto.randomUUID())
  const [item,setItem]=useState('')
  const [replacement,setReplacement]=useState('')
  const [amount,setAmount]=useState('')
  const [quantity,setQuantity]=useState('0')
  const [method,setMethod]=useState('upi')
  const [reason,setReason]=useState('')
  const action=useAction(refresh)
  return <div className="stack">
    {detail.error?<Problem message={detail.error} retry={detail.retry}/>:null}
    {detail.data?.refunds.map(row=><p key={row.id}>{inr(row.amount_paise)} refunded · {row.return_quantity} returned · {row.reason}
      {row.replacement_sale_id?' · Replacement '+row.replacement_sale_id:''}</p>)}
    <form className="stack" onSubmit={async event=>{
      event.preventDefault()
      if(await action.run(()=>api('sales/'+sale+'/refunds',{id,item:item||null,replacement:replacement.trim()||null,
        amount:paise(amount),quantity:Number(quantity),method,reason}),'Adjustment recorded.')){
        setId(crypto.randomUUID());setReason('');setQuantity('0');setAmount('');setReplacement('')
      }
    }}>
      <div className="fields cols-2">
        <Field label="Refund paid" type="number" min={0} prefix="₹" value={amount} onChange={setAmount}/>
        <Select label="Refund method" value={method} onChange={setMethod}><option value="upi">UPI</option><option value="cash">Cash</option><option value="card">Card</option></Select>
        <Select label="Restocked item" value={item} onChange={setItem}><option value="">No stock return</option>
          {detail.data?.items.filter(row=>row.variant_id&&row.returned<row.quantity).map(row=><option key={row.id} value={row.id}>{row.name} · {row.quantity-row.returned} returnable</option>)}</Select>
        <Field label="Units returned" type="number" min={0} step={1} value={quantity} onChange={setQuantity}/>
        <Field label="Replacement transaction ID (optional)" value={replacement} onChange={setReplacement}/>
      </div>
      <Area label="Reason" value={reason} onChange={setReason}/>
      {action.notice}
      <button className="button secondary self-start" disabled={action.busy||!reason.trim()}>Record refund, return or exchange</button>
    </form>
  </div>
}
