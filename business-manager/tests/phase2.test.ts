import assert from 'node:assert/strict'
import { test } from 'node:test'
import { localDatabase } from '../scripts/sqlite.ts'
import { sql } from '../worker/db.ts'
import { stageHistory,reviewHistory } from '../worker/history.ts'
import { financialReport } from '../worker/finance.ts'
import { completeSale,inventoryChange,report } from '../worker/operations.ts'
import { listProducts,saveProduct } from '../worker/catalogue.ts'
import { todayIndia } from '../worker/ledger.ts'
import { refundSale } from '../worker/refunds.ts'
import { backup,restore } from '../worker/exports.ts'
import { transactionReceipt } from '../worker/receipts.ts'
import { PDFDocument } from 'pdf-lib'
import { createJob,saveCustomer,saveQuotation,statusQuotation,updateJob } from '../worker/workspace.ts'
import { saveOnboarding,setProductLifecycle } from '../worker/readiness.ts'
import { saveSheetsSettings } from '../worker/sheets.ts'

const actor='phase2@example.invalid'
const cost={filamentRate:130,grams:20,hours:1,minutes:0,quantity:1,packaging:0,magnets:0,rods:0,lighting:0,
  accessories:0,labourApplies:false,labourHours:0,labourRate:null}
async function setup() {
  const db=localDatabase()
  await saveProduct(db,{name:'Desk tray',sku:'QA-2',category:'QA',material:'PLA',image:'',cost,
    variants:[{name:'Standard',retail:12000,stall:12000,wholesale:null}]},actor)
  const [product]=await listProducts(db)
  const variant=product.variants[0].id
  return {db,product,variant}
}
test('historical approvals preserve undated records and keep unknown profit unavailable',async()=>{
  const db=localDatabase()
  const row={id:'file/sales/20',source:'file',tab:'Sales',row:20,raw:[null,'November',300],kind:'sale',month:'2026-11',
    day:null,description:'Tray',amount:30000,quantity:3,classification:'operating',flag:'Exact date unavailable.'}
  await stageHistory(db,[row],actor)
  await stageHistory(db,[row],actor)
  assert.equal((await sql(db,'SELECT COUNT(*) AS n FROM historical_records').first())?.n,1)
  const approved={status:'approved',classification:'operating',month:'2026-11',product:null,cogs:null,notes:'Reviewed source and checked duplicates.'}
  await assert.rejects(reviewHistory(db,row.id,{...approved,notes:''},actor),/review note/)
  await reviewHistory(db,row.id,approved,actor)
  assert.equal((await report(db,'2026-11-01','2026-11-12')).revenue,0)
  const dashboard=await report(db,'2026-11-01','2026-11-30')
  const finance=await financialReport(db,'2026-11')
  assert.equal(dashboard.revenue,30000)
  assert.equal(finance.revenue,dashboard.revenue)
  assert.equal(finance.net,null)
  assert.equal(dashboard.net,null)
  assert.equal(finance.cash_in,0)
  await reviewHistory(db,row.id,{...approved,cogs:12000},actor)
  assert.equal((await financialReport(db,'2026-11')).gross,18000)
  assert.equal((await sql(db,'SELECT occurred_on FROM historical_records').first())?.occurred_on,null)
})

