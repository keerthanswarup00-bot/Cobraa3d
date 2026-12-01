import { useState } from 'react'
import { type Product } from './catalogue.tsx'
import { inr } from './costing.ts'
import { usePage,PageControls } from './pagination.tsx'
import { VariantSelect } from './trading.tsx'
import { api,Area,Empty,Field,indiaDate,paise,Panel,Problem,Select,Table,useAction,useResource } from './ui.tsx'

export type Customer={id:string;name:string;phone:string;orders:number;sales:number;balance:number}
export type Quote={id:string;customer:string;phone:string;order_id:string|null;description:string;quantity:number;total_paise:number|null;status:string;notes:string}
type Printer={id:string;name:string;active:number}
type Job={id:string;product:string;variant:string;variant_id:string;quantity:number;printer:string|null;order_id:string|null;status:string;
  batch_id:string|null;estimated_minutes:number|null;materials:string;notes:string}
type Batch={id:string;variant_id:string;quantity:number;kind:string}
type Order={id:string;customer:string;items:string;sale_id:string|null;delivery_status:string}

export function Customers({products,revision,refresh,admin,prepare}:{products:Product[];revision:number;refresh:()=>void;admin:boolean;prepare:(quote:Quote)=>void}) {
  const customers=useResource<Customer[]>('customers',revision)
  const quotes=useResource<Quote[]>('quotations',revision)
  const [name,setName]=useState('')
  const [phone,setPhone]=useState('')
  const [search,setSearch]=useState('')
  const [customer,setCustomer]=useState('')
  const [product,setProduct]=useState('')
  const [description,setDescription]=useState('')
  const [quantity,setQuantity]=useState('1')
  const [total,setTotal]=useState('')
  const [notes,setNotes]=useState('')
  const action=useAction(refresh)
  const visible=customers.data?.filter(row=>(row.name+' '+row.phone).toLowerCase().includes(search.trim().toLowerCase()))??[]
  return <div className="stack">
    <Panel title="Customer register">
      <form className="stack" onSubmit={async e=>{
        e.preventDefault()
        if(await action.run(()=>api('customers',{name,phone:phone.replace(/[\s()-]/g,'')}),'Customer saved.')){setName('');setPhone('')}
      }}>
        <div className="fields cols-2"><Field label="Customer name" value={name} onChange={setName} required/>
          <Field label="Customer phone" type="tel" value={phone} onChange={setPhone} required/></div>
        <button className="button primary self-start" disabled={action.busy}>Add customer</button>
      </form>
      <Field label="Search customers" value={search} onChange={setSearch}/>
      {customers.error?<Problem message={customers.error} retry={customers.retry}/>:visible.length?<Table headers={['Customer','Phone','Sales','Pre-orders','Outstanding']}>
        {visible.map(row=><tr key={row.id}><td>{row.name}</td><td>{row.phone}</td><td>{row.sales}</td><td>{row.orders}</td><td>{inr(row.balance)}</td></tr>)}
      </Table>:<Empty>No matching customers.</Empty>}
    </Panel>
    <OpeningBalances customers={customers.data??[]} admin={admin} revision={revision} refresh={refresh}/>
    <Panel title="Custom quotation">
      <form className="stack" onSubmit={async e=>{
        e.preventDefault()
        if(await action.run(()=>api('quotations',{customer,product:product||null,description,quantity:Number(quantity),
          total:total.trim()?paise(total):null,notes}),'Quotation saved.')){setDescription('');setTotal('');setNotes('')}
      }}>
        <div className="fields cols-2">
          <Select label="Quotation customer" value={customer} onChange={setCustomer}><option value="">Select customer</option>
            {customers.data?.map(row=><option key={row.id} value={row.id}>{row.name} · {row.phone}</option>)}</Select>
          <Select label="Related product" value={product} onChange={setProduct}><option value="">Custom item</option>
            {products.filter(p=>!p.archived).map(p=><option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</Select>
          <Field label="Work or item description" value={description} onChange={setDescription} required/>
          <Field label="Quantity" type="number" min={1} step={1} value={quantity} onChange={setQuantity} required/>
          <Field label="Quoted total (optional)" type="number" min={0} prefix="₹" value={total} onChange={setTotal}/>
        </div>
        <Area label="Quotation notes" value={notes} onChange={setNotes}/>
        <button className="button primary self-start" disabled={!customer||action.busy}>Save quotation</button>
      </form>
      {action.notice}
      {quotes.error?<Problem message={quotes.error} retry={quotes.retry}/>:quotes.data?.map(quote=><QuoteCard key={quote.id+quote.status} quote={quote} refresh={refresh} prepare={prepare}/>)}
    </Panel>
  </div>
}
function QuoteCard({quote,refresh,prepare}:{quote:Quote;refresh:()=>void;prepare:(quote:Quote)=>void}) {
  const [status,setStatus]=useState(quote.status)
  const [price,setPrice]=useState(quote.total_paise===null?'':String(quote.total_paise/100))
  const action=useAction(refresh)
  return <article className="record stack"><div><h3>{quote.description}</h3><p>{quote.customer} · {quote.quantity} units</p></div>
    {quote.notes?<p>{quote.notes}</p>:null}
    {quote.order_id?<p>Linked order {quote.order_id}</p>:<>
    <div className="fields cols-2">
      <Field label="Quoted total" type="number" min={0} prefix="₹" value={price} onChange={setPrice}/>
      <Select label="Quotation status" value={status} onChange={setStatus}><option value="draft">Draft</option><option value="sent">Sent</option>
        <option value="accepted">Accepted</option><option value="cancelled">Cancelled</option></Select>
    </div>
    {action.notice}
    <button className="button secondary self-start" disabled={action.busy} onClick={()=>void action.run(
      ()=>api('quotations/'+quote.id+'/status',{status,total:price.trim()?paise(price):null}),'Quotation updated.')}>Save quotation status</button>
    {quote.status==='accepted'&&quote.total_paise!==null&&Number.isInteger(quote.total_paise/quote.quantity)?
      <button className="button primary self-start" onClick={()=>prepare(quote)}>Prepare pre-order</button>:null}
    </>}
  </article>
}

export function ProductionQueue({products,admin,revision,refresh}:{products:Product[];admin:boolean;revision:number;refresh:()=>void}) {
  const jobs=useResource<Job[]>('production-queue',revision)
  const printers=useResource<Printer[]>('printers',revision)
  const batches=useResource<Batch[]>('production',revision)
  const orders=usePage<Order>('orders',revision)
  const [printerName,setPrinterName]=useState('')
  const [variant,setVariant]=useState('')
  const [order,setOrder]=useState('')
  const [printer,setPrinter]=useState('')
  const [quantity,setQuantity]=useState('1')
  const [estimated,setEstimated]=useState('')
  const [materials,setMaterials]=useState('')
  const [notes,setNotes]=useState('')
  const action=useAction(refresh)
  return <div className="stack">
    {admin?<Panel title="Printers"><form className="actions" onSubmit={async e=>{
      e.preventDefault()
      if(await action.run(()=>api('printers',{name:printerName}),'Printer added.'))setPrinterName('')
    }}><Field label="Printer name" value={printerName} onChange={setPrinterName} required/>
      <button className="button secondary align-end" disabled={action.busy}>Add printer</button></form></Panel>:null}
    <Panel title="Plan production">
      <form className="stack" onSubmit={async e=>{
        e.preventDefault()
        if(await action.run(()=>api('production-queue',{variant,order:order||null,printer:printer||null,quantity:Number(quantity),
          estimated:estimated.trim()?Number(estimated):null,materials,notes}),'Production job queued.')){setNotes('');setMaterials('')}
      }}>
        <div className="fields cols-2">
          <VariantSelect products={products} value={variant} onChange={setVariant}/>
          <Select label="Linked pre-order" value={order} onChange={setOrder}><option value="">Stock replenishment</option>
            {orders.data?.rows.filter(row=>!row.sale_id&&row.delivery_status!=='cancelled').map(row=><option key={row.id} value={row.id}>{row.customer} · {row.items}</option>)}</Select>
          <Select label="Assigned printer" value={printer} onChange={setPrinter}><option value="">Unassigned</option>
            {printers.data?.filter(row=>row.active).map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</Select>
          <Field label="Planned units" type="number" min={1} step={1} value={quantity} onChange={setQuantity} required/>
          <Field label="Estimated print minutes" type="number" min={0} step={1} value={estimated} onChange={setEstimated}/>
        </div>
        <PageControls data={orders.data} page={orders.page} setPage={orders.setPage}/>
        <Area label="Required materials" value={materials} onChange={setMaterials}/>
        <Area label="Job notes" value={notes} onChange={setNotes}/>
        {action.notice}
        <button className="button primary self-start" disabled={!variant||action.busy}>Queue job</button>
      </form>
    </Panel>
    <Panel title="Production jobs">
      {jobs.error?<Problem message={jobs.error} retry={jobs.retry}/>:jobs.data?.length?jobs.data.map(job=>
        <JobCard key={job.id+job.status} job={job} batches={batches.data??[]} refresh={refresh}/>):<Empty>No production jobs yet.</Empty>}
    </Panel>
  </div>
}
function JobCard({job,batches,refresh}:{job:Job;batches:Batch[];refresh:()=>void}) {
  const [status,setStatus]=useState(job.status)
  const [batch,setBatch]=useState('')
  const action=useAction(refresh)
  const outcome=status==='completed'||status==='failed'
  return <article className="record stack">
    <div><h3>{job.product} · {job.variant}</h3><p>{job.status} · {job.quantity} units · {job.printer??'Unassigned'} · {job.estimated_minutes??'—'} minutes</p></div>
    {job.materials?<p>{job.materials}</p>:null}
    {job.notes?<p>{job.notes}</p>:null}
    {job.batch_id?<p>Recorded batch {job.batch_id}</p>:<>
      <div className="fields cols-2">
        <Select label="Job status" value={status} onChange={value=>{setStatus(value);setBatch('')}}>
          <option value="queued">Queued</option><option value="printing">Printing</option><option value="completed">Completed</option>
          <option value="failed">Failed</option><option value="cancelled">Cancelled</option></Select>
        {outcome?<Select label="Recorded batch" value={batch} onChange={setBatch}><option value="">Choose an actual batch</option>
          {batches.filter(row=>row.variant_id===job.variant_id&&(status==='failed'?row.kind==='failed':row.kind==='finished'&&row.quantity===job.quantity))
            .map(row=><option key={row.id} value={row.id}>{row.id}</option>)}</Select>:null}
      </div>
      {outcome?<a href="#filament" className="button secondary self-start">Record actual production</a>:null}
      {action.notice}
      <button className="button secondary self-start" disabled={action.busy||(outcome&&!batch)} onClick={()=>void action.run(
        ()=>api('production-queue/'+job.id+'/status',{status,batch:outcome?batch:null}),'Job updated.')}>Update job</button>
    </>}
  </article>
}

type Receivable={id:string;customer:string;opened_on:string;amount_paise:number;balance:number;reference:string}
function OpeningBalances({customers,admin,revision,refresh}:{customers:Customer[];admin:boolean;revision:number;refresh:()=>void}) {
  const records=useResource<Receivable[]>('opening-receivables',revision)
  const [customer,setCustomer]=useState('')
  const [reference,setReference]=useState('')
  const [date,setDate]=useState(indiaDate)
  const [amount,setAmount]=useState('')
  const [selected,setSelected]=useState('')
  const action=useAction(refresh)
  return <Panel title="Opening receivables" description="Record money owed before adoption of Business Manager. Collections affect cash flow without generating a second sale.">
    {admin?<form className="stack" onSubmit={async event=>{
      event.preventDefault()
      if(await action.run(()=>api('opening-receivables',{customer,date,reference,amount:paise(amount)}),'Opening balance saved.')){
        setReference('');setAmount('')
      }
    }}>
      <div className="fields cols-2">
        <Select label="Opening balance customer" value={customer} onChange={setCustomer}><option value="">Select customer</option>
          {customers.map(row=><option key={row.id} value={row.id}>{row.name} · {row.phone}</option>)}</Select>
        <Field label="Opening balance date" type="date" value={date} onChange={setDate} required/>
        <Field label="Source reference" value={reference} onChange={setReference} required/>
        <Field label="Opening amount" type="number" min={.01} prefix="₹" value={amount} onChange={setAmount} required/>
      </div>
      <button className="button secondary self-start" disabled={!customer||action.busy}>Record opening balance</button>
    </form>:null}
    {action.notice}
    {records.error?<Problem message={records.error} retry={records.retry}/>:records.data?.filter(row=>row.balance>0).map(row=>
      <article className="record stack" key={row.id}>
        <p>{row.customer} · {row.reference} · {row.opened_on} · {inr(row.balance)} outstanding</p>
        <button className="button secondary self-start" aria-expanded={selected===row.id} onClick={()=>setSelected(selected===row.id?'':row.id)}>Record collection</button>
        {selected===row.id?<Collection row={row} refresh={refresh}/>:null}
      </article>)}
  </Panel>
}
function Collection({row,refresh}:{row:Receivable;refresh:()=>void}) {
  const [id,setId]=useState(()=>crypto.randomUUID())
  const [date,setDate]=useState(indiaDate)
  const [method,setMethod]=useState('upi')
  const [amount,setAmount]=useState('')
  const action=useAction(refresh)
  return <form className="stack" onSubmit={async event=>{
    event.preventDefault()
    if(await action.run(()=>api('opening-receivables/'+row.id+'/collect',{id,date,method,amount:paise(amount)}),'Collection saved.')){
      setId(crypto.randomUUID());setAmount('')
    }
  }}>
    <div className="fields cols-3">
      <Field label="Collection date" type="date" value={date} onChange={setDate} required/>
      <Field label="Collection amount" type="number" min={.01} prefix="₹" value={amount} onChange={setAmount} required/>
      <Select label="Collection method" value={method} onChange={setMethod}><option value="upi">UPI</option><option value="cash">Cash</option>
        <option value="card">Card</option><option value="bank">Bank</option></Select>
    </div>
    {action.notice}
    <button className="button primary self-start" disabled={action.busy}>Save collection</button>
  </form>
}
