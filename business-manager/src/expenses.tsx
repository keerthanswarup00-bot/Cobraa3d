import { PageControls,usePage } from './pagination.tsx'
import { useState } from 'react'
import { CalendarClock, Download, Receipt, Upload } from 'lucide-react'
import { type Product } from './catalogue.tsx'
import { inr } from './costing.ts'
import { SpoolSelect,type Batch,type Spool } from './filament.tsx'
import { EventSelect, type StallEvent } from './trading.tsx'
import { api, Area, Empty, Field, indiaDate, paise, Panel, Problem, Select, Table, useAction, useResource } from './ui.tsx'

type Expense={id:string;version:number;description:string;category:string;supplier:string;amount_paise:number;gstin:string;gst_paise:number;
  gst_recoverable:number;incurred_on:string;paid_on:string|null;payment_method:string;invoice:string;classification:string;
  event_id:string|null;product_id:string|null;batch_id:string|null;spool_id:string|null;notes:string;receipts:number;rule_id:string|null}
type Rule={id:string;template:string;starts_on:string;ends_on:string|null;frequency:string;active:number}
const expenseForm=()=>({description:'',category:'',supplier:'',amount:'',gstin:'',gst:'',incurredOn:indiaDate(),paidOn:indiaDate(),
  method:'unspecified',invoice:'',classification:'operating',event:'',product:'',batch:'',spool:'',notes:''})
type Form=ReturnType<typeof expenseForm>
const recurring=()=>({frequency:'monthly',starts:indiaDate(),ends:''})

function ExpenseEntry({edit,events,products,batches,spools,refresh,done}:{
  edit?:Expense;events:StallEvent[];products:Product[];batches:Batch[];spools:Spool[];refresh:()=>void;done:()=>void
}) {
  const [form,setForm]=useState<Form>(()=>edit?{
    description:edit.description,category:edit.category,supplier:edit.supplier,amount:String(edit.amount_paise/100),
    gstin:edit.gstin,gst:String(edit.gst_paise/100),incurredOn:edit.incurred_on,paidOn:edit.paid_on??'',
    method:edit.payment_method,invoice:edit.invoice,classification:edit.classification,event:edit.event_id??'',
    product:edit.product_id??'',batch:edit.batch_id??'',spool:edit.spool_id??'',notes:edit.notes,
  }:expenseForm())
  const [recoverable,setRecoverable]=useState(Boolean(edit?.gst_recoverable))
  const [schedule,setSchedule]=useState(false)
  const [repeat,setRepeat]=useState(recurring)
  const action=useAction(refresh)
  const set=(key:keyof Form)=>(value:string)=>setForm(current=>({...current,[key]:value}))
  const setRepeatField=(key:keyof typeof repeat)=>(value:string)=>setRepeat(current=>({...current,[key]:value}))
  return <Panel title={edit?'Edit expense':'Record an expense'} icon={<Receipt size={19}/>}>
    <form className="stack" onSubmit={async event=>{
      event.preventDefault()
      const expense={...form,amount:paise(form.amount),gst:paise(form.gst),recoverable,paidOn:form.paidOn||null,
        event:form.event||null,product:form.product||null,batch:form.batch||null,spool:form.classification==='inventory'?form.spool||null:null}
      const saved=await action.run(()=>schedule
        ?api('expense-rules',{...repeat,ends:repeat.ends||null,expense:{...expense,incurredOn:repeat.starts,paidOn:null}})
        :api('expenses',{...expense,id:edit?.id,version:edit?.version??0}),
        schedule?'Recurring expense rule created.':edit?'Expense updated.':'Expense recorded.')
      if(saved){setForm(expenseForm());setRecoverable(false);setSchedule(false);setRepeat(recurring());done()}
    }}>
      <div className="fields cols-3">
        <Field label="Description" value={form.description} onChange={set('description')} required/>
        <Field label="Expense category" value={form.category} onChange={set('category')} required/>
        <Field label="Supplier" value={form.supplier} onChange={set('supplier')}/>
        <Field label="Gross amount" type="number" value={form.amount} onChange={set('amount')} prefix="₹" min={.01} required/>
        <Field label="GST included" type="number" value={form.gst} onChange={set('gst')} prefix="₹"/>
        <Field label="Supplier GSTIN" value={form.gstin} onChange={set('gstin')}/>
        {!schedule?<>
          <Field label="Expense date" type="date" value={form.incurredOn} onChange={value=>setForm(current=>({...current,incurredOn:value,
            paidOn:current.paidOn===current.incurredOn?value:current.paidOn}))} required/>
          <Field label="Payment date (blank if unpaid)" type="date" value={form.paidOn} onChange={set('paidOn')}/>
        </>:null}
        <Select label="Payment method" value={form.method} onChange={set('method')}>
          <option value="unspecified">Unspecified</option><option value="upi">UPI</option><option value="cash">Cash</option>
          <option value="card">Card</option><option value="bank">Bank transfer</option><option value="other">Other</option>
        </Select>
        {!schedule?<Field label="Invoice number" value={form.invoice} onChange={set('invoice')}/>:null}
        <Select label="Classification" value={form.classification} onChange={set('classification')}>
          <option value="operating">Operating expense</option><option value="production">Already included in production costing</option><option value="capital">Equipment or capital purchase</option>{!schedule?<option value="inventory">Receipt for an existing spool purchase</option>:null}
        </Select>
        {form.classification==='inventory'?<SpoolSelect spools={spools} label="Related spool purchase" value={form.spool} onChange={set('spool')}/>:null}
        <EventSelect events={events} value={form.event} onChange={set('event')}/>
        <Select label="Related product" value={form.product} onChange={set('product')}>
          <option value="">None</option>{products.map(product=><option key={product.id} value={product.id}>{product.name} · {product.sku}</option>)}
        </Select>
        <Select label="Related batch" value={form.batch} onChange={set('batch')}>
          <option value="">None</option>{batches.map(batch=><option value={batch.id} key={batch.id}>{batch.product} · {batch.variant} · {batch.id.slice(0,8)}</option>)}
        </Select>
        <label className="check align-end"><input type="checkbox" checked={recoverable} onChange={event=>setRecoverable(event.target.checked)}/> Recoverable input GST</label>
      </div>
      <Area label="Expense notes" value={form.notes} onChange={set('notes')}/>
      {!edit&&form.classification!=='inventory'?<label className="check"><input type="checkbox" checked={schedule} onChange={event=>setSchedule(event.target.checked)}/> Repeat this expense</label>:null}
      {schedule?<div className="fields cols-3">
        <Select label="Frequency" value={repeat.frequency} onChange={setRepeatField('frequency')}><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option></Select>
        <Field label="First occurrence" type="date" value={repeat.starts} onChange={setRepeatField('starts')} required/>
        <Field label="End date (optional)" type="date" value={repeat.ends} onChange={setRepeatField('ends')}/>
      </div>:null}
      {action.notice}
      <div className="actions"><button className="button primary" disabled={action.busy}>{schedule?'Save recurrence':edit?'Save changes':'Add expense'}</button>
        {edit?<button type="button" className="button secondary" onClick={done}>Cancel</button>:null}</div>
    </form>
  </Panel>
}

