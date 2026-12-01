import type { Product } from './catalogue.tsx'

type CatalogueChoice = Pick<Product,'name'|'archived'|'sale_ready'|'unit_paise'> & {
  variants: Pick<Product['variants'][number],'id'|'name'>[]
}

export function preOrderOptions(products:CatalogueChoice[]) {
  return products.filter(product=>!product.archived).flatMap(product=>{
    const reason=product.unit_paise==null ? 'Costing needed' : product.sale_ready ? null : 'Not ready for sale'
    return product.variants.map(variant=>({id:variant.id,label:product.name+' · '+variant.name,reason}))
  })
}
