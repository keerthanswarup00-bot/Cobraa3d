import { useMemo,useState } from 'react'
import { Box } from 'lucide-react'
import { inr } from '../costing.ts'
import { Field,Select } from '../ui.tsx'
import { canOrder,type QuickProduct,type OrderDraft } from './model.ts'

export function QuickCatalogue({products,newOrder}:{products:QuickProduct[];newOrder:(draft:OrderDraft)=>void}) {
  const [search,setSearch]=useState('')
  const index=useMemo(()=>products.filter(product=>!product.archived).map(product=>({product,
    text:[product.name,product.sku,product.category,...product.variants.map(variant=>variant.name)].join(' ').toLowerCase()})),[products])
  const terms=search.toLowerCase().trim().split(/\s+/)
  const matches=index.filter(({text})=>terms.every(term=>text.includes(term)))
  return <div className="stack">
    <Field label="Search catalogue" placeholder="Name, category, SKU or variant" value={search} onChange={setSearch}/>
    {matches.length?<div className="quick-catalogue">{matches.map(({product})=><ProductCard key={product.id} product={product} newOrder={newOrder}/>)}</div>
      :<p role="status">No products match your search.</p>}
  </div>
}

function ProductCard({product,newOrder}:{product:QuickProduct;newOrder:(draft:OrderDraft)=>void}) {
  const [variantId,setVariantId]=useState('')
  const variant=product.variants.find(value=>value.id===variantId)??product.variants[0]
  return <article className="quick-card stack">
    <div className="quick-product">
      {product.image_url?<img src={product.image_url} alt="" loading="lazy" width="72" height="72"/>:<span className="quick-placeholder"><Box size={24}/></span>}
      <div><h2>{product.name}</h2><p>{product.category} · {product.sku}</p>
        <strong>{variant?.retail==null?'Price not set':inr(variant.retail)}</strong>
      </div>
    </div>
    {product.variants.length>1?<Select label="Variant" value={variant?.id??''} onChange={setVariantId}>
      {product.variants.map(value=><option key={value.id} value={value.id}>{value.name}</option>)}</Select>:variant&&<p>{variant.name}</p>}
    {variant&&<p>{variant.available>0?`${variant.available} available`:'No stock available'}</p>}
    {variant&&canOrder(product)?<button className="button secondary" onClick={()=>newOrder({variant:variant.id,custom:'',quantity:'1',total:variant.retail==null?'':String(variant.retail/100)})}>Order this product</button>:<p>Unavailable for ordering</p>}
  </article>
}
