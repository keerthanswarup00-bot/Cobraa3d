import { auditedBatch } from './audit-changes.ts'
import { z } from 'zod'
import { sheetModules,type SheetModule } from '../src/sheets-options.ts'
import { all,audit,HttpError,sql,type Database,type Row } from './db.ts'
import { date, eventSummary } from './operations.ts'
import { expenseSchema,expenseStatement,requireVersion,todayIndia } from './ledger.ts'
import { purchaseSchema,productionLog,spoolStatement } from './filament.ts'
import { financePositionSQL,financialMonthsSQL } from './finance.ts'
import { googleWorkbook,SheetsError,type Cell,type Workbook } from './google-sheets.ts'

const historicalWorkbook='1JV6-YjZFjUL1fLuRi3uKmW5OPcb7MfbRKgOr_Qq06Ss'
function requireLiveWorkbook(id:string) {
  if(id===historicalWorkbook) throw new HttpError(409,'Use a separate live workbook. The original finance workbook is reserved for historical reconciliation.')
}
const configSchema=z.object({
  workbook:z.string().trim().regex(/^[A-Za-z0-9_-]{15,120}$/),
  modules:z.array(z.enum(sheetModules)).min(1).max(sheetModules.length).transform(list=>[...new Set(list)]),
  automatic:z.boolean(),
  twoWay:z.boolean(),
})
type Config=z.output<typeof configSchema>
type Source={query:string;columns:string[];bind?:string[]}
const financialColumns='month revenue cogs gross expenses filament_losses net cash_in order_receipts cash_out cash_flow'
const expenseColumns='description category supplier amount_paise gstin gst_paise gst_recoverable incurred_on paid_on payment_method invoice classification event_id product_id batch_id notes spool_id'
const purchaseColumns='brand material colour purchased_on supplier net_mg cost_paise low_mg'
function source(query:string,columns:string,bind?:string[]):Source {return {query,columns:columns.split(' '),bind}}
function sheetSources(month:string):Record<SheetModule,Source> {
  return {
    Dashboard:source(`SELECT f.*,p.* FROM (${financialMonthsSQL}) f CROSS JOIN (${financePositionSQL}) p WHERE f.month=?`,
      financialColumns+' filament_value finished_value outstanding open_advances',[month,month]),
    Products:source(`SELECT p.id,p.sku,p.name,p.category,p.material,p.archived,
      (SELECT unit_paise FROM product_costing_versions WHERE product_id=p.id ORDER BY version DESC LIMIT 1) AS unit_paise
      FROM products p ORDER BY p.id`,'sku name category material archived unit_paise'),
    Sales:source(`SELECT s.id,s.event_id,s.order_id,s.total_paise,s.created_at,
      (SELECT COALESCE(SUM(quantity*cost_paise),0) FROM sale_items WHERE sale_id=s.id) AS cogs_paise
      FROM sales s WHERE s.voided_at IS NULL ORDER BY s.created_at,s.id`,'event_id order_id total_paise cogs_paise created_at'),
    Expenses:source('SELECT * FROM expenses ORDER BY incurred_on,id',expenseColumns),
    'Filament Inventory':source('SELECT * FROM spool_stock ORDER BY purchased_on,id',
      purchaseColumns+' rate_paise consumed_mg remaining_mg status'),
    'Filament Purchases':source('SELECT * FROM filament_spools ORDER BY purchased_on,id',purchaseColumns),
    'Production Log':source(productionLog+' ORDER BY b.created_at,b.id','product variant quantity kind cost_paise filament_paise created_at notes'),
    'Pre-orders':source(`SELECT o.id,o.event_id,o.delivery_on,o.production_status,o.delivery_status,
      (SELECT SUM(quantity*price_paise-discount_paise) FROM pre_order_items WHERE order_id=o.id) AS total_paise,
      (SELECT COALESCE(SUM(amount_paise),0) FROM payments WHERE order_id=o.id) AS paid_paise,
      (SELECT id FROM sales WHERE order_id=o.id) AS sale_id
      FROM pre_orders o ORDER BY o.created_at,o.id`,'event_id delivery_on production_status delivery_status total_paise paid_paise sale_id'),
    'Stall Events':source(eventSummary+' ORDER BY e.starts_on,e.id','name venue starts_on ends_on orders revenue expenses units cogs payments'),
    Assets:source("SELECT * FROM expenses WHERE classification='capital' ORDER BY incurred_on,id",
      'description category supplier amount_paise gst_paise gst_recoverable incurred_on paid_on invoice'),
    'Monthly Profit and Loss':source(financialMonthsSQL+' ORDER BY month',financialColumns,[month]),
  }
}
const importTabs={
  'Expense Submissions':{name:'Expenses',columns:expenseColumns.split(' '),table:'expenses'},
  'Filament Purchase Submissions':{name:'Filament Purchases',columns:purchaseColumns.split(' '),table:'filament_spools'},
} as const
type ImportTab=keyof typeof importTabs
const importNames=Object.keys(importTabs) as ImportTab[]
const prefixes=['submission_id','record_id','base_version']
const resultsColumns=['submission_id','module','record_id','status','message']
const uuid=z.uuid()
const string=(cell:Cell|undefined)=>String(cell??'').trim()
function integer(cell:Cell|undefined) {
  const value=string(cell)
  return /^\d+$/.test(value)?Number(value):NaN
}
const nullable=(cell:Cell|undefined)=>string(cell)||null
const requiredDate=(cell:Cell|undefined)=>date.parse(typeof cell==='number'&&Number.isInteger(cell)&&cell>=36526&&cell<=73050
  ?new Date((cell-25569)*86400000).toISOString().slice(0,10):string(cell))