test('offline stock conflicts keep sales uncommitted and refunds restore exactly once',async()=>{
  const {db,variant}=await setup()
  const payload={id:crypto.randomUUID(),event:null,offlineReplay:true,occurredAt:new Date().toISOString(),
    items:[{variant,quantity:1,price:12000,discount:0}],payments:[{method:'cash',amount:12000}]}
  await assert.rejects(completeSale(db,payload,actor),/Available stock changed/)
  assert.equal((await sql(db,'SELECT COUNT(*) AS n FROM sales').first())?.n,0)
  await inventoryChange(db,{id:crypto.randomUUID(),variant,kind:'adjustment',delta:1,notes:'Opening inventory'},actor)
  const saved=await completeSale(db,payload,actor)
  assert.deepEqual(await completeSale(db,payload,actor),saved)
  assert.equal((await sql(db,'SELECT available FROM stock WHERE variant_id=?',variant).first())?.available,0)
  const item=(await sql(db,'SELECT id FROM sale_items WHERE sale_id=?',saved.id).first())?.id
  const entry={id:crypto.randomUUID(),item,replacement:null,amount:4000,quantity:1,method:'cash',reason:'Item returned'}
  await refundSale(db,payload.id,entry,actor)
  await refundSale(db,payload.id,entry,actor)
  await assert.rejects(refundSale(db,payload.id,{...entry,id:crypto.randomUUID()},actor),/Return quantity exceeds/)
  assert.equal((await sql(db,'SELECT available FROM stock WHERE variant_id=?',variant).first())?.available,1)
  const month=todayIndia().slice(0,7)
  const finance=await financialReport(db,month)
  assert.equal(finance.revenue,8000)
  assert.equal(finance.cogs,0)
  assert.equal(finance.cash_out,4000)
  const pdf=await transactionReceipt(db,payload.id,'sales')
  assert.equal(pdf.headers.get('Content-Type'),'application/pdf')
  assert.equal((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount(),1)
  const recovery=localDatabase()
  await restore(recovery,await (await backup(db,actor)).json(),actor)
  assert.equal((await financialReport(recovery,month)).revenue,8000)
})

test('setup, catalogue eligibility, quotes, queue and workbook protection are enforced',async()=>{
  const {db,product,variant}=await setup()
  await saveOnboarding(db,{step:'stock',complete:false,notes:'Count tomorrow'},actor)
  assert.equal((await sql(db,"SELECT notes FROM onboarding_steps WHERE step='stock'").first())?.notes,'Count tomorrow')
  await setProductLifecycle(db,{ids:[product.id],lifecycle:'prototype'},actor)
  await assert.rejects(completeSale(db,{id:crypto.randomUUID(),event:null,items:[{variant,quantity:1,price:100,discount:0}],payments:[{method:'cash',amount:100}]},actor),/no longer eligible/)
  const customer=await saveCustomer(db,{name:'Example customer',phone:'+919123456789'},actor)
  const quote=await saveQuotation(db,{customer:customer.id,product:product.id,description:'Custom prototype',quantity:1,total:null,notes:''},actor)
  await assert.rejects(statusQuotation(db,quote.id,{status:'accepted',total:null},actor),/agreed price/)
  await statusQuotation(db,quote.id,{status:'accepted',total:1000},actor)
  const {createOrder}=await import('../worker/operations.ts')
  const draft={customer:'Example customer',phone:'+919123456789',event:null,variant:null,custom:'Custom prototype',
    customCost:700,customization:'',quantity:1,price:1000,advance:0,method:'upi',deliveryOn:todayIndia(),
    deliveryMethod:'Pickup',notes:'',reserve:false,quotation:quote.id}
  await assert.rejects(createOrder(db,{...draft,customCost:null},actor),/estimated unit cost/)
  await assert.rejects(createOrder(db,{...draft,price:800},actor),/must match/)
  const order=await createOrder(db,draft,actor)
  assert.equal((await sql(db,'SELECT order_id FROM quotation_orders WHERE quotation_id=?',quote.id).first())?.order_id,order.id)
  await assert.rejects(createOrder(db,draft,actor),/UNIQUE constraint failed/)
  await assert.rejects(statusQuotation(db,quote.id,{status:'sent',total:1000},actor),/linked to an order/)
  const job=await createJob(db,{variant,order:null,printer:null,quantity:3,estimated:null,materials:'PLA',notes:''},actor)
  await assert.rejects(updateJob(db,job.id,{status:'completed',batch:null},actor),/matching recorded batch/)
  await updateJob(db,job.id,{status:'printing',batch:null},actor)
  await assert.rejects(saveSheetsSettings(db,{workbook:'1JV6-YjZFjUL1fLuRi3uKmW5OPcb7MfbRKgOr_Qq06Ss',
    modules:['Products'],automatic:false,twoWay:false},actor),/separate live workbook/)
})

test('opening inventory and receivable collections preserve accounting boundaries',async()=>{
  const {db}=await setup()
  const date=todayIndia()
  const {saveSpool}=await import('../worker/filament.ts')
  const {setOpeningBalance,collectOpeningBalance,customers}=await import('../worker/workspace.ts')
  await saveSpool(db,{brand:'Example',material:'PLA',colour:'White',supplier:'Example',purchasedOn:date,
    net:1000000,cost:100000,low:100000,opening:true},actor)
  const customer=await saveCustomer(db,{name:'Opening account',phone:'+919876543210'},actor)
  const receivable=await setOpeningBalance(db,{customer:customer.id,date,amount:15000,reference:'Prior invoice'},actor)
  const payment={id:crypto.randomUUID(),date,amount:5000,method:'upi'}
  await collectOpeningBalance(db,receivable.id,payment,actor)
  await collectOpeningBalance(db,receivable.id,payment,actor)
  await assert.rejects(collectOpeningBalance(db,receivable.id,{...payment,id:crypto.randomUUID(),amount:10001},actor),/exceeds/)
  assert.equal((await customers(db))[0].balance,10000)
  const finance=await financialReport(db,date.slice(0,7))
  assert.equal(finance.outstanding,10000)
  assert.equal(finance.cash_in,5000)
  assert.equal(finance.revenue,0)
  assert.equal(finance.inventory_purchases,0)
  assert.equal(finance.filament_value,100000)
})

test('refund and cancel releases an advance and reservation and survives backup restore',async()=>{
  const {db,variant}=await setup()
  const {createOrder,cancelPaidOrder}=await import('../worker/operations.ts')
  await inventoryChange(db,{id:crypto.randomUUID(),variant,kind:'adjustment',delta:1,notes:'Opening inventory'},actor)
  const date=todayIndia()
  const order=await createOrder(db,{customer:'Advance customer',phone:'+919123456788',event:null,variant,custom:'',customCost:null,
    customization:'',quantity:1,price:12000,advance:3000,method:'upi',deliveryOn:date,deliveryMethod:'Pickup',notes:'',reserve:true},actor)
  const refund={amount:3000,method:'upi',reason:'Customer cancelled'}
  await assert.rejects(cancelPaidOrder(db,order.id,{...refund,amount:2000},actor),/match all advances/)
  await cancelPaidOrder(db,order.id,refund,actor)
  await cancelPaidOrder(db,order.id,refund,actor)
  assert.equal((await sql(db,'SELECT reserved FROM stock WHERE variant_id=?',variant).first())?.reserved,0)
  const json=await (await backup(db,actor)).json()
  const restored=localDatabase()
  await restore(restored,json,actor)
  assert.equal((await sql(restored,'SELECT delivery_status FROM pre_orders WHERE id=?',order.id).first())?.delivery_status,'cancelled')
  const finance=await financialReport(restored,date.slice(0,7))
  assert.equal(finance.revenue,0)
  assert.equal(finance.cash_in,3000)
  assert.equal(finance.cash_out,3000)
  assert.equal(finance.open_advances,0)
})

test('plate estimates require reconciled slicer time and material totals',async()=>{
  const {costSchema}=await import('../src/costing.ts')
  const plates=[{minutes:22,grams:5},{minutes:38,grams:15}]
  assert.ok(costSchema.safeParse({...cost,plates}).success)
  assert.equal(costSchema.safeParse({...cost,grams:25,plates}).success,false)
  assert.equal(costSchema.safeParse({...cost,minutes:5,plates}).success,false)
})
