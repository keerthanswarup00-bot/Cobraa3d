import { PageControls,usePage } from './pagination.tsx'
import { useState, type FormEvent } from 'react'
import { Archive, BarChart3, CalendarDays, Download, Package, Plus, Settings2 } from 'lucide-react'
import { NetProfitLabel } from './profit-label.tsx'
import { type Product } from './catalogue.tsx'
import { inr, type Settings } from './costing.ts'
import { EventSelect, type StallEvent, VariantSelect } from './trading.tsx'
import { api, Empty, Field, indiaDate, paise, Panel, Problem, Select, Table, timestamp, useAction, useResource } from './ui.tsx'

type Stock = {variant_id:string;product:string;sku:string;variant:string;physical:number;reserved:number;available:number}
type Movement = {id:string;product:string;kind:string;notes:string;physical_delta:number;reserved_delta:number;created_at:string;actor:string}
export function Inventory({products,revision,refresh}:{products:Product[];revision:number;refresh:()=>void}) {
  const stock = useResource<Stock[]>('inventory',revision)
  const movements = usePage<Movement>('movements',revision)
  const [variant,setVariant] = useState('')
  const [kind,setKind] = useState('adjustment')
  const [quantity,setQuantity] = useState('')
  const [notes,setNotes] = useState('')
  const [id,setId] = useState(()=>crypto.randomUUID())
  const action = useAction(refresh)
  async function submit(event:FormEvent) {
    event.preventDefault()
    const delta = kind==='damage' ? -Number(quantity) : Number(quantity)
    if (await action.run(()=>api('inventory',{id,variant,kind,delta,notes}), 'Stock movement recorded.')) {
      setId(crypto.randomUUID());setQuantity('');setNotes('')
    }
  }
  return <div className="stack">
    <Panel title="Record a stock movement" icon={<Package size={19}/>} action={<a className="button secondary compact" href="#filament">Record production</a>}>
      <form className="stack" onSubmit={event=>void submit(event)}>
        <div className="fields cols-3">
          <VariantSelect products={products} value={variant} onChange={setVariant}/>
          <Select label="Movement type" value={kind} onChange={setKind}><option value="damage">Damaged stock</option><option value="return">Customer return</option><option value="adjustment">Stock adjustment (+/−)</option></Select>
          <Field label="Quantity" value={quantity} onChange={setQuantity} type="number" min={kind==='adjustment'?-100000:1} step={1} required/>
          <Field label="Reason or batch note" value={notes} onChange={setNotes} required/>
        </div>
        {action.notice}
        <button className="button primary self-start" disabled={!variant||action.busy}><Plus size={18}/> Record movement</button>
      </form>
    </Panel>
    <Panel title="Stock on hand">
      {stock.error ? <Problem message={stock.error} retry={stock.retry}/> : stock.data?.length ? <Table headers={['Product','Variant','Physical','Reserved','Available']}>{stock.data.map(row=><tr key={row.variant_id}><td><strong>{row.product}</strong><small>{row.sku}</small></td><td>{row.variant}</td><td>{row.physical}</td><td>{row.reserved}</td><td><strong>{row.available}</strong>{row.available<0 && <small>Stock needs review</small>}</td></tr>)}</Table> : <Empty>{stock.data?'No product variants in stock.':'Loading stock…'}</Empty>}
    </Panel>
    <Panel title="Recent stock movements">
      {movements.error ? <Problem message={movements.error} retry={movements.retry}/> : movements.data?.rows.length ? <Table headers={['Date','Product','Movement','Physical','Reserved','Reason','Recorded by']}>
        {movements.data.rows.map(row=><tr key={row.id}><td>{timestamp(row.created_at)}</td><td>{row.product}</td><td className="capitalize">{row.kind}</td><td>{row.physical_delta}</td><td>{row.reserved_delta}</td><td>{row.notes||'—'}</td><td>{row.actor}</td></tr>)}
      </Table> : <Empty>{movements.data?'No inventory movements yet.':'Loading movements…'}</Empty>}
      <PageControls {...movements}/>
    </Panel>
  </div>
}

