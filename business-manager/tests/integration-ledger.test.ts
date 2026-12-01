import { appRequest } from './http.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exportPKCS8, generateKeyPair, jwtVerify } from 'jose'
import { localDatabase } from '../scripts/sqlite.ts'
import { saveProduct, listProducts } from '../worker/catalogue.ts'
import { all, sql, type Database } from '../worker/db.ts'
import { adjustSpool, recordProduction, saveSpool } from '../worker/filament.ts'
import { financialReport, monthBounds } from '../worker/finance.ts'
import { googleWorkbook, type Cell, type Workbook } from '../worker/google-sheets.ts'
import { attachReceipt, downloadReceipt, postRecurring, recurrenceDate, saveExpense, saveRule, todayIndia } from '../worker/ledger.ts'
import { completeSale, createOrder, fulfilOrder, report as dashboardReport } from '../worker/operations.ts'
import { saveSheetsSettings, sheetsStatus, syncSheets } from '../worker/sheets.ts'
import { backup, restore } from '../worker/exports.ts'
import { handle } from '../worker/index.ts'
import { sheetModules } from '../src/sheets-options.ts'

const actor='test@cobraa3d.invalid'
const today=todayIndia()
const month=today.slice(0,7)
const sampleCost={filamentRate:200,grams:100,hours:2,minutes:0,quantity:2,packaging:4000,
  magnets:0,rods:0,lighting:0,accessories:0,labourHours:3,labourApplies:false,labourRate:null}
const product={name:'Test tray',sku:'TRAY-1',category:'Tray',material:'PLA',image:'',cost:sampleCost,
  variants:[{name:'Standard',retail:25000,stall:25000,wholesale:20000}]}
const purchase={brand:'Test brand',material:'PLA',colour:'White',purchasedOn:today,supplier:'Test supplier',
  net:1000000,cost:100000,low:200000}
const expense={description:'Workspace rent',category:'Rent',supplier:'Test supplier',amount:11800,
  gst:1800,recoverable:true,incurredOn:today,paidOn:today,method:'bank',invoice:'R-1'}
async function getSpool(db:Database,id:string) {
  const spool=await sql(db,'SELECT * FROM spool_stock WHERE id=?',id).first()
  assert.ok(spool)
  return spool
}
const productionLine=(spool:string,model:number,supports=0,purge=0,failed=0)=>({spool,model,supports,purge,failed})

