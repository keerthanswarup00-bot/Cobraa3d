import { z } from 'zod'
import { money } from '../src/costing.ts'
import { all,audit,HttpError,sql,type Database } from './db.ts'
import { idSchema } from './validation.ts'
import { auditedBatch } from './audit-changes.ts'

export async function refundDetails(db:Database,id:string) {
  const [items,refunds]=await Promise.all([
    all(db,`SELECT i.id,i.name,i.quantity,i.variant_id,
      COALESCE((SELECT SUM(r.return_quantity) FROM sale_refunds r WHERE r.sale_item_id=i.id),0) AS returned
      FROM sale_items i WHERE i.sale_id=? ORDER BY i.rowid`,id),
    all(db,'SELECT * FROM sale_refunds WHERE sale_id=? ORDER BY created_at DESC,id',id),
  ])
  return {items,refunds}
}
export async function refundSale(db:Database,sale:string,body:unknown,actor:string) {
  const input=z.object({id:idSchema,item:idSchema.nullable(),replacement:idSchema.nullable(),amount:money,
    quantity:z.number().int().min(0).max(100_000),method:z.enum(['upi','cash','card']),reason:z.string().trim().min(1).max(1000)}).parse(body)
  const previous=()=>sql(db,'SELECT * FROM sale_refunds WHERE id=?',input.id).first()
  const retry=(row:Awaited<ReturnType<typeof previous>>)=>{
    if(!row)return false
    if(row.sale_id!==sale||row.sale_item_id!==input.item||row.replacement_sale_id!==input.replacement||
      row.amount_paise!==input.amount||row.return_quantity!==input.quantity||row.method!==input.method||row.reason!==input.reason)
      throw new HttpError(409,'This refund ID already belongs to a different entry.')
    return true
  }
  if(retry(await previous()))return {id:input.id}
  if(!input.amount&&!input.quantity&&!input.replacement)throw new HttpError(400,'Enter a refund, returned units, or a replacement sale.')
  if(input.quantity&&!input.item)throw new HttpError(400,'Choose which item is returning to stock.')
  try {
    await auditedBatch(db,actor,[
      sql(db,`INSERT INTO sale_refunds(id,sale_id,sale_item_id,replacement_sale_id,amount_paise,return_quantity,method,reason,actor)
        VALUES (?,?,?,?,?,?,?,?,?)`,input.id,sale,input.item,input.replacement,input.amount,input.quantity,input.method,input.reason,actor),
      ...(input.quantity?[sql(db,`INSERT INTO inventory_movements(id,variant_id,physical_delta,reserved_delta,kind,source_id,notes,actor)
        SELECT ?,variant_id,?,0,'return',?,?,? FROM sale_items WHERE id=?`,crypto.randomUUID(),input.quantity,input.id,input.reason,actor,input.item)]:[]),
      audit(db,actor,input.replacement?'sale.exchange':'sale.refund',sale),
    ])
  } catch(error) {
    if(!retry(await previous())) {
      if(error instanceof Error&&/Refund exceeds|Return quantity exceeds|replacement sale was undone/.test(error.message))
        throw new HttpError(409,error.message.replace(/^D1_ERROR: /,'').replace(/: SQLITE_CONSTRAINT.*$/,''))
      throw error
    }
  }
  return {id:input.id}
}
