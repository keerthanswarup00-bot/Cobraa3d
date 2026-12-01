import { appRequest } from './http.ts'
import { getPage } from '../worker/pagination.ts'
import { parseBulkCSV } from '../src/bulk-fields.ts'
import { previewBulk,applyBulk } from '../worker/bulk-entry.ts'
import { listAuditChanges } from '../worker/audit-changes.ts'
import { canSubmitSale } from '../src/sale-availability.ts'
import { preOrderOptions } from "../src/pre-order-options.ts"

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calculate, costSchema, defaults, sellingPrice } from '../src/costing.ts'
import { localDatabase } from '../scripts/sqlite.ts'
import { listProducts, saveProduct, saveSettings } from '../worker/catalogue.ts'
import { backup, exportFile, restore } from '../worker/exports.ts'
import { completeSale, createEvent, closeEvent, createOrder, fulfilOrder, inventoryChange, lists, orderPayment, report, undoableSale, undoSale } from '../worker/operations.ts'
import { handle } from '../worker/index.ts'
import { all, sql } from '../worker/db.ts'
import { unzipSync } from 'fflate'

const email = 'tester@example.invalid'
const cost = {
  filamentRate:130, grams:100, hours:2, minutes:30, quantity:2, packaging:4_000,
  magnets:0, rods:0, lighting:0, accessories:0, labourHours:3, labourApplies:false, labourRate:null,
}
test('costing uses integer paise, takes batch inputs and applies gross margins',()=>{
  const result = calculate(cost,defaults)
  assert.deepEqual(result.rates,{depreciation:1800,electricity:70.2,maintenance:500})
  assert.equal(result.expenses.depreciation,4500)
  assert.equal(result.expenses.electricity,176)
  assert.equal(result.batch,26926)
  assert.equal(result.unit,13463)
  assert.equal(result.recommended,25000)
  assert.deepEqual(result.margins.map(value=>value.price),[19233,22439,26926])
  for (const margin of [30,40,50]) {
    const price = sellingPrice(12345,margin)
    assert.ok((price-12345)/price >= margin/100)
  }
  assert.equal(costSchema.safeParse({...cost,labourApplies:true}).success,false)
  assert.equal(costSchema.safeParse({...cost,grams:0}).success,false)
  assert.equal(costSchema.safeParse({...cost,hours:0,minutes:0}).success,false)
  assert.equal(calculate({...cost,labourApplies:true,labourRate:20000},defaults).expenses.labour,60000)
})
async function setup() {
  const db = localDatabase()
  const product = {name:'Sample tray',sku:'TR-01',category:'Tray',material:'PLA Basic',image:'',cost,
    variants:[{name:'Standard',retail:29900,stall:25000,wholesale:20000}]}
  await saveProduct(db,product,email)
  const [row] = await listProducts(db)
  const variant = row.variants[0].id as string
  const adjust = (delta:number,kind='production')=>inventoryChange(db,{id:crypto.randomUUID(),variant,kind,delta,notes:'Test batch'},email)
  return {db,variant,adjust,product,row}
}
test('sales are atomic, idempotent, support split tenders and retain historical costs',async()=>{
  const {db,variant,adjust,product,row} = await setup()
  await adjust(3)
  const id = crypto.randomUUID()
  const sale = {id,event:null,items:[{variant,quantity:2,price:25000,discount:1000}],payments:[{method:'upi',amount:30000},{method:'cash',amount:19000}]}
  await assert.rejects(completeSale(db,{...sale,payments:[{method:'upi',amount:1}]},email),/match/)
  const results = await Promise.all([completeSale(db,sale,email),completeSale(db,sale,email)])
  assert.deepEqual(results[0],results[1])
  await assert.rejects(completeSale(db,{...sale,items:[{...sale.items[0],price:1000}]},email),/different sale/)
  await saveProduct(db,{...product,id:row.id,variants:[{...product.variants[0],id:variant}],cost:{...cost,grams:400}},email)
  assert.equal((await all(db,'SELECT COUNT(*) AS total FROM sales'))[0].total,1)
  assert.equal((await all(db,'SELECT COUNT(*) AS total FROM payments'))[0].total,2)
  assert.equal((await all(db,'SELECT cost_paise FROM sale_items'))[0].cost_paise,13463)
  assert.equal((await all(db,'SELECT COUNT(*) AS total FROM product_costing_versions'))[0].total,2)
  assert.equal((await all(db,'SELECT available FROM stock'))[0].available,1)
})
test('advances, balances, reservations, event snapshots and conversion remain consistent',async()=>{
  const {db,variant,adjust}=await setup()
  await adjust(4)
  const event = await createEvent(db,{name:'Test market',venue:'Test venue',starts:'2026-11-27',ends:'2026-11-27',rent:1000,transport:0,miscellaneous:0},email)
  const order = await createOrder(db,{customer:'Test Customer',phone:'+919999999999',event:event.id,variant,
    custom:'',customCost:null,customization:'',quantity:2,price:20000,advance:5000,method:'upi',
    deliveryOn:'2026-12-01',deliveryMethod:'Pickup',notes:'',reserve:true},email)
  assert.deepEqual((await all(db,'SELECT physical,reserved,available FROM stock'))[0],{physical:4,reserved:2,available:2})
  assert.equal((await all(db,lists.orders))[0].paid,5000)
  const before = await report(db,'2000-01-01','2099-01-01')
  assert.equal(before.revenue,0)
  assert.equal(before.outstanding,35000)
  await assert.rejects(adjust(-3,'damage'),/Insufficient stock/)
  await assert.rejects(orderPayment(db,order.id,{id:crypto.randomUUID(),method:'cash',amount:35001},email),/exceeds balance/)
  await assert.rejects(fulfilOrder(db,order.id,email),/delivered and paid/)
  const payment = {id:crypto.randomUUID(),method:'cash',amount:35000}
  await orderPayment(db,order.id,payment,email)
  await orderPayment(db,order.id,payment,email)
  assert.equal((await all(db,'SELECT COUNT(*) AS total FROM payments'))[0].total,2)
  const origin = 'https://business.cobraa3d.com'
  const status = await handle(appRequest(origin + '/api/orders/' + order.id + '/status', {
    method:'POST', headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({production:'ready',delivery:'delivered'}),
  }), {DB:db,ASSETS:{fetch:async()=>new Response()}}, async()=>({email,role:'editor'}))
  assert.equal(status.status,200)
  assert.deepEqual(await status.json(),{id:order.id})
  await closeEvent(db,event.id,email)
  const first = await fulfilOrder(db,order.id,email)
  assert.deepEqual(first,await fulfilOrder(db,order.id,email))
  const after = await report(db,'2000-01-01','2099-01-01')
  assert.equal(after.revenue,40000)
  assert.equal(after.outstanding,0)
  const [summary] = await all(db,lists.events)
  assert.equal(summary.units,2)
  assert.deepEqual(JSON.parse(String(summary.payments)),{cash:35000,upi:5000})
  assert.equal(JSON.parse(String(summary.closing_stock))[variant],4)
  assert.deepEqual((await all(db,'SELECT physical,reserved,available FROM stock'))[0],{physical:2,reserved:0,available:2})
  const copy = await (await backup(db,email)).json()
  const restored = localDatabase()
  await restore(restored,copy,email)
  const invalid = structuredClone(copy)
  invalid.tables.product_costing_versions[0].snapshot = '{}'
  await assert.rejects(restore(restored,invalid,email),/Invalid saved values/)
  assert.equal((await report(restored,'2000-01-01','2099-01-01')).revenue,40000)
  assert.equal((await all(restored,'SELECT available FROM stock'))[0].available,2)
})
test('covers API authentication, CSRF, admin access and workbook download',async()=>{
  const {db} = await setup()
  const env = {DB:db,ASSETS:{fetch:async()=>new Response('protected shell')}}
  const url = 'https://business.cobraa3d.com'
  const request = (path:string,init?:RequestInit)=>appRequest(url+path,init)
  const editor = async()=>({email,role:'editor' as const})
  assert.equal((await handle(request('/'),env)).status,401)
  assert.equal((await handle(request('/sw.js'),env)).status,401)
  assert.equal((await handle(request('/api/session'),env)).status,401)
  assert.equal((await handle(request('/'),env,editor)).headers.get('Cache-Control'),'private, no-store')
  assert.equal((await handle(request('/api/export/products/csv'),env,editor)).status,403)
  assert.equal((await handle(request('/api/products',{method:'POST',headers:{Origin:'https://different.test'}}),env,editor)).status,403)
  const response = await exportFile(db,'products','xlsx',email)
  assert.ok(unzipSync(new Uint8Array(await response.arrayBuffer()))['xl/worksheets/sheet1.xml'])
  assert.match(await (await exportFile(db,'products','csv',email)).text(),/TR-01/)
})


