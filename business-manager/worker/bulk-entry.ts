import { z } from 'zod'
import { bulkFields,bulkLimit,openingStockReason } from '../src/bulk-fields.ts'
import { calculate,costSchema,money,units } from '../src/costing.ts'
import { auditedBatch } from './audit-changes.ts'
import { getSettings } from './catalogue.ts'
import { all,audit,HttpError,sql,type Database,type Statement } from './db.ts'

const bodySchema=z.object({kind:z.enum(['price','stock','costing']),rows:z.array(z.array(z.string().trim().max(150))).min(1).max(bulkLimit)})
const price=z.string().regex(/^\d+(\.\d{1,2})?$/,'Enter a nonnegative rupee amount with up to 2 decimals.')
  .transform(value=>Math.round(Number(value)*100)).pipe(money)
const optionalPrice=z.union([z.literal('').transform(()=>null),price])
const integer=z.string().regex(/^\d+$/,'Enter a whole number.').transform(Number)
const idSchema=z.string().toLowerCase().pipe(z.uuid())
const priceRow=z.tuple([idSchema,optionalPrice,optionalPrice,optionalPrice])
const stockRow=z.tuple([idSchema,integer.pipe(units),z.literal(openingStockReason)])
const costingRow=z.tuple([idSchema,price,z.string().regex(/^\d+(\.\d{1,3})?$/).transform(Number),
  integer,integer,integer,price])
type Normalized={id:string;payload:unknown;statements:Statement[]}

async function prepare(db:Database,body:unknown,actor:string) {
  const {kind,rows}=bodySchema.parse(body)
  const errors:{row:number;message:string}[]=[]
  const results:Normalized[]=[]
  const seen=new Set<string>()
  const ids=JSON.stringify(rows.map(row=>row[0]?.toLowerCase()))
  const variants=kind==='costing'?[]:await all<{id:string}>(db,`SELECT v.id FROM product_variants v JOIN products p ON p.id=v.product_id
    WHERE v.id IN (SELECT value FROM json_each(?)) AND v.active=1 AND p.archived=0`,ids)
  const products=kind==='costing'?await all<{id:string;snapshot:string|null}>(db,`SELECT p.id,
    (SELECT snapshot FROM product_costing_versions WHERE product_id=p.id ORDER BY version DESC LIMIT 1) AS snapshot
    FROM products p WHERE p.id IN (SELECT value FROM json_each(?)) AND p.archived=0`,ids):[]
  const settings=kind==='costing'?await getSettings(db):null

  for(const [index,row] of rows.entries()) {
    try {
      if(row.length!==bulkFields[kind].length) throw new Error('Wrong number of columns.')
      const id=idSchema.parse(row[0])
      if(seen.has(id)) throw new Error('This target appears more than once.')
      seen.add(id)
      if(kind!=='costing'&&!variants.some(variant=>variant.id===id)) throw new Error('Choose an active catalogue variant.')
      if(kind==='price') {
        const [,retail,stall,wholesale]=priceRow.parse(row)
        results.push({id,payload:[retail,stall,wholesale],statements:[
          sql(db,'UPDATE product_variants SET retail_paise=?,stall_paise=?,wholesale_paise=? WHERE id=?',retail,stall,wholesale,id),
        ]})
      } else if(kind==='stock') {
        const [,quantity,reason]=stockRow.parse(row)
        results.push({id,payload:[quantity,reason],statements:[
          sql(db,`INSERT INTO inventory_movements(id,variant_id,physical_delta,kind,source_id,notes,actor)
            VALUES (?,?,?,'adjustment',?,?,?)`,crypto.randomUUID(),id,quantity,crypto.randomUUID(),reason,actor),
        ]})
      } else if(settings) {
        const product=products.find(product=>product.id===id)
        if(!product) throw new Error('Choose an active catalogue product.')
        const [,filamentRate,grams,hours,minutes,quantity,packaging]=costingRow.parse(row)
        const previous=product.snapshot?JSON.parse(product.snapshot).cost:null
        if(previous?.materials?.length) throw new Error('Edit spool-based costing in the costing form.')
        const cost=costSchema.parse({magnets:0,rods:0,lighting:0,accessories:0,labourApplies:false,labourHours:settings.labourHours,labourRate:null,
          ...previous,filamentRate,grams,hours,minutes,quantity,packaging})
        const result=calculate(cost,settings)
        results.push({id,payload:[filamentRate,grams,hours,minutes,quantity,packaging],statements:[
          sql(db,'INSERT INTO product_costing_versions(product_id,snapshot,unit_paise,actor) VALUES (?,?,?,?)',
            id,JSON.stringify({cost,settings,result}),result.unit,actor),
          sql(db,`UPDATE products SET lifecycle='ready_for_sale' WHERE id=? AND lifecycle='costing_pending'`,id),
        ]})
      }
    } catch(error) {
      const message=error instanceof z.ZodError?error.issues.map(issue=>issue.message).join(' '):
        error instanceof Error?error.message:'Invalid row.'
      errors.push({row:index+1,message})
    }
  }
  const canonical=results.toSorted((a,b)=>a.id.localeCompare(b.id)).map(({id,payload})=>[id,payload])
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([kind,canonical])))
  const token=Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('')
  return {kind,token,errors,results}
}

export async function previewBulk(db:Database,body:unknown,actor:string) {
  const {token,errors,results}=await prepare(db,body,actor)
  return {token,errors,valid:results.length}
}

export async function applyBulk(db:Database,body:unknown,actor:string) {
  const input=bodySchema.extend({token:z.string().regex(/^[a-f0-9]{64}$/)}).parse(body)
  const result=await prepare(db,input,actor)
  if(result.errors.length||result.token!==input.token) throw new HttpError(409,'Preview and correct the rows before applying any changes.')
  const already=()=>sql(db,'SELECT id FROM bulk_imports WHERE id=?',result.token).first()
  if(await already()) return {applied:0,duplicate:true}
  try {
    await auditedBatch(db,actor,[
      sql(db,'INSERT INTO bulk_imports(id,kind,actor,row_count) VALUES (?,?,?,?)',result.token,result.kind,actor,result.results.length),
      ...result.results.flatMap(row=>row.statements),
      audit(db,actor,'catalogue.bulk.'+result.kind,result.token),
    ])
  } catch(error) {
    if(await already()) return {applied:0,duplicate:true}
    throw error
  }
  return {applied:result.results.length,duplicate:false}
}
