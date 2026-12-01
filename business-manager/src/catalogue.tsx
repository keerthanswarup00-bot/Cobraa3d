import { BulkEntry } from './bulk-entry.tsx'
import { useState } from 'react'
import { Box, Calculator, ChevronDown, ClipboardList, Coins, Download, Layers3, Package, Plus, Search, Settings2, Timer, X } from 'lucide-react'
import { SpoolSelect, type Spool } from './filament.tsx'
import { accessoryTotal, calculate, costSchema, inr, plateTotals, type Cost, type Settings } from './costing.ts'
import { api, Empty, Field, optionalPrice, paise, Panel, Problem, Select, timestamp, useAction, useResource } from './ui.tsx'

export interface Variant {id:string; name:string; retail:number|null; stall:number|null; wholesale:number|null; available:number}
interface StorefrontDetails {
  images:{url:string;alt:string}[]
  specifications:{label:string;value:string}[]
  highlights:string[]
}

export interface Product {
  id:string; name:string; sku:string; category:string; material:string; image_url:string|null; archived:number; sale_ready:number; unit_paise:number|null; lifecycle?:string; fulfilment?:string; description?:string; source_url?:string|null; variants:Variant[];
  storefront_details?:StorefrontDetails|null
  snapshot:{cost:Cost; settings:Settings; result:ReturnType<typeof calculate>}|null
}
export type Edit = {product:Product; duplicate?:boolean}
type FormVariant = {key:string; id?:string; name:string; retail:string; stall:string; wholesale:string}
const newVariant = ():FormVariant => ({key:crypto.randomUUID(),name:'Standard',retail:'',stall:'',wholesale:''})
const toPrice = (value:number|null|undefined) => value == null ? '' : String(value / 100)

