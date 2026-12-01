import { SaleAdjustments } from './refunds.tsx'
import type { Customer,Quote } from './workspace.tsx'
import { clearPendingSale,getPendingSales,storePendingSale,type QueuedSale,type SaleSubmission } from './offline-sales.ts'
import { PageControls,usePage } from './pagination.tsx'
import { canSubmitSale } from './sale-availability.ts'
import { useEffect, useState, type FormEvent } from 'react'
import { Banknote, ClipboardList, Plus, Search, ShoppingBag, X } from 'lucide-react'
import { type Product } from './catalogue.tsx'
import { preOrderOptions } from './pre-order-options.ts'
import { inr } from './costing.ts'
import { api, Area, Empty, Field, indiaDate, optionalPrice, paise, Panel, Problem, Select, timestamp, useAction, useResource } from './ui.tsx'

export interface StallEvent {
  id:string;name:string;venue:string;starts_on:string;ends_on:string;opening_stock:string;closing_stock:string|null;
  orders:number;revenue:number;expenses:number;units:number;cogs:number;payments:string;
}
const methods = ['upi','cash','card'] as const
const names = {upi:'UPI',cash:'Cash',card:'Card'}
type Method = typeof methods[number]
export function PaymentMethod({value,onChange}:{value:Method;onChange:(value:Method)=>void}) {
  return <Select label="Payment method" value={value} onChange={value=>onChange(value as Method)}>{methods.map(key=><option value={key} key={key}>{names[key]}</option>)}</Select>
}
export function EventSelect({events,value,onChange,onlyOpen=false}:{events:StallEvent[];value:string;onChange:(value:string)=>void;onlyOpen?:boolean}) {
  return <Select label="Stall event" value={value} onChange={onChange}><option value="">No event</option>
    {events.filter(event=>!onlyOpen||event.closing_stock===null).map(event=><option key={event.id} value={event.id}>{event.name}</option>)}</Select>
}
export const activeVariants = (products:Product[]) => products.filter(p=>!p.archived).flatMap(p=>p.variants.map(v=>({
  ...v, label:p.name+' · '+v.name, sku:p.sku,
})))
export function VariantSelect({products,value,onChange,blank='Select a variant'}:{products:Product[];value:string;onChange:(value:string)=>void;blank?:string}) {
  return <Select label="Product variant" value={value} onChange={onChange}><option value="">{blank}</option>
    {activeVariants(products).map(v=><option key={v.id} value={v.id}>{v.label}</option>)}</Select>
}