const newEvent = () => ({name:'',venue:'',starts:indiaDate(),ends:indiaDate(),rent:'',transport:'',miscellaneous:''})
type Expense = {id:string;category:string;event_id:string|null;amount_paise:number;incurred_on:string;notes:string}
export function Events({events,products,revision,refresh}:{events:StallEvent[];products:Product[];revision:number;refresh:()=>void}) {
  const [form,setForm] = useState(newEvent)
  const [expense,setExpense] = useState({event:'',category:'',amount:'',incurredOn:indiaDate(),notes:''})
  const [closing,setClosing] = useState('')
  const update = (key:keyof typeof form)=>(value:string)=>setForm(current=>({...current,[key]:value}))
  const updateExpense = (key:keyof typeof expense)=>(value:string)=>setExpense(current=>({...current,[key]:value}))
  const expenses = usePage<Expense>('expenses',revision)
  const variantsById = new Map(products.flatMap(product=>product.variants.map(variant=>[variant.id,product.name+' · '+variant.name])))
  const eventNames = new Map(events.map(event=>[event.id,event.name]))
  const action = useAction(refresh)
  const expenseAction = useAction(refresh)
  const closeAction = useAction(refresh)
  return <div className="stack">
    <Panel title="Create a stall event" icon={<CalendarDays size={19}/>}>
      <form className="stack" onSubmit={async event=>{
        event.preventDefault()
        if (await action.run(()=>api('events',{...form,rent:paise(form.rent),transport:paise(form.transport),miscellaneous:paise(form.miscellaneous)}),'Stall event created. Opening stock captured.')) setForm(newEvent())
      }}>
        <div className="fields cols-3">
          <Field label="Event name" value={form.name} onChange={update('name')} required/>
          <Field label="Venue" value={form.venue} onChange={update('venue')} required/>
          <Field label="Opening date" value={form.starts} onChange={update('starts')} type="date" required/>
          <Field label="Closing date" value={form.ends} onChange={update('ends')} type="date" required/>
          <Field label="Stall rent" value={form.rent} onChange={update('rent')} type="number" prefix="₹"/>
          <Field label="Transportation" value={form.transport} onChange={update('transport')} type="number" prefix="₹"/>
          <Field label="Miscellaneous expenses" value={form.miscellaneous} onChange={update('miscellaneous')} type="number" prefix="₹"/>
        </div>{action.notice}<button className="button primary self-start" disabled={action.busy}><Plus size={18}/> Create event</button>
      </form>
    </Panel>
    <Panel title="Stall performance">
      {closeAction.notice}
      {events.length ? <div className="record-list">{events.map(event=>{
        const payments = Object.entries(JSON.parse(event.payments) as Record<string,number>)
        return <article className="record stack" key={event.id}>
          <div className="row-heading"><div><h3>{event.name}</h3><p>{event.venue} · {event.starts_on} to {event.ends_on}</p></div><span className="badge">{event.closing_stock===null?'Open':'Closed'}</span></div>
          <div className="facts"><span>Revenue <strong>{inr(event.revenue)}</strong></span><span>Units sold <strong>{event.units}</strong></span><span>Pre-orders <strong>{event.orders}</strong></span><span>COGS <strong>{inr(event.cogs)}</strong></span><span>Expenses <strong>{inr(event.expenses)}</strong></span><span>Event contribution <strong>{inr(event.revenue-event.cogs-event.expenses)}</strong></span></div>
          <p>Payments {payments.length ? payments.map(([method,amount])=>method.toUpperCase()+' '+inr(amount)).join(' · ') : '—'}</p>
          <details><summary>Opening and closing stock snapshots</summary><StockSnapshots event={event} names={variantsById}/></details>
          {event.closing_stock===null ? closing===event.id ? <div className="actions"><button className="button primary compact" disabled={closeAction.busy} onClick={async()=>{
            if (await closeAction.run(()=>api('events/'+event.id+'/close',{}),'Event closed. Closing stock captured.')) setClosing('')
          }}>Confirm and capture closing stock</button><button className="button secondary compact" onClick={()=>setClosing('')}>Cancel</button></div> :
            <button className="button secondary compact self-start" onClick={()=>setClosing(event.id)}>Close event</button> : null}
        </article>
      })}</div> : <Empty>No stall events have been created.</Empty>}
    </Panel>
    <Panel title="Expenses">
      <form className="stack" onSubmit={async event=>{
        event.preventDefault()
        if (await expenseAction.run(()=>api('expenses',{...expense,event:expense.event||null,amount:paise(expense.amount)}),'Expense recorded.')) setExpense(current=>({...current,category:'',amount:'',notes:''}))
      }}>
        <div className="fields cols-3">
          <Field label="Expense category" value={expense.category} onChange={updateExpense('category')} required/>
          <Field label="Amount" value={expense.amount} onChange={updateExpense('amount')} type="number" min={0.01} prefix="₹" required/>
          <Field label="Expense date" value={expense.incurredOn} onChange={updateExpense('incurredOn')} type="date" required/>
          <EventSelect events={events} value={expense.event} onChange={updateExpense('event')}/>
          <Field label="Expense notes" value={expense.notes} onChange={updateExpense('notes')}/>
        </div>
        {expenseAction.notice}<button className="button primary self-start" disabled={expenseAction.busy}><Plus size={18}/> Add expense</button>
      </form>
      {expenses.error ? <Problem message={expenses.error} retry={expenses.retry}/> : expenses.data?.rows.length ? <Table headers={['Date','Category','Event','Amount','Notes']}>{expenses.data.rows.map(row=><tr key={row.id}>
        <td>{row.incurred_on}</td><td className="capitalize">{row.category}</td><td>{row.event_id?eventNames.get(row.event_id):'—'}</td><td>{inr(row.amount_paise)}</td><td>{row.notes||'—'}</td>
      </tr>)}</Table> : <Empty>{expenses.data?'No expenses recorded.':'Loading expenses…'}</Empty>}
      <PageControls {...expenses}/>
    </Panel>
  </div>
}