export function Costing({settings,spools,edit,refresh,openCatalogue,reset,saveNext}: {
  settings:Settings;spools:Spool[];edit?:Edit;refresh:()=>void;openCatalogue:()=>void;reset:()=>void;saveNext?:()=>void;
}) {
  const product = edit?.product
  const saved = product?.snapshot?.cost
  const presets=useResource<{id:string;name:string;components:string}[]>('presets')
  const [presetName,setPresetName]=useState('')
  const presetAction=useAction(presets.retry)

  const [details,setDetails] = useState({
    name:product?.name ?? '', sku:edit?.duplicate ? '' : product?.sku ?? '', category:product?.category ?? '',
    material:product?.material ?? settings.material, image:product?.image_url ?? '',
  })
  const [inputs,setInputs] = useState({
    filamentRate:toPrice(saved?.filamentRate ?? settings.filamentRate),
    grams:String(saved?.grams ?? ''), hours:String(saved?.hours ?? ''), minutes:String(saved?.minutes ?? ''),
    quantity:String(saved?.quantity ?? 1), packaging:toPrice(saved?.packaging ?? settings.packaging),
    magnets:toPrice(saved?.magnets ?? 0), rods:toPrice(saved?.rods ?? 0), lighting:toPrice(saved?.lighting ?? 0),
    accessories:toPrice(saved?.accessories ?? 0), labourHours:String(saved?.labourHours ?? settings.labourHours),
    labourRate:toPrice(saved?.labourRate),
  })
  const [multiPlate,setMultiPlate]=useState(Boolean(saved?.plates?.length))
  const [plates,setPlates]=useState(()=>saved?.plates?.map(plate=>({id:crypto.randomUUID(),name:plate.name ?? '',minutes:String(plate.minutes),grams:String(plate.grams)}))??
    [{id:crypto.randomUUID(),name:'',minutes:'',grams:''}])
  const plateValues=multiPlate?plates.map(plate=>({name:plate.name || undefined,minutes:Number(plate.minutes),grams:Number(plate.grams)})):undefined
  const totals=plateValues?plateTotals(plateValues):null
  const updatePlate=(id:string,key:'minutes'|'grams')=>(value:string)=>setPlates(current=>current.map(plate=>plate.id===id?{...plate,[key]:value}:plate))
  const [useSpools,setUseSpools]=useState(!!saved?.materials?.length)
  const [materials,setMaterials]=useState(()=>saved?.materials?.map(line=>({...line,grams:String(line.grams),key:crypto.randomUUID()}))??
    [{key:crypto.randomUUID(),spool:'',grams:''}])
  const updateMaterial=(id:string,field:'spool'|'grams')=>(value:string)=>setMaterials(current=>current.map(line=>line.key===id?{...line,[field]:value}:line))
  const [labourApplies,setLabour] = useState(saved?.labourApplies ?? false)
  const [variants,setVariants] = useState<FormVariant[]>(()=>product?.variants.map(v=>({
    key:v.id,id:edit?.duplicate ? undefined : v.id,name:v.name,retail:toPrice(v.retail),stall:toPrice(v.stall),wholesale:toPrice(v.wholesale),
  })) ?? [newVariant()])
  const action = useAction(refresh)
  const update = (key:keyof typeof inputs) => (value:string) => setInputs(current=>({...current,[key]:value}))
  const detail = (key:keyof typeof details) => (value:string)=>setDetails(current=>({...current,[key]:value}))
  const cost = costSchema.safeParse({
    filamentRate:paise(inputs.filamentRate),grams:useSpools?0:totals?.grams??Number(inputs.grams),plates:plateValues,
    materials:useSpools?materials.map(line=>({spool:line.spool,grams:Number(line.grams)})):undefined,hours:totals?Math.floor(totals.minutes/60):Number(inputs.hours),minutes:totals?totals.minutes%60:Number(inputs.minutes),
    quantity:Number(inputs.quantity),accessoryItems:saved?.accessoryItems,packaging:paise(inputs.packaging),magnets:paise(inputs.magnets),rods:paise(inputs.rods),
    lighting:paise(inputs.lighting),accessories:paise(inputs.accessories),labourHours:Number(inputs.labourHours),
    labourRate:labourApplies ? optionalPrice(inputs.labourRate) : null,labourApplies,
  })
  const spoolIndex=new Map(spools.map(spool=>[spool.id,spool]))
  const resolved=useSpools?materials.flatMap(line=>{
    const spool=spoolIndex.get(line.spool)
    return spool?[{grams:Number(line.grams),rate:spool.rate_paise}]:[]
  }):undefined
  const result=cost.success&&(!resolved||resolved.length===materials.length)?calculate(cost.data,settings,resolved):undefined
  async function save(next=false) {
    if (!cost.success) {
      await action.run(async()=>{throw new Error(useSpools&&cost.error.issues[0].path[0]==='materials'?'Choose a spool and enter the model estimate for each row.':cost.error.issues[0].message)},'')
      return
    }
    if (await action.run(()=>api('products',{
      ...details,id:edit?.duplicate ? undefined : product?.id,cost:cost.data,
      variants:variants.map(v=>({id:v.id,name:v.name,retail:optionalPrice(v.retail),stall:optionalPrice(v.stall),wholesale:optionalPrice(v.wholesale)})),
    }),'Product saved.')) (next&&saveNext?saveNext:openCatalogue)()
  }
  const amount = (key:keyof typeof inputs,label:string,suffix?:string) => <Field label={label} value={inputs[key]} onChange={update(key)} type="number" prefix="₹" suffix={suffix}/>
  return <form id="cost-form" onSubmit={event=>{event.preventDefault();void save((event.nativeEvent as SubmitEvent).submitter?.getAttribute('data-next')==='true')}} className="cost-layout">
    <div className="stack">
      <Panel title="Product details" description="Identify this product in your catalogue." icon={<Box size={19}/>}>
        <div className="fields cols-2">
          <Field label="Product name" value={details.name} onChange={detail('name')} placeholder="e.g. Desk organiser" required/>
          <Field label="SKU" value={details.sku} onChange={detail('sku')} placeholder="e.g. ORG-001" required/>
          <Field label="Category" value={details.category} onChange={detail('category')} placeholder="e.g. Desk accessories" required/>
          <Field label="Material" value={details.material} onChange={detail('material')} required/>
        </div>
      </Panel>
      <Panel title="Print & batch" description="Enter the filament weight and print time from your slicer." icon={<Layers3 size={19}/>}>
        <div className="fields cols-2">
          {!useSpools?<>{amount('filamentRate','Filament rate','/ g')}
          {!multiPlate?<Field label="Batch filament weight" value={inputs.grams} onChange={update('grams')} type="number" suffix="g" placeholder="0"/>:null}</>:null}
          {!multiPlate?<div className="field"><span>Batch print time</span><div className="time-fields">
            <Field label="Print hours" value={inputs.hours} onChange={update('hours')} type="number" suffix="hr" placeholder="0" step={1}/>
            <Field label="Print minutes" value={inputs.minutes} onChange={update('minutes')} type="number" suffix="min" placeholder="0" step={1}/>
          </div></div>:null}
          <Field label="Batch quantity" value={inputs.quantity} onChange={update('quantity')} type="number" suffix="units" min={1} step={1}/>
        </div>
        <label className="check"><input type="checkbox" checked={multiPlate} onChange={event=>setMultiPlate(event.target.checked)}/> Enter separate slicer plates</label>
        {multiPlate?<div className="stack">
          {plates.map((plate,index)=><div className="payment-row" key={plate.id}>
            {plate.name && <span>{plate.name}</span>}
            <Field label={'Plate '+(index+1)+' print minutes'} type="number" min={1} step={1} value={plate.minutes} onChange={updatePlate(plate.id,'minutes')} required/>
            <Field label={'Plate '+(index+1)+' filament grams'} type="number" min={.001} value={plate.grams} onChange={updatePlate(plate.id,'grams')} required/>
            <button type="button" className="icon-button" aria-label={'Remove plate '+(index+1)} disabled={plates.length===1}
              onClick={()=>setPlates(current=>current.filter(entry=>entry.id!==plate.id))}><X size={17}/></button>
          </div>)}
          <p>{totals?.minutes} minutes · {Number(totals?.grams.toFixed(3))} g across {plates.length} plates</p>
          <button type="button" className="button secondary self-start" disabled={plates.length>=24}
            onClick={()=>setPlates(current=>[...current,{id:crypto.randomUUID(),name:'',minutes:'',grams:''}])}><Plus size={16}/> Add plate</button>
        </div>:null}
        {spools.length||useSpools?<label className="check"><input type="checkbox" checked={useSpools} onChange={event=>setUseSpools(event.target.checked)}/> Estimate using individual spools</label>:null}
        {useSpools?<div className="stack">
          {materials.map((line,index)=><div className="payment-row" key={line.key}>
            <SpoolSelect label={'Costing spool '+(index+1)} value={line.spool} onChange={updateMaterial(line.key,'spool')} spools={spools}/>
            <Field label="Estimated batch weight" value={line.grams} onChange={updateMaterial(line.key,'grams')} type="number" min={.001} suffix="g" required/>
            <button type="button" className="icon-button" aria-label={'Remove costing spool '+(index+1)} disabled={materials.length===1}
              onClick={()=>setMaterials(current=>current.filter(row=>row.key!==line.key))}><X size={17}/></button>
          </div>)}
          <button type="button" className="button secondary self-start" disabled={materials.length>=24}
            onClick={()=>setMaterials(current=>[...current,{spool:'',grams:'',key:crypto.randomUUID()}])}><Plus size={16}/> Add costing spool</button>
        </div>:null}
        <div className="machine"><Timer size={18}/><span><strong>{settings.printer}</strong><small>₹{(settings.purchase/settings.lifespan/100 + settings.electricityRate*settings.powerWatts/100000 + settings.maintenance/100).toLocaleString('en-IN',{maximumFractionDigits:3})} machine cost per hour</small></span><a href="#settings" className="icon-button compact" aria-label="Open costing settings" title="Open costing settings"><Settings2 size={17}/></a></div>
      </Panel>
      <button type="button" className="mobile-cost-result" onClick={()=>document.getElementById('cost-summary')?.scrollIntoView({block:'start'})}>
        <span>Recommended price</span><strong>{result ? inr(result.recommended) : '—'}</strong><ChevronDown size={17}/>
      </button>
      <Panel title="Packaging & accessories" description="Packaging is per unit. Accessories are totals for the batch." icon={<Package size={19}/>}>
        <div className="fields cols-2">
          {amount('packaging','Packaging','/ unit')}{amount('magnets','Magnets')}{amount('rods','Rods')}{amount('lighting','Lighting')}{amount('accessories','Other accessories')}
          <button className="button secondary align-end" type="button" onClick={()=>setInputs(current=>({...current,rods:'800',magnets:'300',lighting:'350'}))}><Plus size={16}/>Apply accessory preset</button>
        </div>
        {!!saved?.accessoryItems?.length && <details>
          <summary>Quick Pricing accessories · {inr(accessoryTotal(saved.accessoryItems, Number(inputs.quantity) || 0))}</summary>
          <ul>{saved.accessoryItems.map((item,index)=><li key={index}>{item.name} · {item.quantity} × {inr(item.unitPrice)} · {item.perUnit ? 'per finished unit' : 'once per batch'}</li>)}</ul>
        </details>}
        <details><summary>Reusable accessory presets</summary>
          <div className="fields cols-2">
            <Select label="Saved accessory preset" value="" onChange={id=>{
              const preset=presets.data?.find(item=>item.id===id)
              if(!preset)return
              const amounts=JSON.parse(preset.components) as Record<'magnets'|'rods'|'lighting'|'accessories',number>
              setInputs(current=>({...current,magnets:toPrice(amounts.magnets),rods:toPrice(amounts.rods),
                lighting:toPrice(amounts.lighting),accessories:toPrice(amounts.accessories)}))
            }}><option value="">Choose a preset</option>{presets.data?.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</Select>
            <Field label="Preset name" value={presetName} onChange={setPresetName}/>
          </div>
          <button type="button" className="button secondary" disabled={!presetName.trim()||presetAction.busy} onClick={()=>void presetAction.run(
            ()=>api('presets',{name:presetName,magnets:paise(inputs.magnets),rods:paise(inputs.rods),
              lighting:paise(inputs.lighting),accessories:paise(inputs.accessories)}),'Preset saved.')}>Save current amounts as preset</button>
          {presetAction.notice}
        </details>
      </Panel>
      <Panel title="Labour" icon={<Timer size={19}/>}>
        <label className="check"><input type="checkbox" checked={labourApplies} onChange={event=>setLabour(event.target.checked)}/> Include labour in this batch</label>
        {labourApplies ? <div className="fields cols-2">
          <Field label="Labour duration" value={inputs.labourHours} onChange={update('labourHours')} type="number" suffix="hr"/>
          {amount('labourRate','Hourly labour rate','/ hr')}
        </div> : null}
      </Panel>
      <Panel title="Images & selling prices" description="Set prices for each variant and add an optional HTTPS image URL." icon={<ClipboardList size={19}/>}>
        <Field label="Product image URL" value={details.image} onChange={detail('image')} type="url" placeholder="https://…"/>
        {variants.map((v,index)=><div className="variant-row" key={v.key}>
          {(['name','retail','stall','wholesale'] as const).map(key=><Field key={key} label={key === 'name' ? 'Variant name' : key[0].toUpperCase()+key.slice(1)}
            value={v[key]} onChange={value=>setVariants(current=>current.map((entry,i)=>i===index?{...entry,[key]:value}:entry))}
            type={key === 'name' ? 'text' : 'number'} prefix={key === 'name' ? undefined : '₹'} required={key==='name'}/>)}
          <button type="button" className="icon-button align-end" title="Remove variant" aria-label="Remove variant" disabled={variants.length===1} onClick={()=>setVariants(current=>current.filter(entry=>entry.key!==v.key))}><X size={17}/></button>
        </div>)}
        <button className="button secondary" type="button" disabled={variants.length>=25} onClick={()=>setVariants(current=>[...current,{...newVariant(),name:''}])}><Plus size={16}/> Add variant</button>
      </Panel>
    </div>
    <aside id="cost-summary" className="stack summary">
      <section className="recommended">
        <div className="rec-header"><span className="section-icon"><Coins size={19}/></span><h2>Recommended price</h2><span className="live-dot" title="Live calculation"/></div>
        <strong className="rec-price">{result ? inr(result.recommended) : '—'}</strong>
        <p>Per unit · {settings.margin}% target margin</p>
        <div className="rec-footer"><span>Rounded up to {inr(settings.rounding)}</span><span>{result ? inr(result.profit) + ' profit' : '— profit'}</span></div>
      </section>
      <Panel title="Cost breakdown" icon={<Calculator size={19}/>}>
        <div className="breakdown">
          <dl>{([
            ['Filament',result?.expenses.filament],['Machine depreciation',result?.expenses.depreciation],
            ['Electricity',result?.expenses.electricity],['Maintenance reserve',result?.expenses.maintenance],
            ['Packaging',result?.expenses.packaging],['Magnets',result?.expenses.magnets],['Rods',result?.expenses.rods],
            ['Lighting',result?.expenses.lighting],['Other accessories',result?.expenses.accessories],['Labour',result?.expenses.labour],
          ] as const).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value===undefined ? '—' : inr(value)}</dd></div>)}</dl>
          <dl className="totals"><div><dt>Batch production cost</dt><dd>{result ? inr(result.batch) : '—'}</dd></div><div><dt>Cost per unit</dt><dd>{result ? inr(result.unit) : '—'}</dd></div></dl>
        </div>
      </Panel>
      <Panel title="Gross margin scenarios">
        <div className="scenario"><span>Margin</span><span>Unit price</span><span>Unit profit</span>
          {[30,40,50].map((margin,index)=><div className="scenario-row" key={margin}>
            <span>{margin}%</span><strong>{result ? inr(result.margins[index].price) : '—'}</strong><span>{result ? inr(result.margins[index].profit) : '—'}</span>
          </div>)}
        </div>
      </Panel>
      {action.notice}
      <button type="submit" disabled={action.busy} className="button primary"><Plus size={18}/>{product && !edit?.duplicate ? 'Save changes' : 'Save to catalogue'}</button>
      {saveNext?<button type="submit" data-next="true" className="button secondary" disabled={action.busy}>Save and next product</button>:null}
      <button className="button ghost" type="button" onClick={reset}>Reset calculator</button>
    </aside>
  </form>
}

