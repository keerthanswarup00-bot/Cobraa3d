import { z } from 'zod'
import { money,units } from '../src/costing.ts'
import { idSchema,label } from './validation.ts'
import { all,audit,HttpError,sql,type Database } from './db.ts'
import { requireVersion,versioned } from './ledger.ts'

const weight=z.number().int().min(0).max(100_000_000)
const notes=z.string().trim().min(1).max(2000)
export const purchaseSchema=z.object({
  brand:label,material:label,colour:label,purchasedOn:z.iso.date(),supplier:label,
  net:weight.positive(),cost:money,low:weight,opening:z.boolean().optional(),
}).refine(value=>value.low<=value.net,{path:['low'],message:'Low-stock threshold exceeds net weight.'})

export function spoolStatement(db:Database,id:string,version:number,entry:unknown) {
  const p=purchaseSchema.parse(entry)
  return versioned(db,'filament_spools',id,version,{
    brand:p.brand,material:p.material,colour:p.colour,purchased_on:p.purchasedOn,supplier:p.supplier,net_mg:p.net,cost_paise:p.cost,low_mg:p.low,...(p.opening===undefined?{}:{opening:Number(p.opening)}),
  })
}
export async function saveSpool(db:Database,body:unknown,actor:string) {
  const edit=z.object({id:idSchema.optional(),version:z.number().int().nonnegative().default(0)}).parse(body)
  const id=edit.id??crypto.randomUUID()
  await requireVersion(db,'filament_spools',id,edit.version)
  await db.batch([spoolStatement(db,id,edit.version,body),audit(db,actor,edit.version?'spool.update':'spool.purchase',id)])
  return {id,version:edit.version+1}
}

export const filamentHistory=`SELECT m.*,s.brand,s.material,s.colour FROM filament_movements m
  JOIN filament_spools s ON s.id=m.spool_id`
export const productionLog=`SELECT b.*,p.name AS product,v.name AS variant,
  COALESCE((SELECT sum(m.cost_paise) FROM filament_movements m WHERE m.batch_id=b.id),0) AS filament_paise
  FROM production_batches b JOIN product_variants v ON v.id=b.variant_id JOIN products p ON p.id=v.product_id`
export const costingDepreciation=(variant:string)=>`(SELECT CAST(ROUND(
  1.0*json_extract(c.snapshot,'$.result.expenses.depreciation')/json_extract(c.snapshot,'$.cost.quantity')) AS INTEGER)
  FROM product_variants v JOIN product_costing_versions c ON c.product_id=v.product_id
  WHERE v.id=${variant} ORDER BY c.version DESC LIMIT 1)`
export const batchDepreciation=(variant:string,fallback:string)=>`CASE WHEN EXISTS(
  SELECT 1 FROM production_batches WHERE variant_id=${variant} AND kind='finished')
  THEN (SELECT depreciation_paise FROM production_batches WHERE variant_id=${variant} AND kind='finished'
    ORDER BY created_at DESC,rowid DESC LIMIT 1) ELSE ${fallback} END`
export const latestBatchCost=(variant:string)=>`(SELECT b.cost_paise FROM production_batches b
  WHERE b.variant_id=${variant} AND b.kind='finished' ORDER BY b.created_at DESC,b.rowid DESC LIMIT 1)`

export async function adjustSpool(db:Database,id:string,body:unknown,actor:string) {
  const entry=z.object({id:idSchema,delta:z.number().int().min(-100_000_000).max(100_000_000).refine(x=>x!==0),notes}).parse(body)
  try {
    await db.batch([
      sql(db,`INSERT INTO filament_movements(id,spool_id,adjustment_mg,cost_paise,notes,actor)
        VALUES (?,?,?,(SELECT CAST(ROUND(ABS(?)*1.0*cost_paise/net_mg) AS INTEGER) FROM filament_spools WHERE id=?),?,?)`,
      entry.id,id,entry.delta,entry.delta,id,entry.notes,actor),
      audit(db,actor,'spool.adjust',id),
    ])
  } catch(error) {
    const prior=await sql(db,'SELECT spool_id,adjustment_mg,notes FROM filament_movements WHERE id=?',entry.id).first()
    if (!prior) throw error
    if (prior.spool_id!==id||prior.adjustment_mg!==entry.delta||prior.notes!==entry.notes) throw new HttpError(409,'Adjustment ID is already in use.')
  }
  return {id:entry.id}
}

const usage=z.object({spool:idSchema,model:weight,supports:weight,purge:weight,failed:weight}).refine(
  line=>line.model+line.supports+line.purge+line.failed>0,{message:'Each selected spool needs a consumption weight.'})