test('multi-spool estimates preserve stock; batches and waste deduct exactly once, atomically',async()=>{
  const db=localDatabase()
  const a=(await saveSpool(db,purchase,actor)).id
  const b=(await saveSpool(db,{...purchase,colour:'Black',cost:200000},actor)).id
  const saved=await saveProduct(db,{...product,cost:{...sampleCost,grams:0,materials:[{spool:a,grams:70},{spool:b,grams:30}]}},actor)
  const [record]=await listProducts(db)
  assert.equal(record.snapshot.result.expenses.filament,13000)
  assert.equal(record.snapshot.filament[1].colour,'Black')
  assert.equal((await getSpool(db,a)).remaining_mg,1000000)
  assert.equal((await getSpool(db,b)).remaining_mg,1000000)
  const variant=record.variants[0].id
  const entry={id:crypto.randomUUID(),variant,kind:'finished',quantity:2,notes:'Actual usage',
    materials:[productionLine(a,70000,10000,5000,10000),productionLine(b,30000,0,5000)]}
  await Promise.all([recordProduction(db,entry,actor),recordProduction(db,entry,actor)])
  const material=await getSpool(db,a)
  assert.equal(material.remaining_mg,905000)
  assert.equal(material.consumed_mg,95000)
  assert.equal((await getSpool(db,b)).remaining_mg,965000)
  const spoolBasis=await saveSpool(db,{...purchase,id:a,version:1,brand:'Corrected brand'},actor)
  await assert.rejects(saveSpool(db,{...purchase,id:a,version:spoolBasis.version,cost:1},actor),/locked/)
  const batch=await sql(db,'SELECT cost_paise FROM production_batches WHERE id=?',entry.id).first()
  assert.equal(batch?.cost_paise,14620)
  await assert.rejects(recordProduction(db,{...entry,quantity:3},actor),/belongs to a different run/)
  await assert.rejects(recordProduction(db,{...entry,id:crypto.randomUUID(),materials:[productionLine(a,1000),productionLine(b,966000)]},actor),/outside the spool capacity/)
  assert.equal((await getSpool(db,a)).remaining_mg,905000)
  assert.equal((await sql(db,'SELECT COUNT(*) AS count FROM production_batches').first())?.count,1)
  assert.equal((await sql(db,'SELECT physical FROM stock WHERE variant_id=?',variant).first())?.physical,2)
  const failed={...entry,id:crypto.randomUUID(),kind:'failed',quantity:1,materials:[productionLine(a,0,0,10000,15000)]}
  await recordProduction(db,failed,actor)
  const correction={id:crypto.randomUUID(),delta:-10000,notes:'Manual stock count'}
  await adjustSpool(db,a,correction,actor)
  await adjustSpool(db,a,correction,actor)
  assert.equal((await getSpool(db,a)).remaining_mg,870000)
  assert.equal((await sql(db,'SELECT physical FROM stock WHERE variant_id=?',variant).first())?.physical,2)
  const sale={id:crypto.randomUUID(),event:null,items:[{variant,quantity:1,price:25000,discount:0}],payments:[{method:'upi',amount:25000}]}
  await completeSale(db,sale,actor)
  await saveExpense(db,{...expense,product:saved.id,batch:entry.id},actor)
  await saveExpense(db,{...expense,amount:100000,gst:0,recoverable:false,classification:'inventory',spool:a},actor)
  await saveExpense(db,{...expense,amount:50000,gst:0,recoverable:false,classification:'capital'},actor)
  await saveExpense(db,{...expense,amount:2000,gst:0,recoverable:false,classification:'production'},actor)
  const order=await createOrder(db,{customer:'Test customer',phone:'+919999999999',event:null,variant:null,custom:'Custom order',
    customCost:2000,customization:'',quantity:1,price:20000,advance:5000,method:'cash',deliveryOn:today,deliveryMethod:'Pickup',notes:'',reserve:false},actor)
  const report=await financialReport(db,month)
  assert.equal(report.revenue,25000)
  assert.equal(report.cogs,14620)
  assert.equal(report.expenses,10000)
  assert.equal(report.filament_losses,3500)
  assert.equal(report.net,-3120)
  const [start,end]=monthBounds(month)
  const through=new Date(Date.parse(end+'T00:00:00Z')-86_400_000).toISOString().slice(0,10)
  const dashboard=await dashboardReport(db,start,through)
  for (const key of ['revenue','cogs','gross','expenses','filament_losses','net'] as const) {
    assert.equal(dashboard[key],report[key],key)
  }
  assert.equal(report.cash_in,30000)
  assert.equal(report.cash_out,363800)
  assert.equal(report.order_receipts,5000)
  assert.equal(report.outstanding,15000)
  assert.equal(report.open_advances,5000)
  assert.equal(report.filament_value,280000)
  assert.equal(report.finished_value,14620)
  await assert.rejects(fulfilOrder(db,order.id,actor),/delivered and paid/)
  const past=await financialReport(db,'2000-01')
  assert.equal(past.revenue,0)
  assert.equal(past.filament_value,0)
  assert.equal(past.outstanding,0)
  const state=await (await backup(db,actor)).json()
  const copy=localDatabase()
  await restore(copy,state,actor)
  assert.equal((await financialReport(copy,month)).net,report.net)
})