type Line = {variant:string; name:string; quantity:string; price:string; discount:string}
type Tender = {id:string; method:Method; amount:string}
interface SaleRecord {id:string;total_paise:number;created_at:string;items:string}
const newTender = ():Tender => ({id:crypto.randomUUID(),method:'upi',amount:''})
export function POS({products,events,refresh,revision,online,actor}:{products:Product[];events:StallEvent[];refresh:()=>void;revision:number;online:boolean;actor:string}) {
  const [event,setEvent] = useState('')
  const [customer,setCustomer]=useState('')
  const customers=useResource<Customer[]>('customers',revision)
  const [search,setSearch] = useState('')
  const [cart,setCart] = useState<Line[]>([])
  const [payments,setPayments] = useState<Tender[]>(()=>[newTender()])
  const [transaction,setTransaction] = useState(()=>crypto.randomUUID())
  const [attempt,setAttempt] = useState(false)
  const [finished,setFinished] = useState<string>()
  const [openAdjustment,setOpenAdjustment]=useState('')
  const [saleSearch,setSaleSearch]=useState('')
  const [saleFrom,setSaleFrom]=useState('')
  const [saleTo,setSaleTo]=useState('')
  const sales = usePage<SaleRecord>('sales',revision,{search:saleSearch,from:saleFrom,to:saleTo})
  const undoable = useResource<{id:string;expires_at:string}|null>('sales/undoable',revision)
  const [undoExpired,setUndoExpired] = useState<string>()
  const action = useAction(refresh)
  useEffect(()=>{
    const sale = undoable.data
    if (!sale) return
    const timer = window.setTimeout(()=>setUndoExpired(sale.id),Math.max(0,Date.parse(sale.expires_at)-Date.now()))
    return ()=>window.clearTimeout(timer)
  },[undoable.data])
  const [pending,setPending]=useState<QueuedSale[]>([])
  const [queueError,setQueueError]=useState('')
  const queue=useAction(refresh)
  useEffect(()=>{
    let active=true
    getPendingSales(actor).then(rows=>{if(active)setPending(rows)},()=>{if(active)setQueueError('Device sale storage is unavailable.')})
    return ()=>{active=false}
  },[actor,revision,online])
  const entries = activeVariants(products.filter(p=>p.snapshot&&(!p.lifecycle||['ready_for_sale','active'].includes(p.lifecycle))
    &&(!p.fulfilment||p.fulfilment==='ready_stock')))
  const visible = entries.filter(v=>[v.label,v.sku].some(s=>s.toLowerCase().includes(search.toLowerCase().trim())))
  const total = cart.reduce((sum,line)=>sum+Number(line.quantity)*paise(line.price)-paise(line.discount),0)
  const change = (variant:string,key:keyof Line) => (value:string)=>setCart(current=>current.map(line=>line.variant===variant?{...line,[key]:value}:line))
  function add(variant:typeof entries[number]) {
    setFinished(undefined)
    setCart(current=>current.some(line=>line.variant===variant.id)
      ? current.map(line=>line.variant===variant.id?{...line,quantity:String(Number(line.quantity)+1)}:line)
      : [...current,{variant:variant.id,name:variant.label,quantity:'1',price:variant.stall==null?'':String(variant.stall/100),discount:'0'}])
  }
  function payload():SaleSubmission {
    return {
      id:transaction,event:event||null,customer:customer||undefined,items:cart.map(line=>({variant:line.variant,quantity:Number(line.quantity),price:paise(line.price),discount:paise(line.discount)})),
      payments:payments.filter(entry=>entry.amount ? paise(entry.amount)>0 : total>0&&payments.length===1)
        .map(entry=>({method:entry.method,amount:entry.amount?paise(entry.amount):total})),
    }
  }
  function resetCart() {
    setCart([])
    setCustomer('')
    setPayments([newTender()])
    setTransaction(crypto.randomUUID())
  }
  async function submit(form:FormEvent<HTMLFormElement>) {
    form.preventDefault()
    const connected=online&&navigator.onLine
    if(!cart.length||action.busy||attempt) return
    const sale=payload()
    setAttempt(true)
    try {
      const ok=await action.run(async()=>{
        if(connected&&canSubmitSale(true,cart.length,action.busy)) {
          const result=await api<{id:string}>('sales',sale)
          setFinished(result.id)
          return
        }
        if(sale.items.some(line=>!Number.isInteger(line.quantity)||line.quantity<1||line.price*line.quantity<line.discount)||
          sale.payments.reduce((sum,payment)=>sum+payment.amount,0)!==total) throw new Error('Check sale quantities, discounts and payment totals.')
        const row={key:actor+':'+sale.id,actor,sale,created:new Date().toISOString()}
        await storePendingSale(row)
        setPending(await getPendingSales(actor))
      },connected?'Sale completed.':'Sale saved on this device. Stock will update after synchronization.')
      if(ok) resetCart()
    } finally {setAttempt(false)}
  }
  async function syncPending() {
    await queue.run(async()=>{
      for(const row of await getPendingSales(actor)){
        try {
          await api('sales',{...row.sale,offlineReplay:true,occurredAt:row.created})
          await clearPendingSale(row.key)
        } catch(error) {
          await storePendingSale({...row,error:error instanceof Error?error.message:'Could not confirm this sale.'})
        }
      }
      setPending(await getPendingSales(actor))
    },'Synchronization checked. Any unresolved sales are still listed.')
  }
  return <div className="stack">
    {pending.length||queueError?<Panel title={'Pending sales on this device ('+pending.length+')'}>
      {queueError?<Problem message={queueError}/>:null}
      {pending.map(row=><p key={row.key} className="notice">{row.sale.id} · {row.error??'Waiting to synchronize'}</p>)}
      {pending.length?<button type="button" className="button secondary" disabled={!online||queue.busy} onClick={()=>void syncPending()}>Sync pending sales</button>:null}
      {queue.notice}
    </Panel>:null}
    <div className="cost-layout">
      <Panel title="Select products" icon={<Search size={19}/>}>
        <Field label="Search products" value={search} onChange={setSearch} placeholder="Name or SKU"/>
        {visible.length ? <div className="pick-list">{visible.map(v=><button key={v.id} type="button" className="pick" disabled={attempt||action.busy} onClick={()=>add(v)}>
          <span><strong>{v.label}</strong><small>{v.sku} · {v.available} available</small></span><span>{v.stall==null?'Set price':inr(v.stall)}</span><Plus size={18}/>
        </button>)}</div> : <Empty>{entries.length?'No matching products.':'Add catalogue variants before making a sale.'}</Empty>}
      </Panel>
      <form className="stack" onSubmit={event=>void submit(event)}>
        <Panel title="Current sale" icon={<ShoppingBag size={19}/>}>
          {!online&&<p role="alert" className="notice">Offline. Save the sale to this device and synchronize after reconnecting.</p>}
          <fieldset disabled={attempt} className="stack">
            <EventSelect events={events} value={event} onChange={setEvent} onlyOpen/>
            <Select label="Customer (optional)" value={customer} onChange={setCustomer}><option value="">Walk-in customer</option>
              {customers.data?.map(row=><option key={row.id} value={row.id}>{row.name} · {row.phone}</option>)}</Select>
            {cart.length ? cart.map(line=><div className="cart-row" key={line.variant}>
              <div className="row-heading"><strong>{line.name}</strong><button type="button" className="icon-button compact" aria-label={'Remove '+line.name} onClick={()=>setCart(current=>current.filter(v=>v.variant!==line.variant))}><X size={17}/></button></div>
              {Number(line.quantity)>(entries.find(entry=>entry.id===line.variant)?.available??0) &&
                <p className="notice" role="status">Stock needs review. You can still complete this sale.</p>}
              <div className="fields cols-3">
                <Field label="Quantity" type="number" min={1} step={1} value={line.quantity} onChange={change(line.variant,'quantity')} required/>
                <Field label="Unit price" type="number" prefix="₹" value={line.price} onChange={change(line.variant,'price')} required/>
                <Field label="Discount" type="number" prefix="₹" value={line.discount} onChange={change(line.variant,'discount')}/>
              </div>
            </div>) : <Empty>Add a product to your sale.</Empty>}
            <div className="sale-total"><span>Total</span><strong>{inr(total)}</strong></div>
            {payments.map((entry,index)=><div className="payment-row" key={entry.id}>
              <PaymentMethod value={entry.method} onChange={method=>setPayments(current=>current.map(p=>p.id===entry.id?{...p,method}:p))}/>
              <Field label={payments.length===1?'Amount (optional)':'Amount'} type="number" prefix="₹" value={entry.amount}
                placeholder={payments.length===1 ? String(total/100) : undefined} required={payments.length>1}
                onChange={amount=>setPayments(current=>current.map(p=>p.id===entry.id?{...p,amount}:p))}/>
              {index>0?<button type="button" className="icon-button align-end" aria-label="Remove payment" onClick={()=>setPayments(current=>current.filter(p=>p.id!==entry.id))}><X size={17}/></button>:null}
            </div>)}
            <button type="button" className="button secondary" disabled={payments.length>=12} onClick={()=>setPayments(current=>[...current,newTender()])}><Plus size={16}/> Split payment</button>
            <button type="submit" className="button primary" disabled={!cart.length||action.busy||attempt}><Banknote size={18}/>{online?' Complete sale':' Save on this device'}</button>
          </fieldset>
          {action.notice}
          {finished ? <p className="identifier">Transaction {finished}</p> : null}
        </Panel>
      </form>
    </div>
    <Panel title="Recent sales">
      {undoable.error && <Problem message={undoable.error} retry={undoable.retry}/>}
      {undoable.data && undoable.data.id!==undoExpired && <button type="button" className="button secondary" disabled={action.busy||attempt} onClick={()=>{
        const sale = undoable.data
        if (sale && window.confirm('Undo the last sale and reverse its recorded payments and stock?')) {
          void action.run(async()=>{
            await api('sales/'+sale.id+'/undo',{})
            setUndoExpired(sale.id)
            setFinished(undefined)
          },'Sale undone.')
        }
      }}>Undo last sale</button>}
      <div className="fields cols-3">
        <Field label="Search transaction history" value={saleSearch} onChange={setSaleSearch}/>
        <Field label="Sales from" type="date" value={saleFrom} onChange={setSaleFrom}/>
        <Field label="Sales through" type="date" value={saleTo} onChange={setSaleTo}/>
      </div>
      {sales.error ? <Problem message={sales.error} retry={sales.retry}/> : sales.data?.rows.length ? <div className="record-list">{sales.data.rows.map(s=><article key={s.id} className="record stack">
        <div className="row-heading"><div><strong>{s.items}</strong><p>{timestamp(s.created_at)}</p><small className="identifier">{s.id}</small></div><strong>{inr(s.total_paise)}</strong></div>
        <a className="button secondary compact self-start" href={'/api/sales/'+s.id+'/receipt'}>Download PDF receipt</a>
        <button className="button secondary compact self-start" aria-expanded={openAdjustment===s.id}
          onClick={()=>setOpenAdjustment(openAdjustment===s.id?'':s.id)}>Refund, return or exchange</button>
        {openAdjustment===s.id?<SaleAdjustments sale={s.id} revision={revision} refresh={refresh}/>:null}
      </article>)}</div> : <Empty>{sales.data?'No sales match this search.':'Loading sales…'}</Empty>}
      <PageControls {...sales}/>
    </Panel>
  </div>
}

