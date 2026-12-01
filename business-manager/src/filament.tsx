import { useState, type FormEvent } from 'react'
import { Box, Layers3, Plus, X } from 'lucide-react'
import { type Product } from './catalogue.tsx'
import { inr } from './costing.ts'
import { VariantSelect } from './trading.tsx'
import { api, Area, Empty, Field, indiaDate, paise, Panel, Problem, Select, Table, timestamp, useAction, useResource } from './ui.tsx'

export type Spool={id:string;version:number;brand:string;material:string;colour:string;purchased_on:string;supplier:string;
  opening?:number;net_mg:number;cost_paise:number;low_mg:number;rate_paise:number;consumed_mg:number;remaining_mg:number;status:string}
export type Batch={id:string;variant_id:string;product:string;variant:string;quantity:number;kind:string;cost_paise:number;filament_paise:number;created_at:string;notes:string}
type Movement={id:string;spool_id:string;batch_id:string|null;brand:string;material:string;colour:string;model_mg:number;supports_mg:number;
  purge_mg:number;failed_mg:number;adjustment_mg:number;cost_paise:number;notes:string;actor:string;created_at:string}
export const spoolName=(spool:Spool)=>[spool.brand,spool.material,spool.colour].join(' · ')
const mg=(grams:string)=>Math.round(Number(grams)*1000)
const grams=(weight:number)=>new Intl.NumberFormat('en-IN',{maximumFractionDigits:3}).format(weight/1000)+' g'
const emptyPurchase=()=>({brand:'',material:'',colour:'',purchasedOn:indiaDate(),supplier:'',net:'',cost:'',low:''})
type Purchase=ReturnType<typeof emptyPurchase>

export function SpoolSelect({label='Filament spool',value,onChange,spools}:{label?:string;value:string;onChange:(value:string)=>void;spools:Spool[]}) {
  return <Select label={label} value={value} onChange={onChange}><option value="">Choose a spool</option>
    {spools.map(spool=><option key={spool.id} value={spool.id}>{spoolName(spool)} · {grams(spool.remaining_mg)} · {spool.id.slice(0,8)}</option>)}
  </Select>
}

function SpoolForm({spool,refresh,done}:{spool:Spool|undefined;refresh:()=>void;done:()=>void}) {
  const [form,setForm]=useState<Purchase>(()=>spool?{
    brand:spool.brand,material:spool.material,colour:spool.colour,purchasedOn:spool.purchased_on,supplier:spool.supplier,
    net:String(spool.net_mg/1000),cost:String(spool.cost_paise/100),low:String(spool.low_mg/1000),
  }:emptyPurchase())
  const [opening,setOpening]=useState(Boolean(spool?.opening))
  const action=useAction(refresh)
  const update=(key:keyof Purchase)=>(value:string)=>setForm(current=>({...current,[key]:value}))
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const good=await action.run(()=>api('filament',{...form,id:spool?.id,version:spool?.version??0,
      net:mg(form.net),cost:paise(form.cost),low:mg(form.low),opening,
    }),spool?'Spool updated.':'Spool purchased and added.')
    if(good){setForm(emptyPurchase());setOpening(false);done()}
  }
  return <Panel title={spool?'Edit spool purchase':'Register a spool purchase'} icon={<Box size={19}/>}>
    <form className="stack" onSubmit={event=>void save(event)}>
      <div className="fields cols-3">
        <Field label="Brand" value={form.brand} onChange={update('brand')} required/>
        <Field label="Material type" value={form.material} onChange={update('material')} placeholder="PLA, PETG…" required/>
        <Field label="Colour" value={form.colour} onChange={update('colour')} required/>
        <Field label="Purchase date" value={form.purchasedOn} onChange={update('purchasedOn')} type="date" required/>
        <Field label="Supplier" value={form.supplier} onChange={update('supplier')} required/>
        <Field label="Net filament weight" value={form.net} onChange={update('net')} type="number" suffix="g" min={.001} required/>
        <Field label="Purchase cost" value={form.cost} onChange={update('cost')} type="number" prefix="₹" required/>
        <Field label="Low-stock threshold" value={form.low} onChange={update('low')} type="number" suffix="g"/>
        <div className="field align-end"><span>Cost per gram</span><strong>{Number(form.net)>0?inr(paise(form.cost)/Number(form.net)):'—'}</strong></div>
      </div>
      <label className="check"><input type="checkbox" checked={opening} onChange={event=>setOpening(event.target.checked)}/>
        Opening spool stock (exclude purchase from recorded cash outflow)</label>
      {action.notice}
      <div className="actions"><button className="button primary" disabled={action.busy}>{spool?'Save purchase':'Add spool'}</button>
        {spool?<button type="button" className="button secondary" onClick={done}>Cancel</button>:null}</div>
    </form>
  </Panel>
}

