import { startAuditContext,endAuditContext } from './audit-changes.ts'
import { migrateReceiptFiles,receiptKey,type BackupBucket } from './backup-storage.ts'
import { strToU8, zipSync } from 'fflate'
import { z } from 'zod'
import { costSchema, settingsSchema } from '../src/costing.ts'
import { audit, HttpError, sql, type Database, type Row, type Statement, type Value } from './db.ts'
import { financialMonthsSQL } from './finance.ts'
import { productionLog } from './filament.ts'
import { todayIndia } from './ledger.ts'
import { eventSummary, inventorySummary, orderSummary } from './operations.ts'

const queries = {
  feedback:"SELECT page,note,actor,created_at FROM problem_notes ORDER BY created_at DESC,id DESC",
  products: `SELECT p.*,v.id AS variant_id,v.name AS variant,v.retail_paise,v.stall_paise,v.wholesale_paise,
    (SELECT unit_paise FROM product_costing_versions WHERE product_id=p.id ORDER BY version DESC LIMIT 1) AS unit_cost_paise
    FROM products p LEFT JOIN product_variants v ON v.product_id=p.id AND v.active=1`,
  sales: `SELECT s.id,s.event_id,s.order_id,s.created_at,s.total_paise,i.name,i.quantity,i.price_paise,i.cost_paise,i.discount_paise,
    (SELECT json_group_array(json_object('method',p.method,'amount_paise',p.amount_paise)) FROM payments p
    WHERE p.sale_id=s.id OR p.order_id=s.order_id) AS payments FROM sales s JOIN sale_items i ON i.sale_id=s.id WHERE s.voided_at IS NULL`,
  refunds: 'SELECT * FROM sale_refunds ORDER BY created_at DESC,id',
  orders: orderSummary,
  inventory: inventorySummary,
  expenses: 'SELECT * FROM expenses ORDER BY incurred_on DESC,id',
  filament: 'SELECT * FROM spool_stock ORDER BY purchased_on DESC,id',
  production: productionLog+' ORDER BY b.created_at DESC,b.id',
  finance: financialMonthsSQL+' ORDER BY month DESC',
  events: eventSummary,
}
const exportColumns: Record<keyof typeof queries, string> = {
  products:'id name sku category material image_url archived created_at updated_at variant_id variant retail_paise stall_paise wholesale_paise unit_cost_paise description source_url storefront_details',
  feedback:'page note actor created_at',
  refunds:'id sale_id sale_item_id replacement_sale_id amount_paise return_quantity method reason actor created_at',
  sales:'id event_id order_id created_at total_paise name quantity price_paise cost_paise discount_paise payments',
  orders:'id customer_id event_id customization delivery_on delivery_method notes production_status delivery_status created_at customer phone total paid sale_id items',
  inventory:'variant_id physical reserved available product sku variant',
  expenses:'id version description category supplier amount_paise gstin gst_paise gst_recoverable incurred_on paid_on payment_method invoice classification event_id product_id batch_id notes created_at spool_id',
  filament:'id version brand material colour purchased_on supplier net_mg cost_paise low_mg rate_paise consumed_mg remaining_mg status',
  production:'id variant_id product variant quantity kind cost_paise filament_paise notes created_at',
  finance:'month revenue cogs gross depreciation expenses filament_losses net unknown_cost capital inventory_purchases cash_in order_receipts cash_out cash_flow',
  events:'id name venue starts_on ends_on opening_stock closing_stock created_at orders revenue expenses units cogs payments',
}
const sanitizeCsv = (value: Value) => typeof value === 'string' && /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value
const csv = (rows: Value[][]) => '\uFEFF' + rows.map(row =>
  row.map(value => '"' + String(sanitizeCsv(value) ?? '').replaceAll('"','""') + '"').join(',')).join('\r\n')

const xml = (input: string) => input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const spreadsheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const officeNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const packageNs = 'http://schemas.openxmlformats.org/package/2006/relationships'
function excel(rows: Value[][]) {
  const content = rows.map(row => '<row>' + row.map(value => typeof value === 'number' ? `<c><v>${value}</v></c>` :
    `<c t="inlineStr"><is><t xml:space="preserve">${xml(String(value ?? ''))}</t></is></c>`).join('') + '</row>').join('')
  const files = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': `<Relationships xmlns="${packageNs}"><Relationship Id="rId1" Type="${officeNs}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${spreadsheetNs}" xmlns:r="${officeNs}"><sheets><sheet name="Records" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packageNs}"><Relationship Id="rId1" Type="${officeNs}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${spreadsheetNs}"><sheetData>${content}</sheetData></worksheet>`,
  }
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, value]) => [name,strToU8(value)])))
}

