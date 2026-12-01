import { z } from 'zod'
import { all,audit,HttpError,sql,type Database } from './db.ts'
import { idSchema,label } from './validation.ts'

export const lifecycles=['concept','prototype','costing_pending','ready_for_sale','active','archived'] as const
export const fulfilments=['ready_stock','made_to_order','custom_product','display_sample'] as const
export const eligibleProductSQL=(alias:string)=>`${alias}.archived=0 AND ${alias}.lifecycle IN ('ready_for_sale','active') AND ${alias}.fulfilment<>'display_sample'`

export async function setProductLifecycle(db:Database,body:unknown,actor:string) {
  const input=z.object({ids:z.array(idSchema).min(1).max(50),lifecycle:z.enum(lifecycles),fulfilment:z.enum(fulfilments).optional()}).parse(body)
  const ids=[...new Set(input.ids)]
  const slots=ids.map(()=>'?').join(',')
  const rows=await all<{id:string;costed:number}>(db,`SELECT p.id,EXISTS(SELECT 1 FROM product_costing_versions WHERE product_id=p.id) AS costed
    FROM products p WHERE p.id IN (${slots})`,...ids)
  if(rows.length!==ids.length) throw new HttpError(404,'A selected product no longer exists.')
  if(['ready_for_sale','active'].includes(input.lifecycle)&&rows.some(row=>!row.costed))
    throw new HttpError(409,'Save a costing for each product before marking it ready for sale.')
  await db.batch([
    sql(db,`UPDATE products SET lifecycle=?,archived=?,fulfilment=COALESCE(?,fulfilment),updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id IN (${slots})`,input.lifecycle,Number(input.lifecycle==='archived'),input.fulfilment??null,...ids),
    ...ids.map(id=>audit(db,actor,'product.lifecycle.'+input.lifecycle,id)),
  ])
  return {updated:ids.length}
}

export async function requireSellable(db:Database,ids:string[],stall=false) {
  const unique=[...new Set(ids)]
  const found=await all(db,`SELECT v.id FROM product_variants v JOIN products p ON p.id=v.product_id
    WHERE v.id IN (${unique.map(()=>'?').join(',')}) AND v.active=1 AND ${eligibleProductSQL('p')}
      AND EXISTS(SELECT 1 FROM product_costing_versions WHERE product_id=p.id)
      ${stall?"AND p.fulfilment='ready_stock'":''}`,...unique)
  if(!stall && found.length!==unique.length && await sql(db,`SELECT 1 FROM product_variants v
    WHERE v.id IN (${unique.map(()=>'?').join(',')}) AND NOT EXISTS
    (SELECT 1 FROM product_costing_versions c WHERE c.product_id=v.product_id)`,...unique).first())
    throw new HttpError(409,'Costing needed. Add a costing in Catalogue before creating this pre-order.')
  if(found.length!==unique.length) throw new HttpError(409,stall?
    'A sale item is no longer eligible. Use active, costed ready-stock products.':
    'This product needs an active sale status and a saved costing. Use a quotation while costing is incomplete.')
}

export const onboardingNames=['business','history','sheets','filament','costing','stock','balances','assets'] as const
export async function saveOnboarding(db:Database,body:unknown,actor:string) {
  const step=z.object({step:z.enum(onboardingNames),complete:z.boolean(),notes:z.string().trim().max(2000)}).parse(body)
  await db.batch([sql(db,`INSERT INTO onboarding_steps(step,complete,notes,updated_at,actor) VALUES (?,?,?,?,?)
    ON CONFLICT(step) DO UPDATE SET complete=excluded.complete,notes=excluded.notes,updated_at=excluded.updated_at,actor=excluded.actor`,
    step.step,Number(step.complete),step.notes,new Date().toISOString(),actor)])
  return {ok:true}
}

export async function savePreset(db:Database,body:unknown,actor:string) {
  const money=z.number().int().min(0).max(100_000_000)
  const preset=z.object({name:label,magnets:money,rods:money,lighting:money,accessories:money}).parse(body)
  const {name,...components}=preset
  const id=crypto.randomUUID()
  await db.batch([sql(db,'INSERT INTO accessory_presets(id,name,components) VALUES (?,?,?)',id,name,JSON.stringify(components)),
    audit(db,actor,'costing.preset',id)])
  return {id}
}