const productionSchema=z.object({
  id:idSchema,variant:idSchema,kind:z.enum(['finished','failed']),quantity:units,notes,
  materials:z.array(usage).min(1).max(24),
}).superRefine((value,ctx)=>{
  if(new Set(value.materials.map(m=>m.spool)).size!==value.materials.length)
    ctx.addIssue({code:'custom',path:['materials'],message:'Use one row per spool.'})
  if(value.kind==='finished'&&!value.materials.some(m=>m.model>0))
    ctx.addIssue({code:'custom',path:['materials'],message:'Enter model weight for the finished units.'})
  if(value.kind==='failed'&&value.materials.some(m=>m.model>0))
    ctx.addIssue({code:'custom',path:['materials'],message:'Use failed-print or waste weight for a failed run.'})
})
export async function recordProduction(db:Database,body:unknown,actor:string) {
  const input=productionSchema.parse(body)
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(input))))
  const hash=Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')
  const prior=()=>sql(db,'SELECT request_hash FROM production_batches WHERE id=?',input.id).first()
  const same=(row:{request_hash?:unknown})=>{
    if(row.request_hash!==hash) throw new HttpError(409,'Production batch ID belongs to a different run.')
    return {id:input.id}
  }
  const found=await prior()
  if(found) return same(found)
  try {
    await db.batch([
      sql(db,`INSERT INTO production_batches(id,variant_id,quantity,cost_paise,notes,kind,request_hash)
        VALUES(?,?,?,(SELECT CASE WHEN ?='failed' THEN 0
          ELSE CAST((CAST(json_extract(c.snapshot,'$.result.batch')-json_extract(c.snapshot,'$.result.expenses.filament') AS INTEGER)
          +CAST(json_extract(c.snapshot,'$.cost.quantity') AS INTEGER)-1)/CAST(json_extract(c.snapshot,'$.cost.quantity') AS INTEGER) AS INTEGER)
          END FROM product_variants v JOIN product_costing_versions c ON c.product_id=v.product_id
          WHERE v.id=? ORDER BY c.version DESC LIMIT 1),?,?,?)`,
        input.id,input.variant,input.quantity,input.kind,input.variant,input.notes,input.kind,hash),
      ...(input.kind==='finished'?[sql(db,`UPDATE production_batches SET depreciation_paise=${costingDepreciation('production_batches.variant_id')} WHERE id=?`,input.id)]:[]),
      ...input.materials.map(m=>sql(db,`INSERT INTO filament_movements(id,spool_id,batch_id,model_mg,supports_mg,purge_mg,failed_mg,cost_paise,notes,actor)
        VALUES(?,?,?,?,?,?,?,(SELECT CAST(ROUND(?*1.0*cost_paise/net_mg) AS INTEGER) FROM filament_spools WHERE id=?),?,?)`,
        crypto.randomUUID(),m.spool,input.id,m.model,m.supports,m.purge,m.failed,m.model+m.supports+m.purge+m.failed,m.spool,input.notes,actor)),
      sql(db,`UPDATE production_batches SET cost_paise=cost_paise+
        (SELECT (SUM(cost_paise)+production_batches.quantity-1)/production_batches.quantity FROM filament_movements WHERE batch_id=?)
        WHERE id=?`,input.id,input.id),
      ...(input.kind==='finished'?[sql(db,`INSERT INTO inventory_movements(id,variant_id,physical_delta,kind,source_id,notes,actor)
        VALUES (?,?,?,'production',?,?,?)`,crypto.randomUUID(),input.variant,input.quantity,input.id,input.notes,actor)]:[]),
      audit(db,actor,'production.'+input.kind,input.id),
    ])
  } catch(error) {
    const existing=await prior()
    if(existing) return same(existing)
    throw error
  }
  return {id:input.id}
}

export async function costingFilament(db:Database,materials:{spool:string;grams:number}[]) {
  if(!materials.length) return undefined
  const ids=[...new Set(materials.map(line=>line.spool))]
  const spools=await all<{id:string;brand:string;material:string;colour:string;net_mg:number;cost_paise:number}>(db,
    `SELECT id,brand,material,colour,net_mg,cost_paise FROM filament_spools WHERE id IN (${ids.map(()=>'?').join(',')})`,...ids)
  const byId=new Map(spools.map(spool=>[spool.id,spool]))
  return materials.map(line=>{
    const spool=byId.get(line.spool)
    if(!spool) throw new HttpError(400,'One of the costing spools no longer exists.')
    return {spool:line.spool,grams:line.grams,brand:spool.brand,material:spool.material,colour:spool.colour,
      rate:spool.cost_paise*1000/spool.net_mg}
  })
}