export async function exportFile(db: Database, name: string, format: string, actor: string) {
  if (!Object.hasOwn(queries,name) || !['csv','xlsx'].includes(format) || (name==='feedback'&&format!=='csv')) throw new HttpError(404, 'Export not found.')
  const results = await db.batch([sql(db, queries[name as keyof typeof queries],...(name==='finance'?[todayIndia().slice(0,7)]:[])), audit(db, actor, 'export.' + format, name)])
  const rows = results[0].results
  const columns = exportColumns[name as keyof typeof queries].split(' ')
  const cells = [columns, ...rows.map(row => columns.map(column => row[column] ?? null))]
  const body = format === 'csv' ? csv(cells) : new Uint8Array(excel(cells))
  return new Response(body, {headers: {
    'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="cobraa3d-${name}.${format}"`,
  }})
}

const legacyTables = ['business_settings','materials','products','product_variants','product_costing_versions','stall_events',
  'expenses','customers','pre_orders','pre_order_items','production_batches','inventory_movements','sales','sale_items','payments','audit_log'] as const
const version2Tables = ['business_settings','materials','products','product_variants','product_costing_versions','stall_events',
  'expense_rules','production_batches','filament_spools','expenses','expense_receipts','filament_movements',
  'customers','pre_orders','pre_order_items','inventory_movements','sales','sale_items','payments',
  'sheets_settings','sheets_runs','sheets_submissions','audit_log'] as const

const version4Tables=[...version2Tables,'sheet_dashboard_imports','historical_records','onboarding_steps',
  'accessory_presets','printers','production_jobs'] as const
const version5Tables=[...version4Tables,'audit_changes'] as const
const version6Tables=[...version5Tables,'bulk_imports'] as const
const version7Tables=[...version6Tables,'problem_notes'] as const
const version8Tables=[...version7Tables,'quotations'] as const
const version9Tables=[...version8Tables,'sale_refunds'] as const
const version10Tables=[...version9Tables,'opening_receivables','opening_collections'] as const
const version11Tables=[...version10Tables,'order_advance_refunds'] as const
const tables=[...version11Tables,'quotation_orders'] as const

export async function backupJSON(db:Database,bucket?:BackupBucket,actor?:string) {
  await migrateReceiptFiles(db,bucket)
  const data=await db.batch(tables.map(table=>sql(db,table==='expense_receipts'
    ? 'SELECT id,expense_id,name,mime,created_at,storage_key FROM expense_receipts ORDER BY rowid'
    : 'SELECT * FROM '+table+' ORDER BY rowid')))
  if (data[tables.indexOf('expense_receipts')].results.some(row=>!row.storage_key))
    throw new HttpError(409,'A receipt changed during backup. Retry the backup.')
  if (actor) await db.batch([audit(db,actor,'backup.download','all')])
  return JSON.stringify({version:12,tables:Object.fromEntries(tables.map((table,index)=>[table,data[index].results]))})
}

export async function backup(db: Database, actor: string,bucket?:BackupBucket) {
  return new Response(await backupJSON(db,bucket,actor), {headers: {
    'Content-Type':'application/json',
    'Content-Disposition':'attachment; filename="cobraa3d-backup.json"',
  }})
}

const stockSnapshot = z.record(z.uuid(),z.number().int())
const calculationSnapshot = z.object({cost:costSchema,settings:settingsSchema,result:z.object({
  batch:z.number().int().nonnegative(),unit:z.number().int().nonnegative(),recommended:z.number().int().nonnegative(),
})})
function validateEncodedFields(table: typeof tables[number], row: Row) {
  try {
    if (table === 'business_settings') settingsSchema.parse(JSON.parse(String(row.value)))
    if (table === 'product_costing_versions') {
      const {result} = calculationSnapshot.parse(JSON.parse(String(row.snapshot)))
      if (result.unit !== row.unit_paise) throw new Error('Cost mismatch')
    }
    if (table === 'stall_events') {
      stockSnapshot.parse(JSON.parse(String(row.opening_stock)))
      if (row.closing_stock !== null) stockSnapshot.parse(JSON.parse(String(row.closing_stock)))
    }
  } catch {
    throw new HttpError(400,'Invalid saved values in ' + table + '.')
  }
}

