import { useEffect,useState,type FormEvent } from 'react'
import { Check,Copy,Phone } from 'lucide-react'
import { inr,money,units } from '../costing.ts'
import { PageControls,usePage } from '../pagination.tsx'
import { api,Area,Field,paise,Problem,Select,timestamp,useAction,useResource } from '../ui.tsx'
import { balance,canOrder,labels,methods,orderPhone,orderStatus,type Method,type QuickProduct,type OrderDraft,type QuickOrder,type Status } from './model.ts'

const newDraft=():OrderDraft=>({variant:'',custom:'',quantity:'1',total:''})
const paymentLabels={upi:'UPI',cash:'Cash',card:'Card'} as const

function PaymentMethod({value,change}:{value:string;change:(value:string)=>void}) {
  return <Select label="Payment method" value={value} onChange={change}><option value="">Select a method</option>
    {methods.map(method=><option key={method} value={method}>{paymentLabels[method]}</option>)}</Select>
}

function sharingMessage(order:QuickOrder) {
  return [
    'Cobraa3D order '+(order.delivery_status==='cancelled'?'update':'confirmation'), 'Order: '+order.id,
    order.customer,order.items,'Agreed total: '+inr(order.total),'Received: '+inr(order.paid),
    ...(order.refunded?['Refunded: '+inr(order.refunded)]:[]),
    'Balance: '+inr(balance(order)),'Status: '+labels[orderStatus(order)],
    ...(order.delivery_on?['Expected delivery: '+order.delivery_on]:[]),
    ...(order.customization?['Customisation: '+order.customization]:[]),
  ].join('\n')
}

function OrderContact({order,copy=false}:{order:QuickOrder;copy?:boolean}) {
  const clipboard=useAction()
  const text=sharingMessage(order)
  return <>
    <div className="actions">
      <a className="button secondary" href={'https://wa.me/'+order.phone.slice(1)+'?text='+encodeURIComponent(text)} target="_blank" rel="noreferrer">WhatsApp</a>
      {copy?<button type="button" className="button secondary" disabled={clipboard.busy} onClick={()=>void clipboard.run(()=>navigator.clipboard.writeText(text),'Confirmation copied.')}>
        <Copy size={16}/> Copy confirmation</button>:<a className="button secondary" href={'tel:'+order.phone}><Phone size={16}/> Call</a>}
    </div>
    {clipboard.notice}
  </>
}