type Order = {
  id:string;customer:string;phone:string;event_id:string|null;customization:string;delivery_on:string;delivery_method:string;notes:string;
  items:string;total:number;paid:number;refunded?:number;costing_pending?:number;sale_id:string|null;production_status:string;delivery_status:string;
}
const emptyOrder = () => ({
  customer:'',phone:'',event:'',variant:'',custom:'',customCost:'',customization:'',quantity:'1',price:'',advance:'',
  deliveryOn:indiaDate(),deliveryMethod:'',notes:'',
})
const orderMessage = (order:Order) =>
  `Cobraa3D order confirmation\nOrder: ${order.id}\nCustomer: ${order.customer}\nItems: ${order.items}\nTotal: ${inr(order.total)}\nReceived: ${inr(order.paid)}\nBalance: ${inr(order.total-order.paid)}\nExpected delivery: ${order.delivery_on||'Not scheduled'}${order.delivery_method?' ('+order.delivery_method+')':''}${order.customization?'\nCustomisation: '+order.customization:''}`

export function Orders({products,events,refresh,revision,edit,quote,clearQuote}:{products:Product[];events:StallEvent[];refresh:()=>void;revision:number;edit:(entry:{product:Product})=>void;quote?:Quote;clearQuote:()=>void}) {
  const [form,setForm] = useState(()=>quote?{...emptyOrder(),customer:quote.customer,phone:quote.phone,custom:quote.description,
    quantity:String(quote.quantity),price:String((quote.total_paise??0)/quote.quantity/100),customization:quote.notes}:emptyOrder())
  const [method,setMethod] = useState<Method>('upi')
  const [reserve,setReserve] = useState(false)
  const [filter,setFilter] = useState('')
  const update = (key:keyof typeof form)=>(value:string)=>setForm(current=>({...current,[key]:value}))
  const data = usePage<Order>('orders',revision,{search:filter})
  const action = useAction(refresh)
  const choices=preOrderOptions(products)
  const uncosted=products.filter(product=>!product.archived && product.variants.length && product.unit_paise==null)
  const invalidSelection=Boolean(form.variant && !choices.some(option=>option.id===form.variant&&!option.reason))
  async function submit(event:FormEvent) {
    event.preventDefault()
    if (invalidSelection) return
    const phone = form.phone.replace(/[\s()-]/g,'')
    if (await action.run(()=>api('orders',{
      ...form,quotation:quote?.id,phone:/^\d{10}$/.test(phone)?'+91'+phone:phone,variant:form.variant||null,event:form.event||null,
      customCost:optionalPrice(form.customCost),quantity:Number(form.quantity),price:paise(form.price),advance:paise(form.advance),method,reserve:reserve&&!!form.variant,
    }),'Pre-order created.')) {
      clearQuote()
      setForm(emptyOrder())
      setReserve(false)
    }
  }
  const orders = data.data?.rows
  return <div className="stack">
    <Panel title="New pre-order" icon={<ClipboardList size={19}/>} description={quote?'From accepted quotation. Enter a verified cost before placing the order.':undefined}>
      <form className="stack" onSubmit={event=>void submit(event)}>
        <div className="fields cols-3">
          <Field label="Customer name" value={form.customer} onChange={update('customer')} required/>
          <Field label="Phone number" type="tel" value={form.phone} onChange={update('phone')} placeholder="+91…" required/>
          <EventSelect events={events} value={form.event} onChange={update('event')} onlyOpen/>
          <Select label="Product variant" value={form.variant} onChange={update('variant')}>
            <option value="">Custom product</option>
            {invalidSelection&&!choices.some(option=>option.id===form.variant)&&<option value={form.variant} disabled>Product unavailable</option>}
            {choices.map(option=><option key={option.id} value={option.id} disabled={Boolean(option.reason)}>
              {option.label}{option.reason?' · '+option.reason:''}
            </option>)}
          </Select>
          {form.variant ? <label className="check align-end"><input type="checkbox" checked={reserve} onChange={event=>setReserve(event.target.checked)}/> Reserve stock now</label> :
            <><Field label="Custom product name" value={form.custom} onChange={update('custom')} required/>
              <Field label="Custom unit cost" type="number" prefix="₹" value={form.customCost} onChange={update('customCost')} required/></>}
          <Field label="Quantity" type="number" min={1} step={1} value={form.quantity} onChange={update('quantity')} required/>
          <Field label="Agreed unit price" type="number" prefix="₹" value={form.price} onChange={update('price')} required/>
          <Field label="Advance" type="number" prefix="₹" value={form.advance} onChange={update('advance')}/>
          <PaymentMethod value={method} onChange={setMethod}/>
          <Field label="Expected delivery" type="date" value={form.deliveryOn} onChange={update('deliveryOn')} required/>
          <Field label="Delivery method" value={form.deliveryMethod} onChange={update('deliveryMethod')} required/>
        </div>
        {uncosted.length>0 && <div className="actions">{uncosted.map(product=>
          <a className="button secondary compact" key={product.id} href="#costing" onClick={event=>{
            event.preventDefault()
            edit({product})
          }}>Add costing for {product.name}</a>)}</div>}
        {invalidSelection&&<Problem message="Choose an available product or select Custom product."/>}
        <div className="fields cols-2"><Area label="Customisation requirements" value={form.customization} onChange={update('customization')}/><Area label="Internal notes" value={form.notes} onChange={update('notes')}/></div>
        <div className="sale-total"><span>Balance after advance</span><strong>{inr(paise(form.price)*Number(form.quantity)-paise(form.advance))}</strong></div>
        {action.notice}
        <button className="button primary self-start" disabled={action.busy||invalidSelection}><Plus size={18}/> Create pre-order</button>
      </form>
    </Panel>
    <Panel title="Pre-order register">
      <Field label="Find a pre-order" value={filter} onChange={setFilter} placeholder="Customer, phone, product or order ID"/>
      {data.error ? <Problem message={data.error} retry={data.retry}/> : orders?.length ? <div className="record-list">{orders.map(order=><OrderCard key={order.id+order.production_status+order.delivery_status} order={order} refresh={refresh}/>)}</div> :
        <Empty>{orders ? 'No matching pre-orders.' : 'Loading pre-orders…'}</Empty>}
      <PageControls {...data}/>
    </Panel>
  </div>
}