test('POS permits overselling and the latest operator sale can be undone once', async()=>{
  const {db,variant}=await setup()
  const sale={id:crypto.randomUUID(),event:null,items:[{variant,quantity:2,price:25000,discount:0}],
    payments:[{method:'cash',amount:30000},{method:'upi',amount:20000}]}
  await completeSale(db,sale,email)
  assert.equal((await all(db,'SELECT available FROM stock'))[0].available,-2)
  const day=new Date(Date.now()+330*60_000).toISOString().slice(0,10)
  assert.equal((await report(db,day,day)).stock_needs_review,1)
  assert.equal((await report(db,day,day)).revenue,50000)
  assert.equal((await undoableSale(db,email))?.id,sale.id)
  await assert.rejects(undoSale(db,sale.id,'other@example.invalid'),/last POS sale/)
  const results=await Promise.allSettled([undoSale(db,sale.id,email),undoSale(db,sale.id,email)])
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1)
  assert.equal(await undoableSale(db,email),null)
  assert.equal((await all(db,'SELECT available FROM stock'))[0].available,0)
  assert.equal((await all(db,'SELECT voided_by FROM sales'))[0].voided_by,email)
  assert.equal((await all(db,'SELECT COUNT(*) AS count FROM payments'))[0].count,2)
  assert.equal((await all(db,'SELECT COUNT(*) AS count FROM sale_items'))[0].count,1)
  assert.equal((await all(db,"SELECT COUNT(*) AS count FROM audit_log WHERE action='sale.undo'"))[0].count,1)
  assert.equal((await report(db,day,day)).revenue,0)
  assert.equal((await report(db,day,day)).cogs,0)
  await assert.rejects(completeSale(db,sale,email),/already undone/)

  const restored=localDatabase()
  await restore(restored,await (await backup(db,email)).json(),email)
  assert.equal((await all(restored,'SELECT available FROM stock'))[0].available,0)
  assert.equal((await report(restored,day,day)).revenue,0)

  const overdue={...sale,id:crypto.randomUUID()}
  await completeSale(db,overdue,email)
  await db.batch([sql(db,"UPDATE sales SET created_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-11 minutes')")])
  await assert.rejects(undoSale(db,overdue.id,email),/within 10 minutes/)
})