function StockSnapshots({event,names}:{event:StallEvent;names:Map<string,string>}) {
  const opening = JSON.parse(event.opening_stock) as Record<string,number>
  const closing = event.closing_stock ? JSON.parse(event.closing_stock) as Record<string,number> : {}
  const ids = [...new Set([...Object.keys(opening),...Object.keys(closing)])]
  return ids.length ? <Table headers={['Variant','Opening','Closing']}>{ids.map(id=><tr key={id}><td>{names.get(id)??id}</td><td>{opening[id]??0}</td><td>{event.closing_stock ? closing[id]??0 : '—'}</td></tr>)}</Table> : <Empty>No stock in either snapshot.</Empty>
}

type Report = {revenue:number;gross:number|null;net:number|null;filament_losses:number;unknown_cost:number;expenses:number;units:number;pending:number;outstanding:number;cogs:number;
  sales:number;stock_needs_review:number;best:{name:string;units:number;revenue:number}[];events:{id:string;name:string;revenue:number;transactions:number}[]}
const periods = ['daily','weekly','monthly','yearly','custom'] as const
type Period = typeof periods[number]
function firstDay(period:PresetPeriod,today:string) {
  if (period==='yearly') return today.slice(0,4)+'-01-01'
  if (period==='monthly') return today.slice(0,7)+'-01'
  if (period==='weekly') {
    const date = new Date(today+'T00:00:00Z')
    date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7)
    return date.toISOString().slice(0,10)
  }
  return today
}
type PresetPeriod = Exclude<Period,'custom'>
export function Dashboard({revision}:{revision:number}) {
  const today = indiaDate()
  const [period,setPeriod] = useState<Period>('monthly')
  const [from,setFrom] = useState(firstDay('monthly',today))
  const [to,setTo] = useState(today)
  const start = period==='custom'?from:firstDay(period,today)
  const end = period==='custom'?to:today
  const {data,error,retry}=useResource<Report>('report?'+new URLSearchParams({from:start,to:end}),revision)
  const metrics = data ? [
    ['Revenue',inr(data.revenue)],['Gross profit',data.gross===null?'Unavailable':inr(data.gross)],['Net operating profit',data.net===null?'Unavailable':inr(data.net)],['Expenses',inr(data.expenses)],
    ['Products with stock needing review',data.stock_needs_review.toLocaleString('en-IN')],['Units sold',data.units.toLocaleString('en-IN')],['Pending pre-orders',data.pending.toLocaleString('en-IN')],['Outstanding balances',inr(data.outstanding)],[data.unknown_cost?'Known cost of goods sold':'Cost of goods sold',inr(data.cogs)],['Filament losses and corrections',inr(data.filament_losses)],
  ] : []
  return <div className="stack">
    <SheetDashboard revision={revision}/>
    <Panel title="Reporting period" icon={<BarChart3 size={19}/>}>
      <div className="actions">{periods.map(value=><button className={'button compact capitalize '+(value===period?'primary':'secondary')} aria-pressed={value===period} key={value} onClick={()=>setPeriod(value)}>{value}</button>)}</div>
      {period==='custom'?<div className="fields cols-2"><Field label="From" value={from} onChange={setFrom} type="date"/><Field label="Through" value={to} onChange={setTo} type="date"/></div>:<p className="muted">{start} to {end} · Asia/Kolkata</p>}
    </Panel>
    {error ? <Problem message={error} retry={retry}/> : data ? <>
      {data.unknown_cost?<p className="notice">{data.unknown_cost} approved historical sales have unknown costs. Profit is unavailable for this period.</p>:null}
      <div className="metric-grid">{metrics.map(([label,value],index)=><article className={'metric '+(index===0?'highlight':'')} key={label}><span>{label==='Net operating profit'?<NetProfitLabel/>:label}</span><strong>{value}</strong></article>)}</div>
      <div className="fields cols-2">
        <Panel title="Best-selling products">{data.best.length ? <Table headers={['Product','Units','Revenue']}>{data.best.map((item,index)=><tr key={item.name+index}><td>{item.name}</td><td>{item.units}</td><td>{inr(item.revenue)}</td></tr>)}</Table>:<Empty>No completed sales in this period.</Empty>}</Panel>
        <Panel title="Stall performance">{data.events.length ? <Table headers={['Event','Transactions','Revenue']}>{data.events.map(event=><tr key={event.id}><td>{event.name}</td><td>{event.transactions}</td><td>{inr(event.revenue)}</td></tr>)}</Table>:<Empty>No stall events in this period.</Empty>}</Panel>
      </div>
    </> : <p className="muted" role="status">Loading report…</p>}
  </div>
}

