import { auditedBatch } from './audit-changes.ts'
import { eligibleProductSQL,requireSellable } from './readiness.ts'
import { accountingRange } from './accounting.ts'
import { z } from 'zod'
import { batchDepreciation,costingDepreciation,latestBatchCost } from './filament.ts'
import { money, units } from '../src/costing.ts'
import { idSchema, label } from './catalogue.ts'
import { all, audit, HttpError, sql, type Database, type Row, type Statement } from './db.ts'

const uuid = () => crypto.randomUUID()
const nullableId = idSchema.nullable()
const note = z.string().max(2000)
export const date = z.iso.date()
const method = z.enum(['upi','cash','card'])
const payment = z.object({method, amount: money.positive()})
const stockEvent = `SELECT COALESCE(json_group_object(variant_id,physical),'{}') FROM stock`
const currentCost = `SELECT c.unit_paise FROM product_costing_versions c WHERE c.product_id=p.id ORDER BY c.version DESC LIMIT 1`

function move(db: Database, variant: string, physical: number, reserved: number, kind: string, source: string, notes: string, actor: string) {
  return sql(db, `INSERT INTO inventory_movements(id,variant_id,physical_delta,reserved_delta,kind,source_id,notes,actor)
    VALUES (?,?,?,?,?,?,?,?)`, uuid(), variant, physical, reserved, kind, source, notes, actor)
}

const saleSchema = z.object({
  id: idSchema, event: nullableId,
  items: z.array(z.object({variant: idSchema, quantity: units, price: money, discount: money})).min(1).max(20),
  payments: z.array(payment).max(12),
  offlineReplay:z.literal(true).optional(),
  occurredAt:z.iso.datetime().optional(),
  customer:idSchema.optional(),
})

export async function completeSale(db: Database, body: unknown, actor: string) {
  const input = saleSchema.parse(body)
  const {offlineReplay,occurredAt,...transaction}=input
  if(occurredAt&&(!offlineReplay||Date.parse(occurredAt)>Date.now()+300_000))
    throw new HttpError(400,'The queued sale timestamp is invalid. Check the device clock.')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(transaction)))
  const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('')
  const existing = () => sql(db, 'SELECT id,request_hash,total_paise,voided_at FROM sales WHERE id=?', input.id).first()
  const verifyRetry = (row: Row) => {
    if (row.request_hash !== hash) throw new HttpError(409, 'This transaction ID belongs to a different sale.')
    if (row.voided_at) throw new HttpError(409, 'This sale was already undone. Start a new sale.')
    return {id: row.id, total_paise: row.total_paise}
  }
  const prior = await existing()
  if (prior) return verifyRetry(prior)
  let total = 0
  const variants = new Set<string>()
  for (const item of input.items) {
    const subtotal = item.price * item.quantity - item.discount
    if (subtotal < 0 || variants.has(item.variant)) throw new HttpError(400, 'Use one line per variant and keep discounts within the line total.')
    total += subtotal
    variants.add(item.variant)
  }
  if (input.payments.reduce((sum, entry) => sum + entry.amount, 0) !== total) {
    throw new HttpError(400, 'Payments must match the sale total.')
  }
  await requireSellable(db,input.items.map(item=>item.variant),true)
  try {
    await auditedBatch(db,actor,[
      sql(db, `INSERT INTO sales(id,event_id,request_hash,total_paise,offline_replay,customer_id,created_at)
        VALUES (?,?,?,?,?,?,COALESCE(?,strftime('%Y-%m-%dT%H:%M:%fZ','now')))`,
        input.id,input.event,hash,total,Number(Boolean(offlineReplay)),input.customer??null,occurredAt??null),
      ...input.items.flatMap(item => [
        sql(db, `INSERT INTO sale_items(id,sale_id,variant_id,name,quantity,price_paise,cost_paise,discount_paise,depreciation_paise)
          VALUES (?,?,?,(SELECT p.name || ' · ' || v.name FROM product_variants v JOIN products p ON p.id=v.product_id
          WHERE v.id=? AND v.active=1 AND ${eligibleProductSQL('p')} AND p.fulfilment='ready_stock'),?,?,(SELECT COALESCE(${latestBatchCost('v.id')},(${currentCost})) FROM product_variants v
          JOIN products p ON p.id=v.product_id WHERE v.id=?),?,
          (SELECT ${batchDepreciation('pv.id',costingDepreciation('pv.id'))} FROM product_variants pv WHERE pv.id=?))`,
        uuid(), input.id, item.variant, item.variant, item.quantity, item.price, item.variant, item.discount,item.variant),
        move(db, item.variant, -item.quantity, 0, 'sale', input.id, '', actor),
      ]),
      ...input.payments.map(p => sql(db, 'INSERT INTO payments(id,sale_id,method,amount_paise,created_at) SELECT ?,id,?,?,created_at FROM sales WHERE id=?', uuid(),p.method,p.amount,input.id)),
      audit(db, actor, 'sale.complete', input.id),
    ])
  } catch (error) {
    const concurrent = await existing()
    if (concurrent) return verifyRetry(concurrent)
    if(error instanceof Error&&error.message.includes('Offline sale stock conflict'))
      throw new HttpError(409,'Available stock changed. Review inventory before retrying this queued sale.')
    throw error
  }
  return {id: input.id, total_paise: total}
}