const recoverable=(cell:Cell|undefined)=>{
  const value=string(cell).toLowerCase()
  if(['','0','false','no'].includes(value)) return false
  if(['1','true','yes'].includes(value)) return true
  throw new Error('Invalid GST recoverability')
}
function parseSubmission(tab:ImportTab,row:Cell[]) {
  const [submissionId,id]=row.slice(0,2).map(value=>uuid.parse(value))
  if(!submissionId||!id) throw new Error('Missing submission or record ID')
  const version=z.number().int().min(0).parse(integer(row[2]))
  if(tab==='Expense Submissions') return {submissionId,id,version,entry:expenseSchema.parse({
    description:string(row[3]),category:string(row[4]),supplier:string(row[5]),amount:integer(row[6]),gstin:string(row[7]),
    gst:string(row[8])?integer(row[8]):0,recoverable:recoverable(row[9]),incurredOn:requiredDate(row[10]),
    paidOn:string(row[11])?requiredDate(row[11]):null,method:string(row[12])||'unspecified',invoice:string(row[13]),classification:string(row[14])||'operating',
    event:nullable(row[15]),product:nullable(row[16]),batch:nullable(row[17]),notes:string(row[18]),spool:nullable(row[19]),
  })}
  return {submissionId,id,version,entry:purchaseSchema.parse({
    brand:string(row[3]),material:string(row[4]),colour:string(row[5]),purchasedOn:requiredDate(row[6]),supplier:string(row[7]),
    net:integer(row[8]),cost:integer(row[9]),low:string(row[10])?integer(row[10]):0,
  })}
}

export async function getSheetsSettings(db:Database):Promise<Config|null> {
  const row=await sql(db,'SELECT workbook,modules,automatic,two_way FROM sheets_settings WHERE id=1').first()
  return row?configSchema.parse({workbook:row.workbook,modules:JSON.parse(String(row.modules)),automatic:!!row.automatic,twoWay:!!row.two_way}):null
}
export async function saveSheetsSettings(db:Database,body:unknown,actor:string) {
  const cfg=configSchema.parse(body)
  requireLiveWorkbook(cfg.workbook)
  await auditedBatch(db,actor,[sql(db,`INSERT INTO sheets_settings(id,workbook,modules,automatic,two_way) VALUES (1,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET workbook=excluded.workbook,modules=excluded.modules,automatic=excluded.automatic,two_way=excluded.two_way`,
  cfg.workbook,JSON.stringify(cfg.modules),Number(cfg.automatic),Number(cfg.twoWay)),audit(db,actor,'sheets.settings','1')])
  return cfg
}
export async function sheetsStatus(db:Database,configured:boolean) {
  const settings=await getSheetsSettings(db)
  const runs=settings?await all(db,'SELECT id,status,started_at,finished_at,message FROM sheets_runs WHERE workbook=? ORDER BY started_at DESC,rowid DESC LIMIT 25',settings.workbook):[]
  const last=settings?await sql(db,`SELECT finished_at FROM sheets_runs WHERE workbook=? AND status IN ('success','conflicts')
    ORDER BY finished_at DESC LIMIT 1`,settings.workbook).first():null
  return {settings,configured,lastSync:last?.finished_at??null,runs}
}

