import { z } from 'zod'
import { money,units } from '../src/costing.ts'
import { all,audit,HttpError,sql,type Database } from './db.ts'
import { idSchema,label } from './validation.ts'

const nullable=idSchema.nullable()
const notes=z.string().trim().max(2000)
const phone=z.string().regex(/^\+?[0-9]{7,15}$/)
export const customers=(db:Database)=>all(db,`SELECT c.id,c.name,c.phone,
  (SELECT COUNT(*) FROM pre_orders WHERE customer_id=c.id) AS orders,
  (SELECT COUNT(*) FROM sales s LEFT JOIN pre_orders o ON o.id=s.order_id WHERE s.voided_at IS NULL
    AND COALESCE(s.customer_id,o.customer_id)=c.id) AS sales,
  (SELECT COALESCE(SUM((SELECT SUM(i.quantity*i.price_paise-i.discount_paise) FROM pre_order_items i WHERE i.order_id=o.id)-
      (SELECT COALESCE(SUM(p.amount_paise),0) FROM payments p WHERE p.order_id=o.id)),0)
    FROM pre_orders o WHERE o.customer_id=c.id AND o.delivery_status<>'cancelled'
      AND NOT EXISTS(SELECT 1 FROM sales WHERE order_id=o.id))+
  (SELECT COALESCE(SUM(r.amount_paise-(SELECT COALESCE(SUM(amount_paise),0) FROM opening_collections WHERE receivable_id=r.id)),0)
    FROM opening_receivables r WHERE r.customer_id=c.id) AS balance
  FROM customers c ORDER BY c.name,c.id`)
export async function saveCustomer(db:Database,body:unknown,actor:string) {
  const input=z.object({name:label,phone}).parse(body)
  const existing=await sql(db,'SELECT id FROM customers WHERE phone=? ORDER BY created_at LIMIT 1',input.phone).first()
  if(existing) throw new HttpError(409,'A customer already uses this phone number.')
  const id=crypto.randomUUID()
  await db.batch([sql(db,'INSERT INTO customers(id,name,phone) VALUES (?,?,?)',id,input.name,input.phone),
    audit(db,actor,'customer.create',id)])
  return {id}
}
export const quotations=(db:Database)=>all(db,`SELECT q.*,c.name AS customer,c.phone,(SELECT order_id FROM quotation_orders WHERE quotation_id=q.id) AS order_id FROM quotations q
  JOIN customers c ON c.id=q.customer_id ORDER BY q.created_at DESC,q.id`)
export async function saveQuotation(db:Database,body:unknown,actor:string) {
  const input=z.object({customer:idSchema,product:nullable,description:label,quantity:units,total:money.nullable(),notes}).parse(body)
  const id=crypto.randomUUID()
  await db.batch([sql(db,`INSERT INTO quotations(id,customer_id,description,product_id,quantity,total_paise,notes)
    VALUES (?,?,?,?,?,?,?)`,id,input.customer,input.description,input.product,input.quantity,input.total,input.notes),
    audit(db,actor,'quotation.create',id)])
  return {id}
}
export async function statusQuotation(db:Database,id:string,body:unknown,actor:string) {
  const {status,total}=z.object({status:z.enum(['draft','sent','accepted','cancelled']),total:money.nullable()}).parse(body)
  const quote=await sql(db,'SELECT q.total_paise,(SELECT order_id FROM quotation_orders WHERE quotation_id=q.id) AS order_id FROM quotations q WHERE q.id=?',id).first()
  if(!quote) throw new HttpError(404,'Quotation not found.')
  if(quote.order_id) throw new HttpError(409,'A quotation linked to an order cannot be changed.')
  if(status==='accepted'&&total===null) throw new HttpError(409,'An agreed price is required before accepting this quotation.')
  await db.batch([sql(db,'UPDATE quotations SET status=?,total_paise=? WHERE id=?',status,total,id),audit(db,actor,'quotation.'+status,id)])
  return {id}
}

export const printerList=(db:Database)=>all(db,'SELECT id,name,active FROM printers ORDER BY name')
export async function savePrinter(db:Database,body:unknown,actor:string) {
  const {name}=z.object({name:label}).parse(body)
  const id=crypto.randomUUID()
  await db.batch([sql(db,'INSERT INTO printers(id,name) VALUES (?,?)',id,name),audit(db,actor,'printer.create',id)])
  return {id}
}
export const productionQueue=(db:Database)=>all(db,`SELECT j.*,p.name AS product,v.name AS variant,r.name AS printer
  FROM production_jobs j JOIN product_variants v ON v.id=j.variant_id JOIN products p ON p.id=v.product_id
  LEFT JOIN printers r ON r.id=j.printer_id ORDER BY j.created_at DESC,j.id`)