function ExpenseReceipts({expense,revision,refresh}:{expense:Expense;revision:number;refresh:()=>void}) {
  const entries=useResource<{id:string;name:string}[]>('expenses/'+expense.id+'/receipts',revision)
  const [file,setFile]=useState<File>()
  const action=useAction(refresh)
  return <div className="record stack">
    {entries.error?<Problem message={entries.error} retry={entries.retry}/>:entries.data?.map(item=><a className="button secondary self-start" key={item.id} href={'/api/receipts/'+item.id}><Download size={16}/>{item.name}</a>)}
    <form className="stack" onSubmit={async event=>{
      event.preventDefault()
      if(!file)return
      const form=event.currentTarget
      if(await action.run(async()=>{
        if(file.size>750000) throw new Error('Choose a receipt of 750 KB or less.')
        let text=''
        for(const byte of new Uint8Array(await file.arrayBuffer())) text+=String.fromCharCode(byte)
        await api('expenses/'+expense.id+'/receipts',{name:file.name,mime:file.type,content:btoa(text)})
      },'Receipt attached.')){setFile(undefined);form.reset()}
    }}>
      <label className="field"><span>Receipt file, up to 750 KB</span><input type="file" accept="application/pdf,image/jpeg,image/png,image/webp"
        onChange={event=>setFile(event.target.files?.[0])}/></label>
      {action.notice}
      <button className="button secondary self-start" disabled={!file||action.busy}><Upload size={16}/> Upload receipt</button>
    </form>
  </div>
}