const emptyLine=()=>({key:crypto.randomUUID(),spool:'',model:'',supports:'',purge:'',failed:''})
function ProductionForm({spools,products,refresh}:{spools:Spool[];products:Product[];refresh:()=>void}) {
  const [id,setId]=useState(()=>crypto.randomUUID())
  const [variant,setVariant]=useState('')
  const [quantity,setQuantity]=useState('1')
  const [kind,setKind]=useState('finished')
  const [notes,setNotes]=useState('')
  const [lines,setLines]=useState(()=>[emptyLine()])
  const action=useAction(refresh)
  const usable=spools.filter(spool=>spool.remaining_mg>0)
  const update=(line:string,key:'spool'|'model'|'supports'|'purge'|'failed')=>(value:string)=>
    setLines(current=>current.map(row=>row.key===line?{...row,[key]:value}:row))
  return <Panel title="Record actual production" icon={<Layers3 size={19}/>} description="Only this operation deducts batch filament and adds finished goods.">
    <form className="stack" onSubmit={async event=>{
      event.preventDefault()
      if(await action.run(()=>api('production',{id,variant,quantity:kind==='failed'?1:Number(quantity),kind,notes,
        materials:lines.map(({spool,model,supports,purge,failed})=>({spool,model:kind==='failed'?0:mg(model),supports:mg(supports),purge:mg(purge),failed:mg(failed)})),
      }),'Production and filament usage recorded.')){
        setId(crypto.randomUUID());setQuantity('1');setNotes('');setLines([emptyLine()])
      }
    }}>
      <div className="fields cols-3">
        <VariantSelect products={products} value={variant} onChange={setVariant}/>
        <Select label="Batch result" value={kind} onChange={setKind}><option value="finished">Finished units</option><option value="failed">Failed run</option></Select>
        {kind==='finished'?<Field label="Finished units" value={quantity} onChange={setQuantity} type="number" min={1} step={1} required/>:null}
      </div>
      {!usable.length?<Empty>Add a spool with stock to record filament usage.</Empty>:null}
      {lines.map((line,index)=><div className="record stack" key={line.key}>
        <div className="row-heading"><div><SpoolSelect label={'Spool '+(index+1)} value={line.spool} onChange={update(line.key,'spool')} spools={usable.filter(s=>s.id===line.spool||!lines.some(other=>other.spool===s.id))}/></div>
          <button className="icon-button" type="button" aria-label={'Remove spool '+(index+1)} disabled={lines.length===1}
            onClick={()=>setLines(current=>current.filter(row=>row.key!==line.key))}><X size={17}/></button></div>
        <div className="fields cols-3">
          {kind==='finished'?<Field label="Model weight" value={line.model} onChange={update(line.key,'model')} type="number" suffix="g"/>:null}
          <Field label="Supports" value={line.supports} onChange={update(line.key,'supports')} type="number" suffix="g"/>
          <Field label="AMS purge" value={line.purge} onChange={update(line.key,'purge')} type="number" suffix="g"/>
          <Field label="Failed print weight" value={line.failed} onChange={update(line.key,'failed')} type="number" suffix="g"/>
        </div>
      </div>)}
      <button type="button" className="button secondary self-start" disabled={lines.length>=Math.min(24,usable.length)}
        onClick={()=>setLines(current=>[...current,emptyLine()])}><Plus size={17}/> Add usage spool</button>
      <Area label="Production notes" value={notes} onChange={setNotes}/>
      {action.notice}
      <button className="button primary self-start" disabled={action.busy||!variant||!lines.every(line=>line.spool)}>Record production</button>
    </form>
  </Panel>
}

function Adjustment({spools,refresh}:{spools:Spool[];refresh:()=>void}) {
  const [id,setId]=useState(()=>crypto.randomUUID())
  const [spool,setSpool]=useState('')
  const [delta,setDelta]=useState('')
  const [reason,setReason]=useState('')
  const action=useAction(refresh)
  return <Panel title="Correct a spool balance" description="Use a negative weight for a loss or positive weight for a correction.">
    <form className="stack" onSubmit={async event=>{
      event.preventDefault()
      if(await action.run(()=>api('filament/'+spool+'/adjust',{id,delta:mg(delta),notes:reason}),'Spool balance corrected.')){
        setId(crypto.randomUUID());setDelta('');setReason('')
      }
    }}>
      <div className="fields cols-3">
        <SpoolSelect value={spool} onChange={setSpool} spools={spools}/>
        <Field label="Weight change" value={delta} onChange={setDelta} type="number" min={-100000} suffix="g" required/>
        <Field label="Correction reason" value={reason} onChange={setReason} required/>
      </div>
      {action.notice}
      <button className="button secondary self-start" disabled={!spool||action.busy}>Record correction</button>
    </form>
  </Panel>
}

