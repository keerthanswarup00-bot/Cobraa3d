import { useState } from 'react'
import { ArrowDownRight, Box, Boxes, Layers3, Package, Plus, ReceiptText, SlidersHorizontal, X } from 'lucide-react'
import { accessoryTotal,calculate,costSchema,inr,money,plateTotals,type Cost,type Settings } from '../costing.ts'
import { api,Field,paise,Problem,Select,useAction } from '../ui.tsx'
import type { OrderDraft } from './model.ts'

const newPlate=()=>({id:crypto.randomUUID(),name:'',grams:'',hours:'',minutes:''})
const newAccessory=()=>({id:crypto.randomUUID(),kind:'Screws',name:'',quantity:'1',price:'',scope:'unit'})
const breakdown={filament:'Filament',depreciation:'Printer depreciation',electricity:'Electricity',maintenance:'Maintenance',
  packaging:'Packaging',magnets:'Magnets',rods:'Rods',lighting:'Lighting',accessories:'Other accessories',labour:'Labour'} as const

export function QuickPricing({settings,newOrder,refresh,online}:{settings:Settings;newOrder:(draft:OrderDraft)=>void;refresh:()=>void;online:boolean}) {
  const [form,setForm]=useState(()=>({name:'',material:settings.material,filamentRate:String(settings.filamentRate/100),
    quantity:'2',packaging:String(settings.packaging/100),labourRate:'',labourHours:String(settings.labourHours),margin:String(settings.margin)}))
  const [mode,setMode]=useState<'single'|'batch'|''>('')
  const [plates,setPlates]=useState(()=>[newPlate()])
  const [accessories,setAccessories]=useState<ReturnType<typeof newAccessory>[]>([])
  const [includeLabour,setIncludeLabour]=useState(false)
  const action=useAction(refresh)
  const clipboard=useAction()
  const update=(key:keyof typeof form)=>(value:string)=>setForm(current=>({...current,[key]:value}))
  const quantity=mode==='single'?1:Number(form.quantity)
  const plateValues=plates.map(plate=>({
    name:plate.name, grams:Number(plate.grams),
    minutes:Number(plate.hours)*60+Number(plate.minutes),
  }))
  const totals=plateTotals(plateValues)
  const accessoryItems=accessories.map(item=>({
    name:item.kind==='Custom'?item.name:item.kind,quantity:Number(item.quantity),unitPrice:paise(item.price),perUnit:item.scope==='unit',
  }))
  const incompletePlate=plates.some(({hours,minutes})=>
    !Number.isInteger(Number(hours)) || Number(hours)<0 || !Number.isInteger(Number(minutes)) || Number(minutes)<0 || Number(minutes)>59)
  const incompleteAccessory=accessories.some(item=>!item.price.trim())
  const cost:Cost={grams:totals.grams,filamentRate:paise(form.filamentRate),hours:Math.floor(totals.minutes/60),minutes:totals.minutes%60,
    quantity,plates:plateValues,accessoryItems,packaging:paise(form.packaging),accessories:0,magnets:0,rods:0,
    lighting:0,labourApplies:includeLabour,labourHours:Number(form.labourHours),labourRate:includeLabour?paise(form.labourRate):null}
  const parsed=costSchema.safeParse(cost)
  const result=mode&&(mode!=='batch'||quantity>=2)&&parsed.success&&!incompletePlate&&!incompleteAccessory?calculate(parsed.data,{...settings,margin:Number(form.margin)}):null
  const [saved,setSaved]=useState(false)
  const [sku]=useState(()=>crypto.randomUUID())
  return <div className="pricing-layout">
    <div className="pricing-form stack">
      <section className="quick-card pricing-card stack">
        <fieldset className="pricing-mode">
          <legend>What are you pricing?</legend>
          <div className="pricing-mode-options">
            {(['single','batch'] as const).map(option=>{
              const Icon=option==='single'?Box:Boxes
              return <button key={option} type="button" aria-pressed={mode===option} onClick={()=>setMode(option)}>
                <Icon size={22} aria-hidden="true"/>
                <strong>{option==='single'?'Single unit':'Batch'}</strong>
                <small>{option==='single'?'One finished product':'2 or more finished products'}</small>
              </button>
            })}
          </div>
        </fieldset>
        {mode&&<div className="quick-grid">
          <Field label="Product name (optional)" value={form.name} onChange={update('name')}/>
          {mode==='batch'&&<Field label="Finished units in batch" value={form.quantity} onChange={update('quantity')} type="number" inputMode="numeric" min={2} step={1}/>}
        </div>}
      </section>
      {result&&<button type="button" className="pricing-jump" onClick={()=>document.getElementById('pricing-quote')?.focus()}>
        <span>View quote</span><strong>{inr(result.recommended)} <small>/ unit</small></strong><ArrowDownRight size={17} aria-hidden="true"/>
      </button>}
      {mode&&<>
        <section className="quick-card pricing-card stack">
          <h2 className="pricing-heading"><Package size={19} aria-hidden="true"/> Packaging and accessories</h2>
          <Field label="Packaging per finished unit (₹)" value={form.packaging} onChange={update('packaging')} type="number" inputMode="decimal" min={0}/>
          {accessories.map((item,index)=>{
            const change=(key:keyof typeof item)=>(value:string)=>setAccessories(current=>current.map(row=>row.id===item.id?{...row,[key]:value}:row))
            return <fieldset className="quick-input-group stack" key={item.id}>
              <legend>{item.kind==='Custom'?item.name.trim()||'Custom accessory':item.kind}</legend>
              <div className="quick-grid">
                <Select label="Accessory" value={item.kind} onChange={change('kind')}>
                  {['Screws','Magnets','Rods','Lighting','Switches','Custom'].map(kind=><option key={kind}>{kind}</option>)}
                </Select>
                {item.kind==='Custom'&&<Field label="Accessory name" value={item.name} onChange={change('name')}/>}
                <Select label="Charge applies" value={item.scope} onChange={change('scope')}>
                  <option value="unit">Per finished unit</option><option value="batch">Once per batch</option>
                </Select>
                <Field label="Accessory quantity" value={item.quantity} onChange={change('quantity')} type="number" inputMode="numeric" min={1} step={1}/>
                <Field label="Price per accessory (₹)" value={item.price} onChange={change('price')} type="number" inputMode="decimal" min={0}/>
              </div>
              <button type="button" className="button secondary self-start" onClick={()=>setAccessories(current=>current.filter(row=>row.id!==item.id))}><X size={15} aria-hidden="true"/> Remove accessory {index+1}</button>
            </fieldset>
          })}
          <div className="actions">
            <button type="button" className="button secondary" disabled={accessories.length>=24} onClick={()=>setAccessories(current=>[...current,newAccessory()])}><Plus size={17} aria-hidden="true"/> Add accessory</button>
            {!!accessories.length&&<span className="pricing-subtotal">Subtotal <strong>{inr(accessoryTotal(accessoryItems,quantity)||0)}</strong></span>}
          </div>
        </section>
        <section className="quick-card pricing-card stack">
          <h2 className="pricing-heading"><Layers3 size={19} aria-hidden="true"/> Slicer details</h2>
          <p>Enter the slicer totals for each separate run. If parts share a plate, enter that plate once.</p>
          <div className="quick-grid">
            <Field label="Material" value={form.material} onChange={update('material')}/>
            <Field label="Filament rate (₹/g)" value={form.filamentRate} onChange={update('filamentRate')} type="number" inputMode="decimal" min={0}/>
          </div>
          {plates.map((plate,index)=>{
            const change=(key:'name'|'grams'|'hours'|'minutes')=>(value:string)=>setPlates(current=>current.map(row=>row.id===plate.id?{...row,[key]:value}:row))
            return <fieldset className="quick-input-group stack" key={plate.id}>
              <legend>{plate.name.trim()||'Part or plate '+(index+1)}</legend>
              <Field label="Name (optional)" value={plate.name} onChange={change('name')} placeholder="e.g. Front cover"/>
              <div className="pricing-measurements">
                <Field label="Filament weight (g)" value={plate.grams} onChange={change('grams')} type="number" inputMode="decimal" min={0.001}/>
                <Field label="Print hours" value={plate.hours} onChange={change('hours')} type="number" inputMode="numeric" min={0} step={1}/>
                <Field label="Print minutes" value={plate.minutes} onChange={change('minutes')} type="number" inputMode="numeric" min={0} max={59} step={1}/>
              </div>
              {plates.length>1&&<button type="button" className="button secondary self-start" onClick={()=>setPlates(current=>current.filter(row=>row.id!==plate.id))}><X size={15} aria-hidden="true"/> Remove part or plate {index+1}</button>}
            </fieldset>
          })}
          <button type="button" className="button secondary self-start" disabled={plates.length>=24} onClick={()=>setPlates(current=>[...current,newPlate()])}><Plus size={17} aria-hidden="true"/> Add part or plate</button>
          {totals.grams>0&&totals.minutes>0&&!incompletePlate&&<p className="pricing-slicer-total">Slicer total <strong>{Number(totals.grams.toFixed(3))} g · {cost.hours} hr {cost.minutes} min</strong></p>}
        </section>
        <section className="quick-card pricing-card stack">
          <h2 className="pricing-heading"><SlidersHorizontal size={19} aria-hidden="true"/> Pricing options</h2>
          <label className="check"><input type="checkbox" checked={includeLabour} onChange={event=>setIncludeLabour(event.target.checked)}/> Include labour</label>
          {includeLabour&&<div className="quick-grid">
            <Field label="Labour hours" value={form.labourHours} onChange={update('labourHours')} type="number" inputMode="decimal"/>
            <Field label="Labour rate (₹/hr)" value={form.labourRate} onChange={update('labourRate')} type="number" inputMode="decimal"/>
          </div>}
          <fieldset className="quick-margins"><legend>Target profit margin</legend>
            {[...new Set([30,40,50,settings.margin])].sort((a,b)=>a-b).map(margin=><button className={'button '+(Number(form.margin)===margin?'primary':'secondary')} key={margin}
              type="button" aria-pressed={Number(form.margin)===margin} onClick={()=>update('margin')(String(margin))}>{margin}%</button>)}
          </fieldset>
        </section>
      </>}
    </div>
    {mode&&<section id="pricing-quote" tabIndex={-1} className="quick-card pricing-card pricing-quote stack">
      <h2 className="pricing-heading"><ReceiptText size={19} aria-hidden="true"/> Quotation</h2>
      <div className="pricing-live" aria-live="polite">
        {result?<><span className="pricing-quote-label">Recommended price</span>
          <div className="quick-price">{inr(result.recommended)} <small>per unit</small></div></>:null}
      </div>
      {result?<>
        <dl className="quick-facts pricing-figures">
          <div><dt>Quote total ({quantity} {quantity===1?'unit':'units'})</dt><dd>{inr(result.recommended*quantity)}</dd></div>
          <div><dt>Total production cost</dt><dd>{inr(result.batch)}</dd></div>
          <div><dt>Unit production cost</dt><dd>{inr(result.unit)}</dd></div>
          <div><dt>Profit per unit</dt><dd>{inr(result.profit)}</dd></div>
        </dl>
        <details><summary>Cost breakdown</summary>
          <dl className="quick-facts">{Object.entries(result.expenses).filter(([,value])=>value>0).map(([key,value])=><div key={key}><dt>{breakdown[key as keyof typeof breakdown]}</dt><dd>{inr(value)}</dd></div>)}</dl>
        </details>
        <button className="button primary" disabled={!online||!money.positive().safeParse(result.recommended*quantity).success||!money.safeParse(result.unit).success} onClick={()=>newOrder({variant:'',custom:form.name.trim(),quantity:String(quantity),total:String(result.recommended*quantity/100),customCost:result.unit})}>Create order</button>
        <div className="actions">
          <button className="button secondary" disabled={clipboard.busy} onClick={()=>void clipboard.run(()=>navigator.clipboard.writeText(
            `Cobraa3D quotation\n${form.name.trim()||'Custom product'} × ${cost.quantity}\n${inr(result.recommended)} per unit\nTotal: ${inr(result.recommended*cost.quantity)}`),'Quotation copied.')}>Copy quotation</button>
          <button className="button secondary" disabled={!online||saved||action.busy||!form.name.trim()||!form.material.trim()||result.recommended>100_000_000} onClick={async()=>{if(await action.run(()=>api('products',{
            name:form.name,material:form.material,sku:'QUICK-'+sku,category:'Custom',image:'',
            variants:[{name:'Standard',retail:result.recommended,stall:null,wholesale:null}],cost,margin:Number(form.margin),
          }),'Product costing saved.'))setSaved(true)}}>Save product costing</button>
        </div>
      </>:<p role="status">{mode==='batch'&&(!Number.isInteger(quantity)||quantity<2)?'Enter a whole number of finished units (at least two).':
        incompletePlate?'Enter whole hours and minutes from 0 to 59 for each plate.':
        incompleteAccessory?'Enter a price for each accessory.':
        !parsed.success?(parsed.error.issues[0]?.path[0]==='plates'?'Enter a positive filament weight and print time for each part or plate.':parsed.error.issues[0]?.message):
        'Enter print details to calculate a quotation.'}</p>}
      {clipboard.notice}{action.notice}
      {result&&result.recommended*cost.quantity>100_000_000&&<Problem message="The quotation exceeds the maximum order total."/>}
    </section>}
  </div>
}