test('uncosted catalogue options are disabled and the pre-order API gives a clear backstop',async()=>{
  const {db,variant,product}=await setup()
  await saveProduct(db,{...product,sku:'TR-02'},email)
  const uncosted=crypto.randomUUID()
  const uncostedVariant=crypto.randomUUID()
  await db.batch([
    sql(db,"INSERT INTO products(id,name,sku,category,material,lifecycle) VALUES (?,'Uncosted','TR-03','Tray','PLA','costing_pending')",uncosted),
    sql(db,"INSERT INTO product_variants(id,product_id,name) VALUES (?,?,'Standard')",uncostedVariant,uncosted),
  ])
  const rows=await listProducts(db)
  assert.equal(rows.length,3)
  const options=preOrderOptions(rows)
  assert.equal(options.find(option=>option.id===variant)?.reason,null)
  assert.equal(options.find(option=>option.id===uncostedVariant)?.reason,'Costing needed')
  await assert.rejects(createOrder(db,{
    customer:'Sample',phone:'+919999999999',event:null,variant:uncostedVariant,custom:'',customCost:null,
    customization:'',quantity:1,price:1000,advance:0,method:'cash',deliveryOn:'2026-11-28',deliveryMethod:'Pickup',notes:'',reserve:false,
  },email),/Costing needed.*Add a costing/)
  assert.equal((await all(db,'SELECT COUNT(*) AS n FROM pre_orders'))[0].n,0)
})

test('authenticated API failures appear in admin health and summary keeps error details private',async()=>{
  const db=localDatabase()
  const host='https://business.cobraa3d.com'
  const env={DB:db,ASSETS:{fetch:async()=>new Response('app')}}
  const admin=async()=>({email,role:'admin' as const})
  const editor=async()=>({email,role:'editor' as const})
  const request=(path:string)=>appRequest(host+'/api/'+path)
  for(let index=0;index<53;index++) {
    assert.equal((await handle(request('missing'),env,admin)).status,404)
  }
  await db.batch([
    sql(db,"INSERT INTO system_status(key,recorded_at) VALUES ('backup','2026-11-27T00:00:00.000Z')"),
    sql(db,"INSERT INTO sheets_settings(id,workbook,modules,automatic,two_way) VALUES (1,'book','[]',1,0)"),
    sql(db,"INSERT INTO sheets_runs(id,workbook,actor,status,started_at,finished_at) VALUES ('run','book',?,'failed','2026-11-27T00:00:00.000Z','2026-11-27T00:01:00.000Z')",email),
  ])
  const summary=await (await handle(request('health'),env,editor)).json()
  assert.deepEqual(summary,{lastBackup:'2026-11-27T00:00:00.000Z',lastSheetsSync:{status:'failed',finished_at:'2026-11-27T00:01:00.000Z'}})
  const details=await (await handle(request('health/details'),env,admin)).json()
  assert.equal(details.errors.length,50)
  assert.equal(details.errors[0].route,'/api/missing')
  assert.equal(details.errors[0].actor,email)
  assert.equal((await handle(request('health/details'),env,editor)).status,403)
})