test('expense edits are versioned, receipts private and recurring dates idempotent',async()=>{
  const db=localDatabase()
  const created=await saveExpense(db,{...expense,paidOn:null},actor)
  await saveExpense(db,{...expense,id:created.id,version:1},actor)
  await assert.rejects(saveExpense(db,{...expense,id:created.id,version:1},actor),/Version conflict/)
  await assert.rejects(attachReceipt(db,created.id,{name:'wrong.pdf',mime:'application/pdf',content:btoa('arbitrary content')},actor),/does not match/)
  const content='%PDF-1.4\nTest receipt\n'
  const receipt=await attachReceipt(db,created.id,{name:'receipt.pdf',mime:'application/pdf',content:btoa(content)},actor)
  assert.equal(await (await downloadReceipt(db,receipt.id)).text(),content)
  const env={DB:db,ASSETS:{fetch:async()=>new Response(null)}}
  const host='https://business.cobraa3d.com'
  assert.equal((await handle(appRequest(host+'/api/receipts/'+receipt.id),env)).status,401)
  const editor=async()=>({email:actor,role:'editor' as const})
  const authorized=await handle(appRequest(host+'/api/receipts/'+receipt.id),env,editor)
  assert.equal(authorized.headers.get('Cache-Control'),'private, no-store')
  assert.equal((await handle(appRequest(host+'/api/sheets'),env,editor)).status,403)
  assert.equal(recurrenceDate('2024-01-31','monthly',1),'2024-02-29')
  assert.equal(recurrenceDate('2024-01-31','monthly',2),'2024-03-31')
  await saveRule(db,{starts:'2024-01-31',ends:'2024-04-30',frequency:'monthly',expense:{...expense,incurredOn:'2024-01-31',paidOn:null}},actor)
  await Promise.all([postRecurring(db,'2024-03-31'),postRecurring(db,'2024-03-31')])
  const rows=await all(db,'SELECT incurred_on,paid_on FROM expenses WHERE rule_id IS NOT NULL ORDER BY incurred_on')
  assert.deepEqual(rows.map(row=>row.incurred_on),['2024-01-31','2024-02-29','2024-03-31'])
  assert.ok(rows.every(row=>row.paid_on===null))
})

class FakeWorkbook implements Workbook {
  readonly rows=new Map<string,Cell[][]>()
  fail=false
  async tabs() {
    return Array.from(this.rows.keys(),(title,index)=>({title,sheetId:index,gridProperties:{rowCount:1000,columnCount:24}}))
  }
  async setup(_tabs:Awaited<ReturnType<Workbook['tabs']>>,definitions:Parameters<Workbook['setup']>[1]) {
    for(const def of definitions) if(!this.rows.has(def.name)) this.rows.set(def.name,[def.columns])
  }
  async headers(names:string[]) {return new Map(names.map(name=>[name,this.rows.get(name)?.[0]??[]]))}
  async read(name:string) {return structuredClone(this.rows.get(name)??[])}
  async write(_tabs:Awaited<ReturnType<Workbook['tabs']>>,data:Map<string,Cell[][]>) {
    if(this.fail) throw new TypeError('Network offline')
    for(const [name,rows] of data) this.rows.set(name,structuredClone(rows))
  }
}
test('Sheets creates all tabs, recovers after an offline write, avoids duplicates and rejects conflict edits',async()=>{
  const db=localDatabase()
  const workbook=new FakeWorkbook()
  const connect=async()=>workbook
  const settings={workbook:'local_test_workbook_123',modules:[...sheetModules],automatic:true,twoWay:true}
  await saveSheetsSettings(db,settings,actor)
  assert.equal((await syncSheets(db,'test-secret',actor,connect)).status,'success')
  assert.ok(sheetModules.every(name=>workbook.rows.has(name)))
  const expenseId=crypto.randomUUID(),spoolId=crypto.randomUUID()
  const writeExpense:Cell[]=[crypto.randomUUID(),expenseId,0,'Shipping','Logistics','Test supplier',1200,'',0,false,today,today,'upi','I-5','operating','','','', 'Delivery']
  const writeSpool:Cell[]=[crypto.randomUUID(),spoolId,0,'Test brand','PLA','Blue',today,'Test supplier',1000000,80000,100000]
  workbook.rows.get('Expense Submissions')!.push(writeExpense)
  workbook.rows.get('Filament Purchase Submissions')!.push(writeSpool)
  workbook.fail=true
  assert.equal((await syncSheets(db,'test-secret',actor,connect)).status,'failed')
  assert.equal((await sql(db,'SELECT version FROM expenses WHERE id=?',expenseId).first())?.version,1)
  assert.equal((await sql(db,'SELECT version FROM filament_spools WHERE id=?',spoolId).first())?.version,1)
  workbook.fail=false
  assert.equal((await syncSheets(db,'test-secret',actor,connect)).status,'success')
  assert.equal(workbook.rows.get('Expenses')?.length,2)
  assert.equal(workbook.rows.get('Filament Purchases')?.length,2)
  assert.equal((await sql(db,'SELECT COUNT(*) AS count FROM sheets_submissions').first())?.count,2)
  const workbookState=await sheetsStatus(db,true)
  assert.ok(workbookState.lastSync)
  assert.ok(workbookState.runs.some(run=>run.status==='failed'))
  await saveExpense(db,{...expense,id:expenseId,version:1,description:'Updated in app'},actor)
  workbook.rows.get('Expense Submissions')!.push([crypto.randomUUID(),expenseId,1,...writeExpense.slice(3)])
  const spoolEdit=[crypto.randomUUID(),spoolId,1,...writeSpool.slice(3)]
  spoolEdit[5]='Red'
  workbook.rows.get('Filament Purchase Submissions')!.push(spoolEdit)
  assert.equal((await syncSheets(db,'test-secret',actor,connect)).status,'conflicts')
  assert.equal((await sql(db,'SELECT description FROM expenses WHERE id=?',expenseId).first())?.description,'Updated in app')
  assert.equal((await getSpool(db,spoolId)).colour,'Red')
  assert.ok(workbook.rows.get('Sync Results')?.some(row=>row[3]==='Conflict'))
  assert.equal(workbook.rows.get('Sales')?.length,1)
  workbook.rows.set('Sales',[['unrelated worksheet'],['preserve this']])
  const blocked=await syncSheets(db,'test-secret',actor,connect)
  assert.equal(blocked.status,'failed')
  assert.match(blocked.message,/different headers/)
  assert.equal(workbook.rows.get('Sales')?.[1][0],'preserve this')
})