const lastPosSale = `SELECT id FROM sales WHERE order_id IS NULL ORDER BY created_at DESC,rowid DESC LIMIT 1`
const eligibleUndo = `NOT EXISTS(SELECT 1 FROM sale_refunds r WHERE r.sale_id=s.id OR r.replacement_sale_id=s.id) AND s.order_id IS NULL AND s.voided_at IS NULL AND s.id=(${lastPosSale})
  AND julianday(s.created_at)>julianday('now','-10 minutes')
  AND EXISTS(SELECT 1 FROM audit_log WHERE record_id=s.id AND action='sale.complete' AND actor=?)`

export async function undoSale(db:Database,id:string,actor:string) {
  const [result] = await auditedBatch(db,actor,[sql(db,`UPDATE sales AS s
    SET voided_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),voided_by=?
    WHERE s.id=? AND ${eligibleUndo} RETURNING id`,actor,id,actor)])
  if (!result.results.length) throw new HttpError(409,'Only the last POS sale you recorded can be undone within 10 minutes.')
  return {id}
}

export function undoableSale(db:Database,actor:string) {
  return sql(db,`SELECT s.id,strftime('%Y-%m-%dT%H:%M:%fZ',s.created_at,'+10 minutes') AS expires_at
    FROM sales s WHERE ${eligibleUndo}`,actor).first()
}

const orderSchema = z.object({
  customer: label, phone: z.string().regex(/^\+[1-9]\d{7,14}$/),
  event: nullableId, variant: nullableId, custom: z.string().trim().max(150), customCost: money.nullable(),
  customization: note, quantity: units, price: money, advance: money, method,
  deliveryOn: date, deliveryMethod: label, notes: note, reserve: z.boolean(),quotation:idSchema.optional(),
})

const quickOrderSchema = orderSchema.omit({
  price:true, deliveryOn:true, deliveryMethod:true, quotation:true, event:true, reserve:true, method:true,
}).extend({
  id:idSchema, total:money.positive(), deliveryOn:z.union([date,z.literal('')]), method:method.optional(),
})