export async function restore(db: Database, input: unknown, actor: string,bucket?:BackupBucket,job?:string) {
  if (!input || typeof input !== 'object' || !('version' in input) || (input.version !== 1 && input.version !== 2 && input.version !== 3 && input.version !== 4 && input.version !== 5 && input.version !== 6 && input.version !== 7 && input.version !== 8 && input.version !== 9 && input.version !== 10 && input.version !== 11 && input.version !== 12) || !('tables' in input) ||
    !input.tables || typeof input.tables !== 'object' || Array.isArray(input.tables)) throw new HttpError(400,'Invalid backup format.')
  const data = input.tables as Record<string, unknown>
  const legacy=input.version===1
  const expected=legacy?legacyTables:input.version===2?version2Tables:input.version<=4?version4Tables:input.version===5?version5Tables:input.version===6?version6Tables:input.version===7?version7Tables:input.version===8?version8Tables:input.version===9?version9Tables:input.version===10?version10Tables:input.version===11?version11Tables:tables
  if (Object.keys(data).length!==expected.length || expected.some(table=>!Object.hasOwn(data,table)))
    throw new HttpError(400,'Backup must include all tables.')
  for (const table of tables) if(!Object.hasOwn(data,table)) data[table]=[]
  if (legacy) {
    if(Array.isArray(data.expenses)) data.expenses=data.expenses.map(row=>({...row,
      description:row.category,supplier:'',gstin:'',gst_paise:0,gst_recoverable:0,payment_method:'unspecified',
      paid_on:row.incurred_on,invoice:'',classification:'operating',product_id:null,batch_id:null,rule_id:null,version:1,spool_id:null,
    }))
    if(Array.isArray(data.pre_orders)) data.pre_orders=data.pre_orders.map(row=>({...row,cancelled_at:null}))
    if(Array.isArray(data.production_batches)) data.production_batches=data.production_batches.map(row=>({...row,kind:'finished',request_hash:null}))
  }
  if (Array.isArray(data.products)) {
    const costed=new Set(Array.isArray(data.product_costing_versions)?data.product_costing_versions.map(row=>row.product_id):[])
    data.products=data.products.map(row=>({description:'',source_url:null,storefront_details:null,fulfilment:'ready_stock',
      lifecycle:row.archived?'archived':costed.has(row.id)?'active':'costing_pending',...row}))
  }
  if (Array.isArray(data.sales)) data.sales=data.sales.map(row=>({voided_at:null,voided_by:null,...row}))
  if (Array.isArray(data.expense_receipts)) {
    if(input.version>=4) {
      for (const row of data.expense_receipts) {
        if (!row || !z.uuid().safeParse(row.id).success || row.storage_key!==receiptKey(row.id))
          throw new HttpError(400,'Invalid receipt storage reference.')
        if (!bucket || !await bucket.head(row.storage_key)) throw new HttpError(409,'A backup receipt file is missing. Restore its storage object first.')
      }
      data.expense_receipts=data.expense_receipts.map(row=>({...row,content:''}))
    } else {
      data.expense_receipts=data.expense_receipts.map(row=>({storage_key:null,...row}))
    }
  }
  if(Array.isArray(data.sales)) data.sales=data.sales.map(row=>({offline_replay:0,customer_id:null,...row}))
  for(const key of ['sale_items','pre_order_items','production_batches']) {
    const rows=data[key]
    if(Array.isArray(rows)) data[key]=rows.map(row=>({depreciation_paise:null,...row}))
  }
  if(Array.isArray(data.filament_spools)) data.filament_spools=data.filament_spools.map(row=>({opening:0,...row}))
  if(Array.isArray(data.pre_orders)) data.pre_orders=data.pre_orders.map(row=>({request_hash:null,...row}))
  if(Array.isArray(data.pre_order_items)) data.pre_order_items=data.pre_order_items.map(row=>({discount_paise:0,costing_pending:0,...row}))
  const reopenedOrders:Row[]=[]
  const advanceRefunds=data.order_advance_refunds as Row[]
  if(Array.isArray(data.pre_orders)&&Array.isArray(advanceRefunds)){
    const cancelled=new Set(advanceRefunds.map(row=>row.order_id))
    data.pre_orders=data.pre_orders.map(row=>{
      if(!cancelled.has(row.id))return row
      if(row.delivery_status!=='cancelled'||!row.cancelled_at)throw new HttpError(400,'Refunded order is missing its cancellation state.')
      reopenedOrders.push(row)
      return {...row,delivery_status:'pending',cancelled_at:null}
    })
  }
  const schema = await db.batch(tables.map(table => sql(db,`PRAGMA table_info(${table})`)))
  const statements: Statement[] = []
  const salePayments: Statement[] = []
  const sales: Statement[] = []
  const items: Statement[] = []
  const refunds: Statement[]=[]
  const orderRefunds: Statement[]=[]
  for (const [index,table] of tables.entries()) {
    const rows = data[table]
    if (!Array.isArray(rows)) throw new HttpError(400,'Backup is missing ' + table + '.')
    const columns = schema[index].results
    const normal:Row[]=[]
    const deferred:Row[]=[]
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).length !== columns.length) throw new HttpError(400,'Invalid ' + table + ' record.')
      columns.forEach(column => {
        const value = row[String(column.name)]
        if ((value === null && !column.notnull && !column.pk) ||
          (column.type === 'INTEGER' && Number.isSafeInteger(value)) ||
          (column.type === 'TEXT' && typeof value === 'string')) return value as Value
        throw new HttpError(400,'Invalid ' + table + '.' + column.name + ' value.')
      })
      validateEncodedFields(table,row)
      if (table==='payments' && row.sale_id) deferred.push(row)
      else normal.push(row)
    }
    const columnsSQL=columns.map(column=>column.name).join(',')
    const valuesSQL=columns.map(column=>`json_extract(value,'$.${column.name}')`).join(',')
    const addChunks=(records:Row[],destination:Statement[])=>{
      const encoder=new TextEncoder()
      let packet:string[]=[]
      let size=2
      const flush=()=>{
        if(packet.length) destination.push(sql(db,`INSERT INTO ${table}(${columnsSQL})
          SELECT ${valuesSQL} FROM json_each(?) ORDER BY CAST(key AS INTEGER)`,'['+packet.join(',')+']'))
        packet=[]
        size=2
      }
      for(const row of records) {
        const encoded=JSON.stringify(row)
        const length=encoder.encode(encoded).byteLength+1
        if(size+length>500_000) flush()
        packet.push(encoded)
        size+=length
      }
      flush()
    }
    addChunks(normal,table==='sales'?sales:table==='sale_items'?items:table==='sale_refunds'?refunds:table==='order_advance_refunds'?orderRefunds:statements)
    addChunks(deferred,salePayments)
  }
  // Event closure is historical during restore. Restore sales with open events, then reinstate their snapshots.
  const eventRows = data.stall_events as Row[]
  const eventClosures = eventRows.filter(row => row.closing_stock !== null)
  const eventUpdates = eventClosures.map(row => sql(db,'UPDATE stall_events SET closing_stock=? WHERE id=?',row.closing_stock,row.id))
  await db.batch([
    ...(job?[sql(db,`INSERT INTO restore_jobs(id,actor) VALUES (?,(SELECT actor FROM restore_jobs WHERE id=? AND actor=?))
        ON CONFLICT(id) DO UPDATE SET actor=excluded.actor`,job,job,actor)]:[]),
    sql(db,`UPDATE sheets_lock SET owner=CASE WHEN until_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN NULL ELSE owner END WHERE id=1`),
    startAuditContext(db,actor,true),
    ...[...tables].reverse().map(table => sql(db,'DELETE FROM ' + table)),
    ...statements, sql(db,'UPDATE stall_events SET closing_stock=NULL'),
    ...sales, ...items, ...refunds, ...salePayments, ...eventUpdates,
    ...orderRefunds,
    ...reopenedOrders.map(row=>sql(db,"UPDATE pre_orders SET delivery_status='cancelled',cancelled_at=? WHERE id=?",row.cancelled_at,row.id)),
    endAuditContext(db),
    audit(db, actor, 'backup.restore', 'all'),
    ...(job?[sql(db,'DELETE FROM restore_jobs WHERE id=?',job)]:[]),
  ])
  return {restored: true}
}
