import { auditedBatch } from './audit-changes.ts'
import { eligibleProductSQL } from './readiness.ts'
import { z } from 'zod'
import { calculate, costSchema, defaults, money, settingsSchema } from '../src/costing.ts'
import { all, audit, HttpError, sql, type Database } from './db.ts'

import { costingFilament } from './filament.ts'

import { idSchema,label } from './validation.ts'
export { idSchema,label } from './validation.ts'
export const variantSchema = z.object({
  id: idSchema.optional(), name: label, retail: money.nullable(), stall: money.nullable(), wholesale: money.nullable(),
})
const productSchema = z.object({
  id: idSchema.optional(), name: label, sku: label, category: label, material: label,
  image: z.union([z.literal(''), z.url({protocol: /^https$/}).max(2048)]),
  variants: z.array(variantSchema).min(1).max(25),
  cost: costSchema,
  margin: settingsSchema.shape.margin.optional(),
})
export type ProductInput = z.input<typeof productSchema>
export const getSettings = async (db: Database) => {
  const row = await sql(db, 'SELECT value FROM business_settings WHERE id=1').first<{value:string}>()
  return row ? settingsSchema.parse(JSON.parse(row.value)) : defaults
}
export async function saveSettings(db: Database, body: unknown, actor: string) {
  const config = settingsSchema.parse(body)
  await auditedBatch(db,actor,[
    sql(db, `INSERT INTO business_settings(id,value) VALUES (1,?)
      ON CONFLICT(id) DO UPDATE SET value=excluded.value,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`, JSON.stringify(config)),
    audit(db, actor, 'settings.update', '1'),
  ])
  return config
}

const variantsQuery = `(SELECT json_group_array(json_object('id',v.id,'name',v.name,'retail',v.retail_paise,
  'stall',v.stall_paise,'wholesale',v.wholesale_paise,'available',s.available))
  FROM product_variants v LEFT JOIN stock s ON s.variant_id=v.id WHERE v.product_id=p.id AND v.active=1) AS variants`

const productQuery = `SELECT p.*,c.snapshot,c.unit_paise,CASE WHEN ${eligibleProductSQL('p')} THEN 1 ELSE 0 END AS sale_ready,
  ${variantsQuery}
  FROM products p LEFT JOIN product_costing_versions c ON c.product_id=p.id AND c.version=(SELECT MAX(version) FROM product_costing_versions WHERE product_id=p.id)`

export async function listProducts(db: Database) {
  return (await all<{id:string;name:string;archived:number;sale_ready:number;unit_paise:number|null;snapshot:string|null;variants:string;[key:string]:string|number|null}>(db, productQuery + ' ORDER BY p.name,p.sku')).map(row => ({
    ...row, storefront_details: row.storefront_details ? JSON.parse(String(row.storefront_details)) : null,
    snapshot: row.snapshot ? JSON.parse(row.snapshot) : null, variants: JSON.parse(String(row.variants)),
  }))
}

export async function listQuickProducts(db:Database) {
  const rows=await all<{id:string;variants:string}>(db,`SELECT p.id,p.name,p.sku,p.category,p.image_url,p.archived,p.lifecycle,p.fulfilment,
    ${variantsQuery} FROM products p WHERE p.archived=0 ORDER BY p.name,p.sku`)
  return rows.map(row=>({...row,variants:JSON.parse(row.variants)}))
}

export async function saveProduct(db: Database, body: unknown, actor: string) {
  const input = productSchema.parse(body)
  const existing = input.id ? await sql(db, 'SELECT id FROM products WHERE id=?', input.id).first() : null
  if (input.id && !existing) throw new HttpError(404, 'Product not found.')
  const oldVariants = input.id ? await all<{id:string}>(db, 'SELECT id FROM product_variants WHERE product_id=?', input.id) : []
  const variantIds = input.variants.flatMap(variant => variant.id ? [variant.id] : [])
  if (new Set(variantIds).size !== variantIds.length || variantIds.some(id => !oldVariants.some(v => v.id === id))) {
    throw new HttpError(400, 'Invalid product variant.')
  }
  const id = input.id ?? crypto.randomUUID()
  const businessSettings = await getSettings(db)
  const settings = input.margin===undefined ? businessSettings : {...businessSettings,margin:input.margin}
  const filament = await costingFilament(db,input.cost.materials??[])
  const result = calculate(input.cost, settings, filament)
  const snapshot = JSON.stringify({cost: input.cost, settings, result, filament})
  const data = [input.name, input.sku, input.category, input.material, input.image || null]
  const product = existing
    ? sql(db, `UPDATE products SET name=?,sku=?,category=?,material=?,image_url=?,lifecycle=CASE WHEN lifecycle='costing_pending' THEN 'ready_for_sale' ELSE lifecycle END,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`, ...data, id)
    : sql(db, 'INSERT INTO products(name,sku,category,material,image_url,id) VALUES (?,?,?,?,?,?)', ...data, id)
  await auditedBatch(db,actor,[
    product,
    sql(db, 'UPDATE product_variants SET active=0 WHERE product_id=?', id),
    ...input.variants.map(variant => sql(db, `INSERT INTO product_variants(id,product_id,name,retail_paise,stall_paise,wholesale_paise)
      VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,retail_paise=excluded.retail_paise,
      stall_paise=excluded.stall_paise,wholesale_paise=excluded.wholesale_paise,active=1`,
    variant.id ?? crypto.randomUUID(), id, variant.name, variant.retail, variant.stall, variant.wholesale)),
    sql(db, 'INSERT INTO product_costing_versions(product_id,snapshot,unit_paise,actor) VALUES (?,?,?,?)', id, snapshot, result.unit, actor),
    audit(db, actor, existing ? 'product.update' : 'product.create', id),
  ])
  return {id}
}