export async function createOrder(db: Database, body: unknown, actor: string, quick = false) {
  const entry = quick ? quickOrderSchema.parse(body) : null
  const input = entry ? {...entry, event:null, reserve:false, quotation:undefined, deliveryMethod:'',
    price:Math.ceil(entry.total/entry.quantity), method:entry.method??'upi'} : orderSchema.parse(body)
  if (!input.variant && (!input.custom || (!entry && input.customCost === null)))
    throw new HttpError(400, entry ? 'Enter a custom product name.' : 'Enter a name and estimated unit cost for the custom product.')
  if (input.reserve && !input.variant) throw new HttpError(400, 'Custom items cannot reserve catalogue stock.')
  if(entry && (entry.advance>entry.total || (entry.advance>0&&!entry.method)))
    throw new HttpError(400,'Enter a payment method and an advance within the order total.')
  const id = entry?.id ?? uuid()
  const discount = entry ? input.quantity*input.price-entry.total : 0
  const hash = entry ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(JSON.stringify(entry)))),value=>value.toString(16).padStart(2,'0')).join('') : null
  const replay = async () => {
    if(!entry) return null
    const prior=await sql(db,'SELECT id,created_at,request_hash FROM pre_orders WHERE id=?',id).first()
    if(!prior) return null
    if(prior.request_hash!==hash) throw new HttpError(409,'This order ID was already used with different details.')
    return {id,created_at:prior.created_at}
  }
  const prior=await replay()
  if(prior) return prior
  if(input.variant && !entry) await requireSellable(db,[input.variant])
  const eligible = entry ? "p.archived=0 AND p.lifecycle IN ('costing_pending','ready_for_sale','active') AND p.fulfilment<>'display_sample'" : eligibleProductSQL('p')
  if(input.variant && entry && !await sql(db,`SELECT 1 FROM product_variants v JOIN products p ON p.id=v.product_id
    WHERE v.id=? AND v.active=1 AND ${eligible}`,input.variant).first())
    throw new HttpError(409,'This product is no longer available for orders.')
  const item = input.variant
    ? sql(db, `INSERT INTO pre_order_items(id,order_id,variant_id,name,quantity,price_paise,cost_paise,depreciation_paise,discount_paise,costing_pending)
      VALUES (?,?,?,(SELECT p.name || ' · ' || v.name FROM product_variants v JOIN products p ON p.id=v.product_id
        WHERE v.id=? AND v.active=1 AND ${eligible}),?,?,COALESCE((SELECT (${currentCost}) FROM product_variants v
        JOIN products p ON p.id=v.product_id WHERE v.id=?),0),${costingDepreciation('?')},?,
        CASE WHEN EXISTS(SELECT 1 FROM product_variants v JOIN product_costing_versions c ON c.product_id=v.product_id
          WHERE v.id=?) THEN 0 ELSE 1 END)`,
      uuid(),id,input.variant,input.variant,input.quantity,input.price,input.variant,input.variant,discount,input.variant)
    : sql(db, 'INSERT INTO pre_order_items(id,order_id,name,quantity,price_paise,cost_paise,discount_paise,costing_pending) VALUES (?,?,?,?,?,?,?,?)',
      uuid(),id,input.custom,input.quantity,input.price,input.customCost??0,discount,Number(input.customCost===null))
  const statements = [
    sql(db,`INSERT INTO customers(id,name,phone)
      SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM customers WHERE phone=?)`,uuid(),input.customer,input.phone,input.phone),
    sql(db, `INSERT INTO pre_orders(id,customer_id,event_id,customization,delivery_on,delivery_method,notes,request_hash)
      VALUES (?,(SELECT id FROM customers WHERE phone=? ORDER BY created_at,id LIMIT 1),?,?,?,?,?,?)`,
      id,input.phone,input.event,input.customization,input.deliveryOn,input.deliveryMethod,input.notes,hash),
    item,
  ]
  if (input.reserve && input.variant) statements.push(move(db, input.variant, 0, input.quantity, 'reserve', id, '', actor))
  if(input.quotation) statements.push(sql(db,'INSERT INTO quotation_orders(quotation_id,order_id) VALUES (?,?)',input.quotation,id))
  if (input.advance) statements.push(sql(db, 'INSERT INTO payments(id,order_id,method,amount_paise) VALUES (?,?,?,?)', uuid(), id, input.method, input.advance))
  try {
    await auditedBatch(db,actor,[...statements, audit(db, actor, 'order.create', id)])
  } catch(error) {
    const concurrent=await replay()
    if(concurrent) return concurrent
    throw error
  }
  return await replay() ?? {id}
}