export function QuickOrderForm({draft,products,online,saved}:{draft?:OrderDraft;products:QuickProduct[];online:boolean;saved:(order:QuickOrder)=>void}) {
  const [id]=useState(()=>crypto.randomUUID())
  const [autoUnit,setAutoUnit]=useState(()=>draft?.total?paise(draft.total)/Number(draft.quantity):null)
  const [form,setForm]=useState(()=>({...newDraft(),...draft,unitCost:draft?.customCost==null?'':String(draft.customCost/100),customer:'',phone:'',advance:'0',method:'',customization:'',deliveryOn:'',notes:''}))
  const update=(key:keyof typeof form)=>(value:string)=>setForm(current=>({...current,[key]:value}))
  const action=useAction()
  const [confirm,setConfirm]=useState<QuickOrder>()
  const [problem,setProblem]=useState('')
  const options=products.filter(canOrder).flatMap(product=>product.variants.map(variant=>({product,variant})))
  const total=paise(form.total)
  const advance=paise(form.advance)
  const customCost=!form.variant&&form.unitCost.trim()?paise(form.unitCost):null
  const chooseVariant=(id:string)=>{
    const variant=options.find(option=>option.variant.id===id)?.variant
    setAutoUnit(variant?.retail??null)
    setForm(previous=>({...previous,variant:id,unitCost:'',total:variant?.retail==null?'':String(variant.retail*Number(previous.quantity)/100)}))
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setProblem('')
    const phone=orderPhone(form.phone)
    if(!/^\+[1-9]\d{7,14}$/.test(phone)) return setProblem('Enter an Indian 10-digit phone number or an international number with country code.')
    if(!form.customer.trim()||(!form.variant&&!form.custom.trim())) return setProblem('Enter the customer and product names.')
    if(!units.safeParse(Number(form.quantity)).success||!money.positive().safeParse(total).success||!money.safeParse(advance).success||advance>total)
      return setProblem('Enter a valid quantity, positive total and advance within the total.')
    if(customCost!==null&&!money.safeParse(customCost).success)return setProblem('Enter a valid custom unit cost.')
    if(advance&&!form.method)return setProblem('Select how the advance was paid.')
    await action.run(async()=>{
      const order=await api<QuickOrder>('orders/quick',{id,customer:form.customer,phone,variant:form.variant||null,
        custom:form.custom,customCost,quantity:Number(form.quantity),total,advance,
        method:advance?form.method:undefined,deliveryOn:form.deliveryOn,customization:form.customization,notes:form.notes})
      setConfirm(order)
      saved(order)
    },'Order saved.')
  }
  if(confirm) return <section className="quick-card stack" aria-live="polite"><h2><Check size={20}/> Order saved</h2>
    <OrderSummary order={confirm}/><OrderContact order={confirm} copy/>
  </section>
  return <form className="quick-card stack" onSubmit={event=>void submit(event)}>
    <div className="quick-grid">
      <Field label="Customer name" value={form.customer} onChange={update('customer')} autoComplete="name" required/>
      <Field label="Phone number" value={form.phone} onChange={update('phone')} type="tel" inputMode="tel" autoComplete="tel" required/>
    </div>
    <Select label="Catalogue product and variant" value={form.variant} onChange={chooseVariant}>
      <option value="">Custom product</option>
      {form.variant&&!options.some(option=>option.variant.id===form.variant)&&<option value={form.variant} disabled>Selected product unavailable</option>}
      {options.map(({product,variant})=><option key={variant.id} value={variant.id}>{product.name} · {variant.name}</option>)}
    </Select>
    {!form.variant&&<Field label="Custom product name" value={form.custom} onChange={update('custom')} required/>}
    <div className="quick-grid">
      <Field label="Quantity" value={form.quantity} onChange={value=>setForm(previous=>({...previous,quantity:value,
        unitCost:Number(value)===Number(previous.quantity)?previous.unitCost:'',
        total:autoUnit===null?previous.total:value?String(Math.round(autoUnit*Number(value))/100):'',
      }))} type="number" inputMode="numeric" min={1} step={1} required/>
      <Field label="Full agreed order price (₹)" value={form.total} onChange={value=>{setAutoUnit(null);update('total')(value)}} type="number" inputMode="decimal" min={0.01} step={0.01} required/>
      <Field label="Advance received (₹)" value={form.advance} onChange={update('advance')} type="number" inputMode="decimal" step={0.01}/>
      {advance>0&&<PaymentMethod value={form.method} change={update('method')}/>}
    </div>
    {!form.variant&&<Field label="Internal production cost per unit (₹)" value={form.unitCost} onChange={update('unitCost')} type="number" inputMode="decimal" step={0.01}/>}
    {!form.variant&&draft?.customCost!=null&&<p>Check the production cost before saving. Changing the quantity clears it so you can enter a cost for the new quantity.</p>}
    <div className="quick-balance"><span>Outstanding balance</span><strong>{inr(Math.max(0,total-advance))}</strong></div>
    <details><summary>Delivery, colour and notes</summary><div className="stack">
      <Field label="Expected delivery date" value={form.deliveryOn} onChange={update('deliveryOn')} type="date"/>
      <Field label="Colour or customisation" value={form.customization} onChange={update('customization')}/>
      <Area label="Internal notes" value={form.notes} onChange={update('notes')}/>
    </div></details>
    {problem&&<Problem message={problem}/>}
    {action.notice}
    <button className="button primary" disabled={!online||action.busy}>{action.busy?'Saving…':'Save order'}</button>
  </form>
}