test('POS disables completion offline even when the cart contains items',()=>{
  assert.equal(canSubmitSale(false,2,false),false)
  assert.equal(canSubmitSale(true,2,true),false)
  assert.equal(canSubmitSale(true,0,false),false)
  assert.equal(canSubmitSale(true,2,false),true)
})

test('audit records old and new prices, stock, tenders, costings and settings with the actor',async()=>{
  const {db,variant,adjust,product,row}=await setup()
  await adjust(3)
  await saveProduct(db,{...product,id:row.id,variants:[{...product.variants[0],id:variant,stall:28000}],
    cost:{...cost,grams:120}},email)
  await saveSettings(db,defaults,email)
  await saveSettings(db,{...defaults,margin:45},email)
  const sale={id:crypto.randomUUID(),event:null,items:[{variant,quantity:1,price:28000,discount:0}],payments:[{method:'upi',amount:28000}]}
  await completeSale(db,sale,email)
  await undoSale(db,sale.id,email)
  const day=new Date(Date.now()+330*60_000).toISOString().slice(0,10)
  const filter=async(entity:string)=>(await listAuditChanges(db,new URLSearchParams({entity,from:day,to:day}))).map(value=>({
    ...value,
    old:value.old_value?JSON.parse(String(value.old_value)):null,
    new:JSON.parse(String(value.new_value)),
  }))
  const [price]=await filter('price')
  assert.equal(price.actor,email)
  assert.deepEqual([price.old.stall,price.new.stall],[25000,28000])
  const [stock]=await filter('inventory')
  assert.deepEqual([stock.old.physical,stock.new.physical],[2,3])
  const [payment]=await filter('payment')
  assert.equal(payment.actor,email)
  assert.deepEqual([payment.old.active,payment.new.active],[1,0])
  const [costing]=await filter('costing')
  assert.equal(costing.actor,email)
  assert.notEqual(costing.old.unit_paise,costing.new.unit_paise)
  const [settings]=await filter('settings')
  assert.equal(settings.actor,email)
  assert.deepEqual([settings.old.margin,settings.new.margin],[defaults.margin,45])
  assert.deepEqual(await listAuditChanges(db,new URLSearchParams({to:'2000-01-01'})),[])
  const old=await all(db,'SELECT id FROM audit_changes ORDER BY id')
  const copy=localDatabase()
  await restore(copy,await (await backup(db,email)).json(),email)
  assert.deepEqual(await all(copy,'SELECT id FROM audit_changes ORDER BY id'),old)
})

test('CSV and grid bulk changes preview every row and avoid replaying opening stock',async()=>{
  const {db,variant,row}=await setup()
  const empty=(id:string)=>({kind:'stock',rows:[[id,'5','Opening stock']]})
  const body=empty(variant)
  assert.deepEqual(parseBulkCSV(`variant_id,quantity,reason\r\n"${variant}",5,"Opening stock"\r\n`,'stock'),body.rows)
  assert.throws(()=>parseBulkCSV('variant_id,quantity,reason\n"bad,5,Opening stock','stock'),/open/)
  const invalid={...body,rows:[...body.rows,[crypto.randomUUID(),'2','Opening stock']]}
  const checked=await previewBulk(db,invalid,email)
  assert.equal(checked.errors.length,1)
  assert.equal(checked.errors[0].row,2)
  await assert.rejects(applyBulk(db,{...invalid,token:checked.token},email),/correct the rows/)
  assert.equal((await all(db,'SELECT available FROM stock'))[0].available,0)
  const preview=await previewBulk(db,body,email)
  const apply=()=>applyBulk(db,{...body,token:preview.token},email)
  const results=await Promise.all([apply(),apply()])
  assert.equal(results.filter(result=>result.duplicate).length,1)
  assert.equal((await all(db,'SELECT available FROM stock'))[0].available,5)
  assert.equal((await all(db,'SELECT notes FROM inventory_movements'))[0].notes,'Opening stock')

  const price={kind:'price',rows:[[variant,'310.25','270','']]}
  await applyBulk(db,{...price,token:(await previewBulk(db,price,email)).token},email)
  const changed=(await listProducts(db))[0].variants[0]
  assert.deepEqual([changed.retail,changed.stall,changed.wholesale],[31025,27000,null])

  const costing={kind:'costing',rows:[[row.id,'1.30','120','2','30','2','40']]}
  await applyBulk(db,{...costing,token:(await previewBulk(db,costing,email)).token},email)
  const [costed]=await listProducts(db)
  assert.equal(costed.snapshot.cost.grams,120)
  assert.equal(costed.snapshot.cost.filamentRate,130)
  assert.equal((await all(db,'SELECT count(*) AS n FROM product_costing_versions'))[0].n,2)
})