export async function editOrder(db:Database,id:string,body:unknown,actor:string) {
  const input=z.object({customization:note,notes:note,deliveryOn:z.union([date,z.literal('')]),
    total:money.positive().optional(),customCost:money.optional(),applyCatalogueCost:z.literal(true).optional()}).parse(body)
  const order=await sql(db,'SELECT id FROM pre_orders WHERE id=?',id).first()
  if(!order) throw new HttpError(404,'Order not found.')
  const statements=[sql(db,'UPDATE pre_orders SET customization=?,notes=?,delivery_on=? WHERE id=?',
    input.customization,input.notes,input.deliveryOn,id)]
  if(input.total!==undefined) {
    if(await sql(db,'SELECT 1 FROM quotation_orders WHERE order_id=?',id).first())
      throw new HttpError(409,'The agreed price is fixed by the accepted quotation.')
    const items=await all<{id:string;quantity:number}>(db,'SELECT id,quantity FROM pre_order_items WHERE order_id=?',id)
    if(items.length!==1) throw new HttpError(409,'Only single-product orders support price edits.')
    const [item]=items
    const unit=Math.ceil(input.total/item.quantity)
    statements.push(sql(db,'UPDATE pre_order_items SET price_paise=?,discount_paise=? WHERE id=?',unit,unit*item.quantity-input.total,item.id))
  }
  if(input.customCost!==undefined) statements.push(sql(db,`UPDATE pre_order_items SET cost_paise=?,costing_pending=0
    WHERE order_id=? AND variant_id IS NULL AND costing_pending=1`,input.customCost,id))
  if(input.applyCatalogueCost && !await sql(db,`SELECT 1 FROM pre_order_items i JOIN product_variants v ON v.id=i.variant_id
    JOIN product_costing_versions c ON c.product_id=v.product_id WHERE i.order_id=? AND i.costing_pending=1`,id).first())
    throw new HttpError(409,'Save a costing for this product in Business Manager first.')
  if(input.applyCatalogueCost) statements.push(sql(db,`UPDATE pre_order_items AS i SET
    cost_paise=(SELECT (${currentCost}) FROM product_variants v JOIN products p ON p.id=v.product_id WHERE v.id=i.variant_id),
    depreciation_paise=${costingDepreciation('i.variant_id')},costing_pending=0
    WHERE i.order_id=? AND i.costing_pending=1 AND EXISTS (SELECT 1 FROM product_variants v
      JOIN product_costing_versions c ON c.product_id=v.product_id WHERE v.id=i.variant_id)`,id))
  await auditedBatch(db,actor,[...statements,audit(db,actor,'order.edit',id)])
  return {id}
}

export async function orderPayment(db: Database, id: string, body: unknown, actor: string) {
  const input = payment.extend({id: idSchema}).parse(body)
  try {
    await auditedBatch(db,actor,[
      sql(db, 'INSERT INTO payments(id,order_id,method,amount_paise) VALUES (?,?,?,?)', input.id, id, input.method, input.amount),
      audit(db, actor, 'order.payment', id),
    ])
  } catch (error) {
    const prior = await sql(db, 'SELECT order_id,method,amount_paise FROM payments WHERE id=?', input.id).first()
    if (!prior) throw error
    if (prior.order_id !== id || prior.method !== input.method || prior.amount_paise !== input.amount) {
      throw new HttpError(409, 'This payment ID belongs to a different payment.')
    }
  }
  return {id: input.id}
}

const release = (db: Database, id: string, actor: string) => sql(db, `INSERT INTO inventory_movements
  (id,variant_id,physical_delta,reserved_delta,kind,source_id,notes,actor)
  SELECT ? || variant_id,variant_id,0,-SUM(reserved_delta),'release',?,'',?
  FROM inventory_movements WHERE source_id=? AND kind IN ('reserve','release')
  GROUP BY variant_id HAVING SUM(reserved_delta)>0`, uuid(), id, actor, id)