function OrderSummary({order}:{order:QuickOrder}) {
  const payment=order.refunded?'Refunded':balance(order)===0&&order.delivery_status!=='cancelled'?'Paid':order.paid?'Part paid':'Unpaid'
  return <>
    <div className="quick-order-heading"><div><h3>{order.customer}</h3><p>{order.items}</p></div>
      <div className="quick-states"><span>{labels[orderStatus(order)]}</span><span>{payment}</span></div>
    </div>
    <p className="quick-order-id">{order.id} · {timestamp(order.created_at)}</p>
    <dl className="quick-facts">
      <div><dt>Agreed total</dt><dd>{inr(order.total)}</dd></div>
      <div><dt>Payments received</dt><dd>{inr(order.paid)}</dd></div>
      <div><dt>Outstanding</dt><dd>{inr(balance(order))}</dd></div>
    </dl>
    {order.costing_pending===1&&<p>Profitability pending costing</p>}
  </>
}

type Payment = {id:string;method:Method;amount_paise:number;created_at:string}

function PaymentHistory({path,revision}:{path:string;revision:number}) {
  const history=useResource<Payment[]>(path+'payments',revision)
  return history.error?<Problem message={history.error} retry={history.retry}/>:history.data?
    history.data.length?<ul className="quick-history">{history.data.map(payment=><li key={payment.id}>
      <span>{timestamp(payment.created_at)} · {paymentLabels[payment.method]}</span><strong>{inr(payment.amount_paise)}</strong></li>)}</ul>:<p>No payments recorded.</p>
    :<p>Loading payment history…</p>
}