export function Filament({products,refresh,revision,admin,spools}:{products:Product[];refresh:()=>void;revision:number;admin:boolean;spools:{data?:Spool[];error?:string;retry:()=>void}}) {
  const history=useResource<Movement[]>('filament/history',revision)
  const batches=useResource<Batch[]>('production',revision)
  const [edit,setEdit]=useState<Spool>()
  const [search,setSearch]=useState('')
  const [status,setStatus]=useState('')
  const entries=spools.data??[]
  const filtered=entries.filter(spool=>(!status||spool.status===status)&&[spoolName(spool),spool.supplier,spool.id].some(value=>value.toLowerCase().includes(search.toLowerCase().trim())))
  return <div className="stack">
    <SpoolForm key={edit?.id??'new'} spool={edit} refresh={refresh} done={()=>setEdit(undefined)}/>
    <Panel title="Spool inventory" action={admin?<a className="button secondary compact" href="/api/export/filament/csv">Export CSV</a>:null}>
      <div className="fields cols-2"><Field label="Search spools" value={search} onChange={setSearch} placeholder="Brand, material, colour, supplier or spool ID"/>
        <Select label="Stock status" value={status} onChange={setStatus}><option value="">All spools</option><option value="available">Available</option><option value="low">Low stock</option><option value="empty">Empty</option></Select></div>
      {spools.error?<Problem message={spools.error} retry={spools.retry}/>:filtered.length?<Table headers={['Spool','Purchased','Rate / g','Net','Consumed','Remaining','Status','Purchase']}>
        {filtered.map(spool=><tr key={spool.id}><td><strong>{spoolName(spool)}</strong><small className="identifier">{spool.id}</small></td>
          <td>{spool.purchased_on}<small>{spool.supplier}</small></td><td>{inr(spool.rate_paise)}</td><td>{grams(spool.net_mg)}</td>
          <td>{grams(spool.consumed_mg)}</td><td><strong>{grams(spool.remaining_mg)}</strong><small>Low at {grams(spool.low_mg)}</small></td>
          <td className="capitalize">{spool.status}</td><td><button className="button secondary compact" onClick={()=>{setEdit(spool);scrollTo({top:0})}}>Edit</button></td></tr>)}
      </Table>:<Empty>{spools.data?'No spools match these filters.':'Loading spools…'}</Empty>}
    </Panel>
    <ProductionForm spools={entries} products={products} refresh={refresh}/>
    <Adjustment spools={entries} refresh={refresh}/>
    <Panel title="Production log" action={admin?<a className="button secondary compact" href="/api/export/production/xlsx">Export Excel</a>:null}>
      {batches.error?<Problem message={batches.error} retry={batches.retry}/>:batches.data?.length?<Table headers={['Date','Product','Result','Units','Unit cost','Filament','Notes']}>
        {batches.data.map(batch=><tr key={batch.id}><td>{timestamp(batch.created_at)}</td><td>{batch.product} · {batch.variant}<small className="identifier">{batch.id}</small></td>
          <td className="capitalize">{batch.kind}</td><td>{batch.kind==='failed'?0:batch.quantity}</td><td>{batch.kind==='failed'?'—':inr(batch.cost_paise)}</td><td>{inr(batch.filament_paise)}</td><td>{batch.notes}</td></tr>)}
      </Table>:<Empty>{batches.data?'No production runs logged.':'Loading production…'}</Empty>}
    </Panel>
    <Panel title="Recent filament movements">
      {history.error?<Problem message={history.error} retry={history.retry}/>:history.data?.length?<Table headers={['Date','Spool','Model','Supports','Purge','Failed','Adjustment','Cost','Notes','Recorded by']}>
        {history.data.map(row=><tr key={row.id}><td>{timestamp(row.created_at)}</td><td>{[row.brand,row.material,row.colour].join(' · ')}<small className="identifier">{row.spool_id}</small></td>
          <td>{grams(row.model_mg)}</td><td>{grams(row.supports_mg)}</td><td>{grams(row.purge_mg)}</td><td>{grams(row.failed_mg)}</td>
          <td>{row.adjustment_mg?grams(row.adjustment_mg):'—'}</td><td>{inr(row.cost_paise)}</td><td>{row.notes}<small className="identifier">{row.batch_id}</small></td><td>{row.actor}</td></tr>)}
      </Table>:<Empty>{history.data?'No filament movements.':'Loading movements…'}</Empty>}
    </Panel>
  </div>
}