export function Catalogue({products,admin,edit,refresh}: {products:Product[];admin:boolean;edit:(entry:Edit)=>void;refresh:()=>void}) {
  const [search,setSearch] = useState('')
  const [category,setCategory] = useState('')
  const [status,setStatus] = useState('active')
  const [history,setHistory] = useState('')
  const [checked,setChecked]=useState<string[]>([])
  const [lifecycle,setLifecycle]=useState('costing_pending')
  const [fulfilment,setFulfilment]=useState('')
  const lifecycleLabels={concept:'Concept',prototype:'Prototype',costing_pending:'Costing pending',
    ready_for_sale:'Ready for sale',active:'Active',archived:'Archived'}
  const fulfilmentLabels={ready_stock:'Ready stock',made_to_order:'Made to order',custom_product:'Custom product',display_sample:'Display sample'}
  const action = useAction(refresh)
  const quick=products.find(product=>!product.archived&&!product.snapshot)
  const categories = [...new Set(products.map(p=>p.category))].sort()
  const filtered = products.filter(product=>(status==='all'||Boolean(product.archived)===(status==='archived')) &&
    (!category||product.category===category) && [product.name,product.sku,product.material].some(value=>value.toLowerCase().includes(search.trim().toLowerCase())))
  return <div className="stack">
    <BulkEntry products={products} refresh={refresh}/>
    <Panel title="Catalogue workflow">
      <div className="actions">
        {quick?<button className="button primary" onClick={()=>edit({product:quick})}>Start quick costing</button>:null}
        <span>{checked.length} selected for changes</span>
      </div>
      <div className="fields cols-2">
        <Select label="Lifecycle status" value={lifecycle} onChange={setLifecycle}>{Object.entries(lifecycleLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</Select>
        <Select label="Fulfilment type" value={fulfilment} onChange={setFulfilment}><option value="">Keep current</option>{Object.entries(fulfilmentLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</Select>
      </div>
      <button className="button secondary" disabled={!checked.length||action.busy} onClick={async()=>{
        if(await action.run(()=>api('products/lifecycle',{ids:checked,lifecycle,fulfilment:fulfilment||undefined}),'Catalogue updated.'))setChecked([])
      }}>Apply to selected products</button>
    </Panel>
    <Panel title="Saved products" icon={<Box size={19}/>} action={admin?<a className="button secondary compact" href="/api/export/products/csv"><Download size={16}/> CSV</a>:null}>
      <div className="fields cols-3">
        <label className="field"><span>Search</span><span className="input-wrap"><Search size={17}/><input value={search} onChange={event=>setSearch(event.target.value)} placeholder="Name, SKU or material"/></span></label>
        <Select label="Category" value={category} onChange={setCategory}><option value="">All categories</option>{categories.map(value=><option key={value}>{value}</option>)}</Select>
        <Select label="Status" value={status} onChange={setStatus}><option value="active">Active</option><option value="archived">Archived</option><option value="all">All</option></Select>
      </div>
      {action.notice}
      {filtered.length ? <div className="record-list">{filtered.map(product=><article className="record" key={product.id}>
        <div className="product-heading">
          {product.image_url ? <img src={product.image_url} alt="" loading="lazy" className="product-image"/> : <span className="product-image placeholder"><Box size={24}/></span>}
          <div><h3>{product.name}</h3><p>{lifecycleLabels[product.lifecycle as keyof typeof lifecycleLabels]??'Active'} · {fulfilmentLabels[product.fulfilment as keyof typeof fulfilmentLabels]??'Ready stock'}</p><p>{product.sku} · {product.category}{product.material ? ` · ${product.material}` : null}</p></div>
          <div className="record-value"><strong>{product.unit_paise===null ? '—' : inr(product.unit_paise)}</strong><small>{product.unit_paise===null ? 'Costing needed' : 'Unit cost'}</small></div>
        </div>
        <ProductDetails product={product}/>
        <div className="variants-preview">{product.variants.map(v=><div key={v.id}><strong>{v.name}</strong><span>Retail {v.retail==null ? '—' : inr(v.retail)}</span><span>Stall {v.stall==null ? '—' : inr(v.stall)}</span><span>Wholesale {v.wholesale==null ? '—' : inr(v.wholesale)}</span></div>)}</div>
        <div className="actions">
          <label className="check"><input type="checkbox" disabled={checked.length>=50&&!checked.includes(product.id)} checked={checked.includes(product.id)}
            onChange={event=>setChecked(list=>event.target.checked?[...list,product.id]:list.filter(id=>id!==product.id))}/> Select {product.sku}</label>
          <button className="button secondary compact" onClick={()=>edit({product})}>{product.snapshot?'Edit':'Add costing'}</button>
          <button className="button secondary compact" onClick={()=>edit({product,duplicate:true})}>Duplicate</button>
          <button className="button secondary compact" onClick={()=>setHistory(history===product.id ? '' : product.id)}>Cost history <ChevronDown size={14}/></button>
          <button className="button ghost compact" disabled={action.busy} onClick={()=>void action.run(()=>api('products/'+product.id+'/archive',{archived:!product.archived}),product.archived?'Product reactivated.':'Product archived.')}>{product.archived ? 'Reactivate' : 'Archive'}</button>
        </div>
        {history===product.id ? <History id={product.id}/> : null}
      </article>)}</div> : <Empty>{products.length ? 'No products match these filters.' : 'Save a costing to start your catalogue.'}</Empty>}
    </Panel>
  </div>
}

function ProductDetails({product}:{product:Product}) {
  const [open,setOpen] = useState(false)
  const storefront = product.storefront_details
  if (!product.description && !storefront) return null
  return <details className="storefront-details" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{storefront ? 'Storefront photos and details' : 'Product description'}</summary>
    {open ? <>
      {product.description ? <p>{product.description}</p> : null}
      {storefront?.specifications.length ? <dl>{storefront.specifications.map(({label,value})=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : null}
      {storefront?.highlights.length ? <ul>{storefront.highlights.map(highlight=><li key={highlight}>{highlight}</li>)}</ul> : null}
      {storefront?.images.length ? <div className="storefront-gallery">
        {storefront.images.map(({url,alt})=><a key={url} href={url} target="_blank" rel="noreferrer"><img src={url} alt={alt} loading="lazy"/></a>)}
      </div> : null}
      {storefront && product.source_url?.startsWith('https://www.cobraa3d.com/products/') ? <a href={product.source_url} target="_blank" rel="noreferrer">View on Cobraa3D</a> : null}
    </> : null}
  </details>
}

function History({id}:{id:string}) {
  const {data,error,retry}=useResource<{version:number;unit_paise:number;created_at:string;snapshot:string}[]>('products/'+id+'/history')
  if (error) return <Problem message={error} retry={retry}/>
  return <div className="record-list">{data?.map(row=><details key={row.version}><summary>{timestamp(row.created_at)} · {inr(row.unit_paise)} per unit</summary><pre>{JSON.stringify(JSON.parse(row.snapshot),null,2)}</pre></details>) ?? 'Loading history…'}</div>
}