const sameHeaders=(actual:Cell[]|undefined,expected:string[])=>Array.isArray(actual)&&expected.every((heading,index)=>heading===actual[index])
async function applySubmissions(db:Database,cfg:Config,workbook:Workbook,name:ImportTab,budget:{remaining:number}) {
  const def=importTabs[name]
  const headings=[...prefixes,...def.columns]
  const [grid,receipts]=await Promise.all([
    workbook.read(name,headings.length),
    all<{id:string;payload:string;record_id:string;version:number}>(db,
      'SELECT id,payload,record_id,version FROM sheets_submissions WHERE workbook=? AND module=?',cfg.workbook,def.name),
  ])
  if(!sameHeaders(grid[0],headings)) throw new SheetsError(name+' has changed column headers. Restore the headers before retrying.')
  if(grid.length>10001) throw new SheetsError(name+' contains more than 10,000 rows. Archive processed submissions.')
  const accepted=new Map(receipts.map(row=>[row.id,row]))
  const counts=new Map<string,number>()
  const rows=grid.slice(1).filter(row=>row.some(value=>value!==null&&value!==''))
  for(const row of rows) counts.set(string(row[0]),(counts.get(string(row[0]))??0)+1)
  const output:Cell[][]=[]
  for(const [index,row] of rows.entries()) {
    const ref=string(row[0])||'Missing ID · submission '+(index+1)
    const record=string(row[1])
    const add=(state:string,message:string)=>output.push([ref,def.name,record,state,message])
    if((counts.get(string(row[0]))??0)>1){add('Conflict','Duplicate submission ID.');continue}
    let parsed:ReturnType<typeof parseSubmission>
    try {parsed=parseSubmission(name,row)} catch {add('Conflict','Invalid submission. Review required IDs, YYYY-MM-DD dates, amounts and fields.');continue}
    const fingerprint=JSON.stringify({id:parsed.id,version:parsed.version,entry:parsed.entry})
    const previous=accepted.get(ref)
    if(previous) {
      if(previous.payload===fingerprint) add('Applied','Record version '+previous.version)
      else add('Conflict','An applied submission is immutable. Submit a new ID.')
      continue
    }
    if(budget.remaining<=0){add('Pending','The next synchronization will retry this submission.');continue}
    budget.remaining--
    try {
      await requireVersion(db,def.table,parsed.id,parsed.version)
      const change=def.table==='expenses'?expenseStatement:spoolStatement
      await db.batch([
        change(db,parsed.id,parsed.version,parsed.entry),
        sql(db,`INSERT INTO sheets_submissions(workbook,module,id,payload,record_id,version) VALUES (?,?,?,?,?,?)`,
          cfg.workbook,def.name,parsed.submissionId,fingerprint,parsed.id,parsed.version+1),
        audit(db,'google-sheets','sheets.import.'+def.table,parsed.id),
      ])
      add('Applied','Record version '+(parsed.version+1))
    } catch(error) {
      if(error instanceof HttpError && error.status===409) add('Conflict',error.message)
      else if(error instanceof Error && /constraint|locked after a stock movement|outside the spool capacity|product does not match/i.test(error.message))
        add('Conflict','The record changed, has an invalid association, or has locked purchase values.')
      else throw error
    }
  }
  return output
}