function OrderCard({order,refresh}:{order:Order;refresh:()=>void}) {
  const [production,setProduction] = useState(order.production_status)
  const [delivery,setDelivery] = useState(order.delivery_status)
  const [amount,setAmount] = useState('')
  const [method,setMethod] = useState<Method>('upi')
  const [paymentId,setPaymentId] = useState(()=>crypto.randomUUID())
  const action = useAction(refresh)
  const base = 'orders/'+order.id+'/'
  const balance = order.total-order.paid
  const closed = order.sale_id||order.delivery_status==='cancelled'
  const message = orderMessage(order)
  return <article className="record stack">
    <div className="row-heading"><div><h3>{order.customer}</h3><p>{order.items} · {order.phone}</p></div><span className="badge">{order.refunded?'Advance refunded':balance===0?'Paid':order.paid?'Part paid':'Unpaid'}</span></div>
    <div className="facts"><span>Total <strong>{inr(order.total)}</strong></span><span>Received <strong>{inr(order.paid)}</strong></span><span>Balance <strong>{inr(balance)}</strong></span><span>Delivery <strong>{order.delivery_on} · {order.delivery_method}</strong></span></div>
    {order.costing_pending===1&&<p>Profitability pending costing. Open <a href="/quick#orders">Cobraa3D Quick</a> to record verified costing.</p>}
    {order.refunded?<p>Advance refunded {inr(order.refunded)}.</p>:null}
    {order.customization ? <p>{order.customization}</p> : null}{order.notes ? <p>{order.notes}</p> : null}
    {closed ? <p>{order.sale_id ? 'Converted to sale '+order.sale_id : 'Cancelled'}</p> : <>
      <div className="payment-row">
        <Select label="Production status" value={production} onChange={setProduction}><option value="pending">Pending</option><option value="in_progress">In progress</option><option value="ready">Ready</option></Select>
        <Select label="Delivery status" value={delivery} onChange={setDelivery}><option value="pending">Pending</option><option value="dispatched">Dispatched</option><option value="delivered">Delivered</option><option value="cancelled">Cancelled</option></Select>
        <button className="button secondary align-end" disabled={action.busy||(production===order.production_status&&delivery===order.delivery_status)} onClick={()=>void action.run(()=>api(base+'status',{production,delivery}),'Statuses saved.')}>Save statuses</button>
      </div>
      {balance>0 ? <form className="payment-row" onSubmit={async event=>{
        event.preventDefault()
        if (await action.run(()=>api(base+'payment',{id:paymentId,method,amount:paise(amount)}),'Payment recorded.')) {
          setAmount('');setPaymentId(crypto.randomUUID())
        }
      }}><PaymentMethod value={method} onChange={setMethod}/><Field label="Payment amount" value={amount} onChange={setAmount} type="number" min={0.01} prefix="₹" required/>
        <button className="button secondary align-end" disabled={action.busy}>Record payment</button>
      </form> : null}
    </>}
    {!closed&&order.paid>0?<PaidCancellation order={order} refresh={refresh}/>:null}
    <div className="actions">
      <a className="button secondary compact" href={'https://wa.me/'+order.phone.replace(/^\+/,'')+'?text='+encodeURIComponent(message)} target="_blank" rel="noreferrer">WhatsApp</a>
      <a className="button secondary compact" href={'/api/orders/'+order.id+'/receipt'}>Download PDF confirmation</a>
      {!closed && order.delivery_status==='delivered' && !balance && !order.costing_pending ? <button className="button primary compact" disabled={action.busy} onClick={()=>void action.run(()=>api(base+'fulfil',{}),'Pre-order converted to a sale.')}>Convert to sale</button> : null}
    </div>
    {action.notice}
  </article>
}

function PaidCancellation({order,refresh}:{order:Order;refresh:()=>void}) {
  const [method,setMethod]=useState<Method>('upi')
  const [reason,setReason]=useState('')
  const [confirmed,setConfirmed]=useState(false)
  const action=useAction(refresh)
  return <details><summary>Refund advance and cancel</summary>
    <form className="stack" onSubmit={event=>{
      event.preventDefault()
      if(confirmed)void action.run(()=>api('orders/'+order.id+'/cancel-paid',{amount:order.paid,method,reason}),'Advance refund and cancellation recorded.')
    }}>
      <PaymentMethod value={method} onChange={setMethod}/>
      <Area label="Cancellation reason" value={reason} onChange={setReason}/>
      <label className="check"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>
        I refunded {inr(order.paid)} outside the app.</label>
      {action.notice}
      <button className="button secondary self-start" disabled={!confirmed||!reason.trim()||action.busy}>Record refund and cancel order</button>
    </form>
  </details>
}