export async function updateOrder(db: Database, id: string, body: unknown, actor: string) {
  const statuses = z.object({
    production: z.enum(['pending','in_progress','ready']),
    delivery: z.enum(['pending','dispatched','delivered','cancelled']),
  }).parse(body)
  const order = await sql(db, 'SELECT delivery_status FROM pre_orders WHERE id=?', id).first()
  if (!order) throw new HttpError(404, 'Order not found.')
  const statements: Statement[] = [
    sql(db, `UPDATE pre_orders SET production_status=?,delivery_status=?,
      cancelled_at=CASE WHEN ?='cancelled' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE NULL END WHERE id=?`,
      statuses.production,statuses.delivery,statuses.delivery,id),
    audit(db, actor, 'order.status', id),
  ]
  if (statuses.delivery === 'cancelled') statements.push(release(db, id, actor))
  await db.batch(statements)
  return {id}
}

export async function fulfilOrder(db: Database, id: string, actor: string) {
  const find = () => sql(db, 'SELECT id,total_paise FROM sales WHERE order_id=?', id).first()
  const existing = await find()
  if (existing) return existing
  const sale = uuid()
  try {
    await db.batch([
      sql(db, `INSERT INTO sales(id,event_id,order_id,request_hash,total_paise)
        VALUES (?,(SELECT event_id FROM pre_orders WHERE id=?),?,'order',
        (SELECT SUM(quantity*price_paise-discount_paise) FROM pre_order_items WHERE order_id=?))`, sale, id, id, id),
      release(db, id, actor),
      sql(db, `INSERT INTO sale_items(id,sale_id,variant_id,name,quantity,price_paise,cost_paise,discount_paise,depreciation_paise)
        SELECT ? || i.id,?,i.variant_id,i.name,i.quantity,i.price_paise,COALESCE(${latestBatchCost('i.variant_id')},i.cost_paise),i.discount_paise,${batchDepreciation('i.variant_id','i.depreciation_paise')} FROM pre_order_items i WHERE i.order_id=?`, uuid(), sale, id),
      sql(db, `INSERT INTO inventory_movements(id,variant_id,physical_delta,reserved_delta,kind,source_id,notes,actor)
        SELECT ? || variant_id,variant_id,-SUM(quantity),0,'sale',?,'',?
        FROM pre_order_items WHERE order_id=? AND variant_id IS NOT NULL GROUP BY variant_id`, uuid(), sale, actor, id),
      audit(db, actor, 'order.fulfil', id),
    ])
  } catch (error) {
    const concurrent = await find()
    if (concurrent) return concurrent
    throw error
  }
  return find()
}

export async function inventoryChange(db: Database, body: unknown, actor: string) {
  const input = z.object({id: idSchema, variant: idSchema,
    kind: z.enum(['production','damage','return','adjustment']), delta: z.number().int().min(-100000).max(100000), notes: label,
  }).parse(body)
  if (input.delta === 0 || (input.kind === 'damage' && input.delta > 0) ||
    (['return','production'].includes(input.kind) && input.delta < 0)) throw new HttpError(400, 'Enter a valid quantity change for this movement.')
  if (input.kind==='production' && await sql(db,'SELECT id FROM filament_spools LIMIT 1').first())
    throw new HttpError(400,'Use the Filament screen to record production with spool usage.')
  const statements = [move(db, input.variant, input.delta, 0, input.kind, input.id, input.notes, actor)]
  if (input.kind === 'production') statements.push(sql(db, `INSERT INTO production_batches(id,variant_id,quantity,cost_paise,notes,depreciation_paise)
    VALUES (?,?,?,(SELECT (${currentCost}) FROM product_variants v JOIN products p ON p.id=v.product_id WHERE v.id=?),?,${costingDepreciation('?')})`,
    input.id, input.variant, input.delta, input.variant, input.notes,input.variant))
  await db.batch([...statements, audit(db, actor, 'inventory.' + input.kind, input.id)])
  return {id: input.id}
}