function rowVersion(row:Row,content:Cell[],useRecordVersion:boolean) {
  if(useRecordVersion && typeof row.version==='number') return row.version
  // A stable numeric revision for read-only projections, including derived totals.
  let hash=2166136261
  for(const char of JSON.stringify(content)) hash=Math.imul(hash^char.charCodeAt(0),16777619)
  return hash>>>0
}
export async function syncSheets(db:Database,secret:string,actor:string,connect=googleWorkbook,cfg?:Config) {
  const settings=cfg??await getSheetsSettings(db)
  if(!settings||!secret) throw new HttpError(400,'Configure a workbook and the Google service-account secret first.')
  requireLiveWorkbook(settings.workbook)
  const id=crypto.randomUUID()
  const start=new Date()
  const started=start.toISOString()
  const expires=new Date(start.valueOf()+300000).toISOString()
  const [,lease]=await db.batch([
    sql(db,`INSERT INTO sheets_lock(id,owner,until_at) VALUES(1,?,?)
      ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,until_at=excluded.until_at WHERE sheets_lock.until_at<?`,id,expires,started),
    sql(db,'SELECT owner FROM sheets_lock WHERE id=1'),
  ])
  if(lease.results[0]?.owner!==id) throw new HttpError(409,'A synchronization is already running.')
  let status='success'
  let message=''
  try {
    await db.batch([
      sql(db,"UPDATE sheets_runs SET status='failed',finished_at=?,message='The previous run expired. Changes will be reconciled on retry.' WHERE status='running'",started),
      sql(db,"INSERT INTO sheets_runs(id,workbook,actor,status,started_at) VALUES (?,?,?,'running',?)",id,settings.workbook,actor,started),
    ])
    const workbook:Workbook=await connect(secret,settings.workbook)
    const exports=sheetSources(todayIndia().slice(0,7))
    const inputs=settings.twoWay?importNames.filter(name=>settings.modules.includes(importTabs[name].name)):[]
    const definitions=[
      ...settings.modules.map(name=>({name,columns:['record_id','version',...exports[name].columns],managed:true})),
      ...inputs.map(name=>({name,columns:[...prefixes,...importTabs[name].columns],managed:false})),
      ...(inputs.length?[{name:'Sync Results',columns:resultsColumns,managed:true}]:[]),
    ]
    const before=await workbook.tabs()
    const existing=definitions.filter(definition=>before.some(tab=>tab.title===definition.name))
    const headers=await workbook.headers(existing.map(definition=>definition.name))
    for(const definition of existing) {
      if(!sameHeaders(headers.get(definition.name),definition.columns))
        throw new SheetsError(definition.name+' already exists with different headers. Use a dedicated workbook or restore the managed headers.')
    }
    await workbook.setup(before,definitions)
    const replies:Cell[][]=[]
    for(const name of inputs) replies.push(...await applySubmissions(db,settings,workbook,name,{remaining:6}))
    const data=await db.batch(settings.modules.map(name=>{
      const entry=exports[name]
      return sql(db,`SELECT * FROM (${entry.query}) LIMIT 10001`,...(entry.bind??[]))
    }))
    const payload=new Map<string,Cell[][]>()
    for(const [index,name] of settings.modules.entries()) {
      const entry=exports[name]
      payload.set(name,[['record_id','version',...entry.columns],...data[index].results.map(row=>{
        const values=entry.columns.map(column=>row[column]??null)
        return [row.id??row.month,rowVersion(row,values,name==='Expenses'||name==='Filament Purchases'),...values]
      })])
    }
    if(inputs.length) payload.set('Sync Results',[resultsColumns,...replies])
    const tabs=await workbook.tabs()
    const refreshed=new Date()
    const [,currentLease]=await db.batch([
      sql(db,'UPDATE sheets_lock SET until_at=? WHERE id=1 AND owner=? AND until_at>?',
        new Date(refreshed.valueOf()+300000).toISOString(),id,refreshed.toISOString()),
      sql(db,'SELECT owner,until_at FROM sheets_lock WHERE id=1'),
    ])
    const current=currentLease.results[0]
    if(current?.owner!==id||String(current?.until_at)<=refreshed.toISOString()) throw new SheetsError('Synchronization expired. Retry to reconcile saved submissions.')
    await workbook.write(tabs,payload)
    const conflicts=replies.filter(reply=>reply[3]==='Conflict').length
    const remaining=replies.filter(reply=>reply[3]==='Pending').length
    if(conflicts||remaining) status='conflicts'
    message=conflicts||remaining?`${conflicts} conflict(s) and ${remaining} pending. See the workbook’s Sync Results tab.`:'Workbook synchronized.'
  } catch(error) {
    status='failed'
    message=error instanceof SheetsError?error.message:'Synchronization could not finish. Check the connection and retry.'
  } finally {
    await db.batch([
      sql(db,'UPDATE sheets_runs SET status=?,finished_at=?,message=? WHERE id=?',status,new Date().toISOString(),message,id),
      sql(db,'DELETE FROM sheets_lock WHERE id=1 AND owner=?',id),
    ])
  }
  return {id,status,message}
}