type SheetDashboardData = {
  importedAt:string
  totals:{sales:number;units:number;revenue:number;expenses:number}
  months:{month:string;sales:number;units:number;revenue:number;expenses:number}[]
  products:{name:string;units:number;revenue:number}[]
  investment:number;monthOnlySales:number;expensesWithoutAmount:number;flaggedFilament:number
}

function SheetDashboard({revision}:{revision:number}) {
  const {data,error,retry}=useResource<SheetDashboardData|null>('sheet-dashboard',revision)
  if(error) return <Problem message={error} retry={retry}/>
  if(!data) return null
  const totals=data.totals
  const metrics=[
    ['Sheet revenue',inr(totals.revenue)],['Sales rows',totals.sales.toLocaleString('en-IN')],
    ['Units sold',totals.units.toLocaleString('en-IN')],['Logged expenses',inr(totals.expenses)],
    ['Initial investment',inr(data.investment)],
  ]
  return <Panel title="Imported Google Sheets history" description={'Business & Finance Tracker · Updated '+timestamp(data.importedAt)}>
    <div className="metric-grid">{metrics.map(([label,value])=><article className={'metric '+(label==='Sheet revenue'?'highlight':'')} key={label}><span>{label}</span><strong>{value}</strong></article>)}</div>
    <Table headers={['Sheet month','Sales rows','Units','Revenue','Logged expenses']}>
      {data.months.map(row=><tr key={row.month}><td>{row.month}</td><td>{row.sales}</td><td>{row.units}</td><td>{inr(row.revenue)}</td><td>{inr(row.expenses)}</td></tr>)}
    </Table>
    <details><summary>Product sales from the workbook</summary><Table headers={['Product','Units','Revenue']}>
      {data.products.map(row=><tr key={row.name}><td>{row.name}</td><td>{row.units}</td><td>{inr(row.revenue)}</td></tr>)}
    </Table></details>
    <p className="muted">{data.monthOnlySales} sales rows have a month only. {data.expensesWithoutAmount} expense rows have no amount. {inr(data.flaggedFilament)} of the logged expenses is flagged in the sheet as a possible overlap with investment.</p>
  </Panel>
}