test('paged source lists expose all records and search beyond the first page',async()=>{
  const {db,variant}=await setup()
  const customer=crypto.randomUUID()
  await db.batch([sql(db,"INSERT INTO customers(id,name,phone) VALUES (?,'Example customer','+919999999999')",customer)])
  const statements=[]
  for(let index=0;index<205;index++) {
    const id=crypto.randomUUID()
    statements.push(
      sql(db,"INSERT INTO sales(id,request_hash,total_paise) VALUES (?,'sample',1000)",id),
      sql(db,`INSERT INTO inventory_movements(id,variant_id,physical_delta,kind,source_id,notes,actor)
        VALUES (?,?,1,'adjustment',?,'Fixture',?)`,id,variant,id,email),
      sql(db,`INSERT INTO pre_orders(id,customer_id,customization,delivery_on,delivery_method,notes)
        VALUES (?,?,'','2026-11-27','Pickup','')`,id,customer),
      sql(db,"INSERT INTO pre_order_items(id,order_id,name,quantity,price_paise,cost_paise) VALUES (?,?,?,1,1000,500)",id,id,index===0?'Unique older item':'Common item'),
      sql(db,"INSERT INTO expenses(id,category,amount_paise,incurred_on,description) VALUES (?,'Supplies',1000,'2026-11-27',?)",id,index===0?'Unique expense':'Common expense'),
    )
  }
  await db.batch(statements)
  for(const name of ['sales','orders','movements','expenses'] as const) {
    const one=await getPage(db,name,new URLSearchParams({page:'1'}))
    const last=await getPage(db,name,new URLSearchParams({page:'5'}))
    assert.equal(one.total,205)
    assert.equal(last.rows.length,5)
    assert.ok(last.rows.every(row=>!one.rows.some(earlier=>earlier.id===row.id)))
  }
  assert.equal((await getPage(db,'orders',new URLSearchParams({search:'Unique older item'}))).total,1)
  const expenses=await getPage(db,'expenses',new URLSearchParams({search:'Unique expense',month:'2026-11'}))
  assert.equal(expenses.total,1)
  assert.deepEqual(expenses.groups,[{category:'Supplies',total:1000}])
  assert.deepEqual((await getPage(db,'expenses',new URLSearchParams())).groups,[{category:'Supplies',total:205000}])
})

test('staff feedback is attributed, idempotent, administrator-only to list and safe to export',async()=>{
  const db=localDatabase()
  const host='https://business.cobraa3d.com'
  const env={DB:db,ASSETS:{fetch:async()=>new Response('app')}}
  const admin=async()=>({email,role:'admin' as const})
  const editor=async()=>({email,role:'editor' as const})
  const body={id:crypto.randomUUID(),page:'pos',note:'=Observed a problem'}
  const save=(value:unknown)=>handle(appRequest(host+'/api/feedback',{
    method:'POST',headers:{Origin:host,'Content-Type':'application/json'},body:JSON.stringify(value),
  }),env,editor)
  assert.equal((await save(body)).status,200)
  assert.equal((await save(body)).status,200)
  assert.equal((await save({...body,note:'Different'})).status,409)
  const list=()=>appRequest(host+'/api/feedback?page=1')
  assert.equal((await handle(list(),env,editor)).status,403)
  const result=await (await handle(list(),env,admin)).json()
  assert.equal(result.total,1)
  assert.deepEqual([result.rows[0].page,result.rows[0].note,result.rows[0].actor],[body.page,body.note,email])
  assert.ok(result.rows[0].created_at)
  const csv=await (await handle(appRequest(host+'/api/export/feedback/csv'),env,admin)).text()
  assert.match(csv,/ "'=Observed a problem"|"'=Observed a problem"/)
})