export async function createJob(db:Database,body:unknown,actor:string) {
  const input=z.object({variant:idSchema,order:nullable,printer:nullable,quantity:units,estimated:z.number().int().nonnegative().max(600000).nullable(),
    materials:z.string().trim().max(2000),notes}).parse(body)
  if(input.order&&!await sql(db,'SELECT id FROM pre_order_items WHERE order_id=? AND variant_id=?',input.order,input.variant).first())
    throw new HttpError(409,'Select the variant listed on the linked pre-order.')
  const id=crypto.randomUUID()
  await db.batch([sql(db,`INSERT INTO production_jobs(id,variant_id,order_id,printer_id,quantity,estimated_minutes,materials,notes)
    VALUES (?,?,?,?,?,?,?,?)`,id,input.variant,input.order,input.printer,input.quantity,input.estimated,input.materials,input.notes),
    audit(db,actor,'production.job.create',id)])
  return {id}
}
export async function updateJob(db:Database,id:string,body:unknown,actor:string) {
  const input=z.object({status:z.enum(['queued','printing','failed','completed','cancelled']),batch:nullable}).parse(body)
  const job=await sql(db,'SELECT variant_id,quantity,batch_id FROM production_jobs WHERE id=?',id).first()
  if(!job) throw new HttpError(404,'Production job not found.')
  if(job.batch_id) throw new HttpError(409,'A job with a recorded production outcome cannot be changed.')
  if(input.status==='completed'||input.status==='failed') {
    const batch=input.batch?await sql(db,'SELECT variant_id,quantity,kind FROM production_batches WHERE id=?',input.batch).first():null
    if(!batch||batch.variant_id!==job.variant_id||batch.kind!==(input.status==='completed'?'finished':'failed')||
      (input.status==='completed'&&batch.quantity!==job.quantity))
      throw new HttpError(409,'Select a matching recorded batch for this production outcome.')
  } else if(input.batch) throw new HttpError(400,'Link actual batches only when recording a completed or failed outcome.')
  await db.batch([sql(db,'UPDATE production_jobs SET status=?,batch_id=? WHERE id=? AND batch_id IS NULL',
    input.status,input.batch,id),audit(db,actor,'production.job.'+input.status,id)])
  return {id}
}

export const openingReceivables=(db:Database)=>all(db,`SELECT r.*,c.name AS customer,
  r.amount_paise-COALESCE((SELECT SUM(p.amount_paise) FROM opening_collections p WHERE p.receivable_id=r.id),0) AS balance
  FROM opening_receivables r JOIN customers c ON c.id=r.customer_id ORDER BY r.opened_on DESC,r.id`)
export async function setOpeningBalance(db:Database,body:unknown,actor:string) {
  const input=z.object({customer:idSchema,date:z.iso.date(),amount:money.positive(),reference:label}).parse(body)
  const id=crypto.randomUUID()
  await db.batch([sql(db,'INSERT INTO opening_receivables(id,customer_id,opened_on,amount_paise,reference,actor) VALUES (?,?,?,?,?,?)',
    id,input.customer,input.date,input.amount,input.reference,actor),audit(db,actor,'opening.receivable',id)])
  return {id}
}
export async function collectOpeningBalance(db:Database,id:string,body:unknown,actor:string) {
  const input=z.object({id:idSchema,date:z.iso.date(),amount:money.positive(),method:z.enum(['upi','cash','card','bank'])}).parse(body)
  const previous=()=>sql(db,'SELECT * FROM opening_collections WHERE id=?',input.id).first()
  try {
    await db.batch([sql(db,'INSERT INTO opening_collections(id,receivable_id,received_on,amount_paise,method,actor) VALUES (?,?,?,?,?,?)',
      input.id,id,input.date,input.amount,input.method,actor),audit(db,actor,'opening.collection',id)])
  } catch(error) {
    const row=await previous()
    if(row&&row.receivable_id===id&&row.received_on===input.date&&row.amount_paise===input.amount&&row.method===input.method)return {id:input.id}
    if(error instanceof Error&&error.message.includes('Collection exceeds'))throw new HttpError(409,'Collection exceeds the opening balance or predates it.')
    throw error
  }
  return {id:input.id}
}