export async function createEvent(db: Database, body: unknown, actor: string) {
  const input = z.object({name: label, venue: label, starts: date, ends: date, rent: money, transport: money, miscellaneous: money}).parse(body)
  if (input.ends < input.starts) throw new HttpError(400, 'The end date must be on or after the start date.')
  const id = uuid()
  await db.batch([
    sql(db, `INSERT INTO stall_events(id,name,venue,starts_on,ends_on,opening_stock) VALUES (?,?,?,?,?,(${stockEvent}))`, id, input.name, input.venue, input.starts, input.ends),
    ...([['rent',input.rent],['transport',input.transport],['miscellaneous',input.miscellaneous]] as const)
      .filter(([, value]) => value > 0)
      .map(([category,value]) => sql(db, 'INSERT INTO expenses(id,event_id,category,description,amount_paise,incurred_on,paid_on) VALUES (?,?,?,?,?,?,?)', uuid(), id, category,category,value,input.starts,input.starts)),
    audit(db, actor, 'event.create', id),
  ])
  return {id}
}

export function closeEvent(db: Database, id: string, actor: string) {
  return db.batch([
    sql(db, `UPDATE stall_events SET closing_stock=(${stockEvent}) WHERE id=? AND closing_stock IS NULL`, id),
    audit(db, actor, 'event.close', id),
  ])
}

export const orderSummary = `SELECT o.*,c.name AS customer,c.phone,
  (SELECT SUM(quantity*price_paise-discount_paise) FROM pre_order_items WHERE order_id=o.id) AS total,
  (SELECT COALESCE(SUM(amount_paise),0) FROM payments WHERE order_id=o.id) AS paid,
  (SELECT id FROM sales WHERE order_id=o.id) AS sale_id,
  (SELECT COALESCE(SUM(amount_paise),0) FROM order_advance_refunds WHERE order_id=o.id) AS refunded,
  EXISTS(SELECT 1 FROM pre_order_items WHERE order_id=o.id AND costing_pending=1) AS costing_pending,
  EXISTS(SELECT 1 FROM pre_order_items WHERE order_id=o.id AND costing_pending=1 AND variant_id IS NULL) AS custom_cost_pending,
  (SELECT group_concat(name || ' × ' || quantity, ', ') FROM pre_order_items WHERE order_id=o.id) AS items
  FROM pre_orders o JOIN customers c ON c.id=o.customer_id`

export const inventorySummary = `SELECT s.*,p.name AS product,p.sku,v.name AS variant
  FROM stock s JOIN product_variants v ON v.id=s.variant_id JOIN products p ON p.id=v.product_id ORDER BY p.name,v.name`

export const eventSummary = `SELECT e.*,
  (SELECT COUNT(*) FROM pre_orders WHERE event_id=e.id) AS orders,
  (SELECT COALESCE(SUM(total_paise),0) FROM sales WHERE event_id=e.id AND voided_at IS NULL) AS revenue,
  (SELECT COALESCE(SUM(amount_paise-gst_paise*gst_recoverable),0) FROM expenses WHERE event_id=e.id AND classification='operating') AS expenses,
  (SELECT COALESCE(SUM(i.quantity),0) FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE s.event_id=e.id AND s.voided_at IS NULL) AS units,
  (SELECT COALESCE(SUM(i.quantity*i.cost_paise),0) FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE s.event_id=e.id AND s.voided_at IS NULL) AS cogs,
  (SELECT json_group_object(method,total) FROM
    (SELECT p.method,SUM(p.amount_paise) AS total FROM payments p JOIN sales s ON p.sale_id=s.id OR p.order_id=s.order_id
      WHERE s.event_id=e.id AND s.voided_at IS NULL GROUP BY p.method)) AS payments
  FROM stall_events e`