export function Preferences({settings,admin,refresh}:{settings:Settings;admin:boolean;refresh:()=>void}) {
  const [form,setForm] = useState(settings)
  const [file,setFile] = useState<File>()
  const [confirm,setConfirm] = useState('')
  const [restoreProgress,setRestoreProgress] = useState('')
  const settingsAction = useAction(refresh)
  const restoreAction = useAction(refresh)
  const financial = (key:'purchase'|'filamentRate'|'electricityRate'|'maintenance'|'packaging'|'rounding',label:string) =>
    <Field label={label} value={form[key]/100} type="number" prefix="₹" onChange={value=>setForm(current=>({...current,[key]:paise(value)}))}/>
  return <div className="stack">
    <Panel title="Costing defaults" icon={<Settings2 size={19}/>}>
      <form className="stack" onSubmit={event=>{event.preventDefault();void settingsAction.run(()=>api('settings',form),'Costing defaults saved.')}}>
        <fieldset className="fields cols-3" disabled={!admin||settingsAction.busy}>
          <Field label="Printer" value={form.printer} onChange={printer=>setForm(current=>({...current,printer}))} required/>
          {financial('purchase','Purchase price')}
          <Field label="Printer lifespan" value={form.lifespan} onChange={value=>setForm(current=>({...current,lifespan:Number(value)}))} type="number" suffix="hr"/>
          <Field label="Default material" value={form.material} onChange={material=>setForm(current=>({...current,material}))} required/>
          {financial('filamentRate','Filament rate per gram')}
          <Field label="Average power" value={form.powerWatts} onChange={value=>setForm(current=>({...current,powerWatts:Number(value)}))} type="number" suffix="W"/>
          {financial('electricityRate','Electricity per kWh')}{financial('maintenance','Maintenance per hour')}{financial('packaging','Packaging per unit')}
          <Field label="Default labour duration" value={form.labourHours} onChange={value=>setForm(current=>({...current,labourHours:Number(value)}))} type="number" suffix="hr"/>
          <Field label="Recommended gross margin" value={form.margin} onChange={value=>setForm(current=>({...current,margin:Number(value)}))} type="number" suffix="%"/>
          {financial('rounding','Price rounding increment')}
        </fieldset>
        {settingsAction.notice}{admin?<button className="button primary self-start" disabled={settingsAction.busy}>Save settings</button>:<p className="muted">An administrator can edit these defaults.</p>}
      </form>
    </Panel>
    {admin?<Panel title="Exports & backup" icon={<Archive size={19}/>}>
      <Table headers={['Records','CSV','Excel']}>{['products','sales','refunds','orders','inventory','expenses','events','filament','production','finance'].map(name=><tr key={name}><td className="capitalize">{name}</td>
        <td><a className="button secondary compact" aria-label={name+' CSV'} href={'/api/export/'+name+'/csv'}><Download size={15}/> CSV</a></td>
        <td><a className="button secondary compact" aria-label={name+' Excel'} href={'/api/export/'+name+'/xlsx'}><Download size={15}/> Excel</a></td></tr>)}</Table>
      <a className="button secondary self-start" href="/api/backup"><Download size={17}/> Download full backup</a>
      <details><summary>Restore from a backup</summary><form className="stack restore" onSubmit={async event=>{
        event.preventDefault()
        if (!file||confirm!=='RESTORE') return
        setRestoreProgress('Reading backup…')
        if (await restoreAction.run(async()=>{
          const content=await file.text()
          if(!content) throw new Error('The backup file is empty.')
          const {id}=await api<{id:string}>('restore',{})
          const chunkSize=48_000
          const chunks=Math.ceil(content.length/chunkSize)
          for(let sequence=0;sequence<chunks;sequence++) {
            await api('restore/'+id+'/chunk',{sequence,content:content.slice(sequence*chunkSize,(sequence+1)*chunkSize)})
            setRestoreProgress('Uploaded '+(sequence+1)+' of '+chunks+' chunks.')
          }
          setRestoreProgress('Validating and applying the backup…')
          await api('restore/'+id+'/finish',{chunks})
        },'Backup restored.')) {
          setConfirm('');setFile(undefined)
        }
        setRestoreProgress('')
      }}><p>Restoring replaces all current business records. Download a backup first and pause sales until the restore completes.</p>
        <label className="field"><span>Backup JSON</span><input type="file" accept=".json,application/json" onChange={event=>setFile(event.target.files?.[0])}/></label>
        <Field label="Type RESTORE to confirm" value={confirm} onChange={setConfirm} required/>
        {restoreProgress&&<p role="status">{restoreProgress}</p>}
        {restoreAction.notice}<button className="button primary self-start" disabled={!file||confirm!=='RESTORE'||restoreAction.busy}>Replace records from backup</button>
      </form></details>
    </Panel>:null}
  </div>
}