function OrderActions({order,refresh,online}:{order:QuickOrder;refresh:()=>void;online:boolean}) {
  const action=useAction(refresh)
  const [status,setStatus]=useState(orderStatus(order))
  const [amount,setAmount]=useState('')
  const [method,setMethod]=useState('')
  const [paymentId,setPaymentId]=useState(()=>crypto.randomUUID())
  const [history,setHistory]=useState(false)
  const [edit,setEdit]=useState({customization:order.customization,notes:order.notes,deliveryOn:order.delivery_on,
    total:String(order.total/100),customCost:''})
  const path='orders/'+order.id+'/'
  const outstanding=balance(order)
  const closed=!!order.sale_id||order.delivery_status==='cancelled'
  const field=(key:keyof typeof edit)=>(value:string)=>setEdit(previous=>({...previous,[key]:value}))
  const disabled=!online||action.busy
  return <>
    <OrderContact order={order}/>
    <details onToggle={event=>setHistory(event.currentTarget.open)}><summary>Payment history</summary>
      {history&&<PaymentHistory path={path} revision={order.paid}/>}
      {order.refunded>0&&<p>Advance refunded {inr(order.refunded)}</p>}
    </details>
    {!closed&&<>
      <form className="stack" onSubmit={event=>{
        event.preventDefault()
        const production=['pending','in_progress','ready'].includes(status)?status:order.production_status
        const delivery=['delivered','cancelled'].includes(status)?status:'pending'
        void action.run(()=>api(path+'status',{production,delivery}),'Status saved.')
      }}>
        <Select label="Order status" value={status} onChange={value=>setStatus(value as Status)}>
          {Object.entries(labels).map(([value,label])=><option key={value} value={value} disabled={value==='cancelled'&&order.paid>0}>{label}</option>)}
        </Select>
        {order.paid>0&&<small>To refund and cancel, open <a href="/#orders">Business Manager orders</a>.</small>}
        <button className="button secondary" disabled={disabled||status===orderStatus(order)}>Save status</button>
      </form>
      {outstanding>0&&<details><summary>Record payment</summary>
        <form className="stack" onSubmit={async event=>{
          event.preventDefault()
          if(await action.run(async()=>{
            const payment=paise(amount)
            if(!method||payment<=0||payment>outstanding)throw new Error('Choose a method and enter a payment within the balance.')
            await api(path+'payment',{id:paymentId,method,amount:payment})
          },'Payment recorded.')) {setAmount('');setPaymentId(crypto.randomUUID())}
        }}>
          <Field label="Payment amount (₹)" value={amount} onChange={setAmount} type="number" inputMode="decimal" min={0.01} step={0.01} required/>
          <button type="button" className="button secondary" onClick={()=>setAmount(String(outstanding/100))}>Use full balance</button>
          <PaymentMethod value={method} change={setMethod}/>
          <button className="button primary" disabled={disabled}>Save payment</button>
        </form>
      </details>}
      <details><summary>Edit order</summary>
        <form className="stack" onSubmit={event=>{
          event.preventDefault()
          const {customCost,total,...details}=edit
          void action.run(()=>api(path+'edit',{...details,total:paise(total)===order.total?undefined:paise(total),
            customCost:customCost.trim()?paise(customCost):undefined}), 'Order details saved.')
        }}>
          <Field label="Full agreed order price (₹)" value={edit.total} onChange={field('total')} type="number" inputMode="decimal" min={0.01} step={0.01} required/>
          <Field label="Expected delivery date" value={edit.deliveryOn} onChange={field('deliveryOn')} type="date"/>
          <Field label="Colour or customisation" value={edit.customization} onChange={field('customization')}/>
          <Area label="Internal notes" value={edit.notes} onChange={field('notes')}/>
          {order.custom_cost_pending===1&&<Field label="Verified custom unit cost (₹)" value={edit.customCost} onChange={field('customCost')} type="number" inputMode="decimal" step={0.01}/>}
          <button className="button secondary" disabled={disabled}>Save order edits</button>
        </form>
        {order.costing_pending===1&&order.custom_cost_pending===0&&
          <button type="button" className="button secondary" disabled={disabled} onClick={()=>void action.run(()=>api(path+'edit',{
            customization:order.customization,notes:order.notes,deliveryOn:order.delivery_on,applyCatalogueCost:true,
          }),'Catalogue costing applied.')}>Apply saved catalogue costing</button>}
      </details>
      {order.delivery_status==='delivered'&&outstanding===0&&order.costing_pending===0&&
        <button className="button primary" disabled={disabled} onClick={()=>void action.run(()=>api(path+'fulfil',{}),'Sale recorded.')}>Convert to sale</button>}
    </>}
    {order.sale_id&&<p>Converted to sale</p>}
    {action.notice}
  </>
}

export function QuickOrders({revision,refresh,online}:{revision:number;refresh:()=>void;online:boolean}) {
  const [search,setSearch]=useState('')
  const [term,setTerm]=useState('')
  useEffect(()=>{
    const timer=setTimeout(()=>setTerm(search.trim()),180)
    return ()=>clearTimeout(timer)
  },[search])
  const [expanded,setExpanded]=useState('')
  const page=usePage<QuickOrder>('orders',revision,{search:/^\+?[\d\s()-]+$/.test(term)?term.replace(/[\s()-]/g,''):term})
  return <div className="stack">
    <Field label="Search orders" placeholder="Customer, phone, product or order ID" value={search} onChange={setSearch}/>
    {page.error?<Problem message={page.error} retry={page.retry}/>:
      page.data?.rows.length?page.data.rows.map(order=><article key={order.id} className="quick-card stack">
        <OrderSummary order={order}/>
        <button className="button secondary" aria-expanded={expanded===order.id} onClick={()=>setExpanded(expanded===order.id?'':order.id)}>
          {expanded===order.id?'Close order details':'Manage order'}
        </button>
        {expanded===order.id&&<OrderActions key={order.id+order.production_status+order.delivery_status} order={order} refresh={refresh} online={online}/>}
      </article>):<p role="status">{page.data?'No orders found.':'Loading orders…'}</p>}
    <PageControls {...page}/>
  </div>
}
