import { useState } from 'react'
import { type Product } from './catalogue.tsx'
import { inr } from './costing.ts'
import { api, Area, Field, Panel, Problem, Select, useAction, useResource } from './ui.tsx'

const setupSteps=[
  ['business','Business and printer settings','settings'],
  ['history','Historical financial reconciliation','history'],
  ['sheets','Google Sheets configuration','integration'],
  ['filament','Opening filament inventory','filament'],
  ['costing','Product costing','catalogue'],
  ['stock','Opening finished stock','inventory'],
  ['balances','Outstanding customer balances','customers'],
  ['assets','Opening investment and assets','expenses'],
] as const
type Step={step:string;complete:number;notes:string}
export function Setup({revision,refresh}:{revision:number;refresh:()=>void}) {
  const [index,setIndex]=useState(0)
  const {data,error,retry}=useResource<Step[]>('onboarding',revision)
  const [step,title,destination]=setupSteps[index]
  if(error)return <Problem message={error} retry={retry}/>
  if(!data)return <p>Loading setup progress…</p>
  const saved=data.find(row=>row.step===step)
  return <div className="stack">
    <Panel title="Setup progress" description={data.filter(row=>row.complete).length+' of '+setupSteps.length+' steps complete'}>
      <div className="actions">{setupSteps.map(([id,name],position)=><button key={id} className="button secondary compact"
        aria-current={position===index?'step':undefined} onClick={()=>setIndex(position)}>{name}</button>)}</div>
    </Panel>
    <SetupStep key={step} step={step} title={title} destination={destination} saved={saved} refresh={refresh}
      next={index<setupSteps.length-1?()=>setIndex(index+1):undefined}/>
  </div>
}

function SetupStep({step,title,destination,saved,refresh,next}:{step:string;title:string;destination:string;saved?:Step;refresh:()=>void;next?:()=>void}) {
  const [notes,setNotes]=useState(saved?.notes??'')
  const [complete,setComplete]=useState(Boolean(saved?.complete))
  const action=useAction(refresh)
  const save=()=>api('onboarding',{step,notes,complete})
  return <Panel title={title} action={<a className="button secondary" href={'#'+destination}>Open workflow</a>}>
    <form className="stack" onSubmit={event=>{event.preventDefault();void action.run(save,'Progress saved.')}}>
      <Area label="Setup notes" value={notes} onChange={setNotes}/>
      <label className="check"><input type="checkbox" checked={complete} onChange={event=>setComplete(event.target.checked)}/> Mark complete</label>
      {action.notice}
      <div className="actions"><button className="button primary" disabled={action.busy}>Save progress</button>
      {next?<button type="button" className="button secondary" disabled={action.busy} onClick={async()=>{
        if(await action.run(save,'Progress saved.')) next()
      }}>Save and continue</button>:null}</div>
    </form>
  </Panel>
}

type HistoryRow={id:string;tab:string;source_row:number;kind:string;month:string|null;occurred_on:string|null;
  description:string;amount_paise:number|null;quantity:number|null;product_id:string|null;cogs_paise:number|null;
  classification:string;status:string;flag:string;review_note:string;duplicates:number}

export function HistoryReview({products,revision,refresh}:{products:Product[];revision:number;refresh:()=>void}) {
  const {data,error,retry}=useResource<HistoryRow[]>('history',revision)
  const [status,setStatus]=useState('pending')
  const [kind,setKind]=useState('')
  const [selected,setSelected]=useState('')
  const list=data?.filter(row=>(!status||row.status===status)&&(!kind||row.kind===kind))??[]
  const row=data?.find(item=>item.id===selected)
  return <div className="stack">
    <Panel title="Workbook reconciliation" description="Review source values, match products, and approve entries for financial reporting.">
      {error?<Problem message={error} retry={retry}/>:null}
      <div className="fields cols-2">
        <Select label="Review status" value={status} onChange={setStatus}><option value="">All</option><option value="pending">Pending</option><option value="approved">Approved</option><option value="excluded">Excluded</option></Select>
        <Select label="Record type" value={kind} onChange={setKind}><option value="">All</option><option value="sale">Sales</option><option value="expense">Expenses</option><option value="investment">Investment</option></Select>
      </div>
      <p>{list.length} records match these filters.</p>
      <Select label="Source record" value={selected} onChange={setSelected}><option value="">Choose a record</option>
        {list.map(item=><option key={item.id} value={item.id}>{item.tab} · Row {item.source_row} · {item.description}</option>)}
      </Select>
    </Panel>
    {row?<ReviewRecord key={row.id+row.status} row={row} products={products} refresh={refresh}/>:null}
  </div>
}
function ReviewRecord({row,products,refresh}:{row:HistoryRow;products:Product[];refresh:()=>void}) {
  const [month,setMonth]=useState(row.month??'')
  const [classification,setClassification]=useState(row.classification)
  const [product,setProduct]=useState(row.product_id??'')
  const [cogs,setCogs]=useState(row.cogs_paise===null?'':String(row.cogs_paise/100))
  const [notes,setNotes]=useState(row.review_note)
  const action=useAction(refresh)
  const review=(status:string)=>action.run(()=>api('history/'+encodeURIComponent(row.id)+'/review',{
    status,month:month||null,classification,product:product||null,cogs:cogs.trim()?Math.round(Number(cogs)*100):null,notes,
  }),'Review saved.')
  return <Panel title={row.description||'Source record'} description={row.tab+' · Row '+row.source_row+' · '+row.status}>
    <p>{row.amount_paise===null?'Amount missing':inr(row.amount_paise)} · {row.occurred_on??'Exact date unavailable'}{row.quantity? ' · '+row.quantity+' units':''}</p>
    {row.flag?<p className="notice">{row.flag}</p>:null}
    {row.duplicates?<p className="notice">{row.duplicates} similar source entries. Check for duplicates before approval.</p>:null}
    <a className="button secondary compact" target="_blank" rel="noreferrer" href={'/api/history/raw/'+encodeURIComponent(row.id)}>View original row</a>
    <div className="fields cols-2">
      {row.occurred_on?<p>Reporting month {row.month}</p>:<Field label="Reporting month" type="month" value={month} onChange={setMonth}/>}
      {row.kind==='sale'?<>
        <Select label="Matched product" value={product} onChange={setProduct}><option value="">Unmatched</option>
          {products.map(p=><option key={p.id} value={p.id}>{p.name} · {p.sku}</option>)}</Select>
        <Field label="Verified total cost (leave blank if unknown)" type="number" min={0} prefix="₹" value={cogs} onChange={setCogs}/>
      </>:<Select label="Classification" value={classification} onChange={setClassification}>
        <option value="operating">Operating</option><option value="production">Production</option><option value="capital">Capital</option><option value="inventory">Inventory</option>
      </Select>}
    </div>
    <Area label="Review notes" value={notes} onChange={setNotes}/>
    {action.notice}
    <div className="actions">
      <button className="button primary" disabled={action.busy||!month||!notes.trim()||row.amount_paise===null} onClick={()=>void review('approved')}>Approve for reporting</button>
      <button className="button secondary" disabled={action.busy} onClick={()=>void review('excluded')}>Exclude</button>
      <button className="button secondary" disabled={action.busy} onClick={()=>void review('pending')}>Save pending</button>
    </div>
  </Panel>
}