export function Expenses({events,products,revision,refresh,admin,spools}:{
  events:StallEvent[];products:Product[];revision:number;refresh:()=>void;admin:boolean;spools:Spool[]
}) {
  const rules=useResource<Rule[]>('expense-rules',revision)
  const batches=useResource<Batch[]>('production',revision)
  const [edit,setEdit]=useState<Expense>()
  const [receipt,setReceipt]=useState('')
  const [search,setSearch]=useState('')
  const [category,setCategory]=useState('')
  const [classification,setClassification]=useState('')
  const [month,setMonth]=useState('')
  const action=useAction(refresh)
  const expenses=usePage<Expense,{groups:{category:string;total:number}[];categories:string[]}>('expenses',revision,{search,category,classification,month})
  const visible=expenses.data?.rows??[]
  const grouped=expenses.data?.groups??[]
  return <div className="stack">
    <ExpenseEntry key={edit?.id??'new'} edit={edit} events={events} products={products} batches={batches.data??[]} spools={spools} refresh={refresh} done={()=>setEdit(undefined)}/>
    <Panel title="Expense register" action={admin?<div className="actions">
      <a className="button secondary compact" href="/api/export/expenses/csv">CSV</a>
      <a className="button secondary compact" href="/api/export/expenses/xlsx">Excel</a></div>:null}>
      <div className="fields cols-3">
        <Field label="Search expenses" value={search} onChange={setSearch} placeholder="Description, supplier, invoice or note"/>
        <Select label="Filter by category" value={category} onChange={setCategory}><option value="">All categories</option>
          {expenses.data?.categories.map(value=><option key={value}>{value}</option>)}</Select>
        <Select label="Filter by classification" value={classification} onChange={setClassification}>
          <option value="">All classifications</option><option value="operating">Operating</option><option value="production">Production</option><option value="capital">Capital</option><option value="inventory">Spool receipts</option>
        </Select>
        <Field label="Filter by month" value={month} onChange={setMonth} type="month"/>
      </div>
      {expenses.error?<Problem message={expenses.error} retry={expenses.retry}/>:visible.length?<div className="record-list">{visible.map(row=><article className="record stack" key={row.id}>
        <div className="row-heading"><div><h3>{row.description||row.category}</h3><p>{[row.category,row.supplier,row.incurred_on].filter(Boolean).join(' · ')}</p></div><strong>{inr(row.amount_paise)}</strong></div>
        <div className="facts"><span>Classification <strong className="capitalize">{row.classification}</strong></span><span>GST <strong>{inr(row.gst_paise)}</strong></span>
          <span>Payment <strong>{row.paid_on?row.payment_method.toUpperCase()+' · '+row.paid_on:'Unpaid'}</strong></span>{row.invoice?<span>Invoice <strong>{row.invoice}</strong></span>:null}</div>
        {row.notes?<p>{row.notes}</p>:null}
        <div className="actions"><button className="button secondary compact" onClick={()=>{setEdit(row);scrollTo({top:0})}}>Edit</button>
          <button className="button secondary compact" aria-expanded={receipt===row.id} onClick={()=>setReceipt(value=>value===row.id?'':row.id)}>Receipts ({row.receipts})</button></div>
        {receipt===row.id?<ExpenseReceipts expense={row} revision={revision} refresh={refresh}/>:null}
      </article>)}</div>:<Empty>{expenses.data?'No expenses match these filters.':'Loading expenses…'}</Empty>}
      <PageControls {...expenses}/>
      {grouped.length?<Table headers={['Category','Gross expense total (filtered)']}>{grouped.map(({category:label,total})=>
        <tr key={label}><td>{label}</td><td>{inr(total)}</td></tr>)}</Table>:null}
    </Panel>
    <Panel title="Recurring expenses" icon={<CalendarClock size={19}/>} action={<button className="button secondary compact" disabled={action.busy}
      onClick={()=>void action.run(()=>api('expense-rules/post',{}),'Due occurrences posted.')}>Post due now</button>}>
      {action.notice}
      {rules.error?<Problem message={rules.error} retry={rules.retry}/>:rules.data?.length?<Table headers={['Expense','Frequency','Starts','Ends','Schedule']}>{rules.data.map(rule=>{
        const details=JSON.parse(rule.template) as {description:string;category:string;amount:number}
        return <tr key={rule.id}><td>{details.description||details.category}<small>{inr(details.amount)}</small></td><td className="capitalize">{rule.frequency}</td>
          <td>{rule.starts_on}</td><td>{rule.ends_on??'—'}</td><td><button className="button secondary compact" disabled={action.busy}
            onClick={()=>void action.run(()=>api('expense-rules/'+rule.id+'/pause',{active:!rule.active}),rule.active?'Rule paused.':'Rule resumed.')}>
            {rule.active?'Pause':'Resume'}</button></td></tr>
      })}</Table>:<Empty>{rules.data?'No recurring expenses configured.':'Loading recurrence rules…'}</Empty>}
    </Panel>
  </div>
}