export async function report(db: Database, from: string, to: string) {
  date.parse(from)
  date.parse(to)
  if (from > to) throw new HttpError(400, 'The end date must be on or after the start date.')
  const range = `s.voided_at IS NULL AND date(s.created_at,'+330 minutes') BETWEEN ? AND ?`
  const [accounting, orders, best, events, inventory] = await db.batch([
    accountingRange(db,from,to),
    sql(db, `SELECT COUNT(*) AS pending,COALESCE(SUM(total-paid),0) AS outstanding FROM (${orderSummary})
      WHERE sale_id IS NULL AND delivery_status<>'cancelled' AND date(created_at,'+330 minutes') BETWEEN ? AND ?`, from, to),
    sql(db, `SELECT i.name,SUM(i.quantity) AS units,SUM(i.quantity*i.price_paise-i.discount_paise) AS revenue
      FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE ${range} GROUP BY i.variant_id,i.name ORDER BY units DESC LIMIT 10`, from, to),
    sql(db, `SELECT e.id,e.name,COALESCE(SUM(s.total_paise),0) AS revenue,COUNT(s.id) AS transactions
      FROM stall_events e LEFT JOIN sales s ON s.event_id=e.id AND ${range}
      WHERE e.starts_on<=? AND e.ends_on>=? GROUP BY e.id ORDER BY e.starts_on DESC`, from, to, to, from),
    sql(db,'SELECT COUNT(DISTINCT v.product_id) AS flagged FROM stock s JOIN product_variants v ON v.id=s.variant_id WHERE s.available<0'),
  ])
  const value=accounting.results[0]
  return {
    revenue:Number(value.revenue),sales:Number(value.sales),cogs:Number(value.cogs),units:Number(value.units),
    expenses:Number(value.expenses),filament_losses:Number(value.filament_losses),unknown_cost:Number(value.unknown_cost),
    gross:value.gross as number|null,net:value.net as number|null,pending:Number(orders.results[0].pending),
    stock_needs_review:Number(inventory.results[0].flagged),outstanding:Number(orders.results[0].outstanding),best:best.results,events:events.results,
  }
}

export const lists = {
  orders: orderSummary + ' ORDER BY o.created_at DESC',
  inventory: inventorySummary,
  movements: `SELECT m.*,p.name || ' · ' || v.name AS product FROM inventory_movements m
    JOIN product_variants v ON v.id=m.variant_id JOIN products p ON p.id=v.product_id ORDER BY m.created_at DESC`,
  events: eventSummary + ' ORDER BY e.starts_on DESC',
  expenses: 'SELECT * FROM expenses ORDER BY incurred_on DESC,created_at DESC',
  sales: `SELECT s.*, (SELECT group_concat(name || ' × ' || quantity, ', ') FROM sale_items WHERE sale_id=s.id) AS items
    FROM sales s WHERE s.voided_at IS NULL ORDER BY s.created_at DESC,s.rowid DESC`,
}
export const listOperations = (db: Database, key: keyof typeof lists) => all(db, lists[key])

export async function cancelPaidOrder(db:Database,id:string,body:unknown,actor:string) {
  const input=z.object({amount:money.positive(),method,reason:z.string().trim().min(1).max(1000)}).parse(body)
  const existing=()=>sql(db,'SELECT amount_paise,method,reason FROM order_advance_refunds WHERE order_id=?',id).first()
  const same=(row:Row|null)=>{
    if(!row)return false
    if(row.amount_paise!==input.amount||row.method!==input.method||row.reason!==input.reason)
      throw new HttpError(409,'An advance refund is already recorded for this order.')
    return true
  }
  if(same(await existing())) return {id}
  try {
    await auditedBatch(db,actor,[
      sql(db,'INSERT INTO order_advance_refunds(order_id,amount_paise,method,reason,actor) VALUES (?,?,?,?,?)',
        id,input.amount,input.method,input.reason,actor),
      sql(db,"UPDATE pre_orders SET delivery_status='cancelled',cancelled_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?",id),
      release(db,id,actor),
      audit(db,actor,'order.refund_and_cancel',id),
    ])
  } catch(error) {
    if(!same(await existing())) {
      if(error instanceof Error&&error.message.includes('The refund must match'))
        throw new HttpError(409,'Refresh the order. The refunded amount must match all advances on an open order.')
      throw error
    }
  }
  return {id}
}