test('Google adapter signs an OAuth assertion and writes literal values via managed ranges',async()=>{
  const {publicKey,privateKey}=await generateKeyPair('RS256',{extractable:true})
  const clientEmail='test-service@example.iam.gserviceaccount.com'
  const secret=JSON.stringify({client_email:clientEmail,private_key:await exportPKCS8(privateKey),token_uri:'https://untrusted.invalid'})
  let called=0
  const workbookId='mock_workbook_1234567'
  const transport:typeof fetch=async(input,init)=>{
    const url=new URL(String(input))
    called++
    if(url.hostname==='oauth2.googleapis.com'){
      assert.equal(url.pathname,'/token')
      const assertion=(init?.body as URLSearchParams).get('assertion')
      assert.ok(assertion)
      const jwt=await jwtVerify(assertion,publicKey,{issuer:clientEmail,audience:url.href,algorithms:['RS256']})
      assert.equal(jwt.payload.scope,'https://www.googleapis.com/auth/spreadsheets')
      return Response.json({access_token:'mock-token'})
    }
    assert.equal(url.hostname,'sheets.googleapis.com')
    assert.ok(url.pathname.includes(workbookId))
    assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer mock-token')
    if(init?.method==='POST'){
      const request=JSON.parse(String(init.body))
      assert.deepEqual(request.requests[0].updateCells.rows[1].values[0].userEnteredValue,{stringValue:'=1+1'})
      assert.equal(request.requests[0].updateCells.range.endColumnIndex,1)
    }
    return Response.json({sheets:[{properties:{title:'Expenses',sheetId:42,gridProperties:{rowCount:1000,columnCount:1}}}]})
  }
  const workbook=await googleWorkbook(secret,workbookId,transport)
  const tabs=await workbook.tabs()
  await workbook.write(tabs,new Map([['Expenses',[['name'],['=1+1']]]]))
  assert.equal(called,3)
})
