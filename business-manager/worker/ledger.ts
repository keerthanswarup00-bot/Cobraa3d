import { receiptBytes,receiptKey,type BackupBucket } from './backup-storage.ts'
import { z } from 'zod'
import { money } from '../src/costing.ts'
import { idSchema,label } from './validation.ts'
import { all,audit,HttpError,sql,type Database,type Statement,type Value } from './db.ts'

const date = z.iso.date()
const optId = idSchema.nullable().default(null)
const short = z.string().trim().max(200).default('')
export const expenseSchema = z.object({
  description:short,category:label,supplier:short,amount:money.positive(),
  gstin:z.string().trim().toUpperCase().regex(/^(?:[0-9]{2}[A-Z0-9]{13})?$/).default(''),
  gst:money.default(0),recoverable:z.boolean().default(false),
  incurredOn:date,paidOn:date.nullable().optional(),
  method:z.enum(['unspecified','cash','upi','card','bank','other']).default('unspecified'),
  invoice:short, classification:z.enum(['operating','production','capital','inventory']).default('operating'),
  event:optId, product:optId, batch:optId, spool:optId, notes:z.string().max(2000).default(''),
}).superRefine((entry,ctx)=>{
  if (entry.gst>entry.amount || (entry.recoverable&&!entry.gst)) ctx.addIssue({code:'custom',path:['gst'],message:'Enter valid GST included in the gross amount.'})
  if ((entry.classification==='inventory')!==!!entry.spool) ctx.addIssue({code:'custom',path:['spool'],message:'Link inventory receipts to an existing spool purchase.'})
  if (entry.paidOn && entry.paidOn<entry.incurredOn) ctx.addIssue({code:'custom',path:['paidOn'],message:'Payment date must be on or after the expense date.'})
})

const editSchema = z.object({id:idSchema.optional(),version:z.number().int().nonnegative().default(0)})
export const expenseSelect = `SELECT e.*, (SELECT count(*) FROM expense_receipts WHERE expense_id=e.id) AS receipts FROM expenses e`

function expenseData(entry:z.output<typeof expenseSchema>) {
  return {
    description:entry.description||entry.category,category:entry.category,supplier:entry.supplier,amount_paise:entry.amount,
    gstin:entry.gstin,gst_paise:entry.gst,gst_recoverable:Number(entry.recoverable),incurred_on:entry.incurredOn,
    paid_on:entry.paidOn===undefined?entry.incurredOn:entry.paidOn,payment_method:entry.method,invoice:entry.invoice,
    classification:entry.classification,event_id:entry.event,product_id:entry.product,batch_id:entry.batch,spool_id:entry.spool,notes:entry.notes,
  }
}

export function versioned(db:Database,table:'expenses'|'filament_spools',id:string,version:number,fields:Record<string,Value>) {
  const keys=Object.keys(fields)
  const values=Object.values(fields)
  if (!version) return sql(db,`INSERT INTO ${table}(id,${keys.join(',')}) VALUES (?,${keys.map(()=>'?').join(',')})`,id,...values)
  return sql(db,`UPDATE ${table} SET ${keys.map(key=>key+'=?').join(',')},
    version=CASE WHEN version=? THEN version+1 ELSE NULL END WHERE id=?`,...values,version,id)
}

export function expenseStatement(db:Database,id:string,version:number,entry:unknown) {
  return versioned(db,'expenses',id,version,expenseData(expenseSchema.parse(entry)))
}

export async function requireVersion(db:Database,table:'expenses'|'filament_spools',id:string,version:number) {
  const existing=await sql(db,`SELECT version FROM ${table} WHERE id=?`,id).first<{version:number}>()
  if ((existing?.version??0)!==version) throw new HttpError(409,'Version conflict. Refresh and review the latest record.')
}

export async function saveExpense(db:Database,body:unknown,actor:string) {
  const edit=editSchema.parse(body)
  const id=edit.id??crypto.randomUUID()
  await requireVersion(db,'expenses',id,edit.version)
  await db.batch([expenseStatement(db,id,edit.version,body),audit(db,actor,edit.version?'expense.update':'expense.create',id)])
  return {id,version:edit.version+1}
}

const receiptSchema=z.object({name:z.string().min(1).max(180),mime:z.enum(['application/pdf','image/jpeg','image/png','image/webp']),
  content:z.base64().max(1_000_000)})
const signatures={'application/pdf':'%PDF-','image/jpeg':'\xff\xd8\xff','image/png':'\x89PNG\r\n\x1a\n','image/webp':'RIFF'}
export async function attachReceipt(db:Database,expense:string,body:unknown,actor:string,bucket?:BackupBucket) {
  const entry=receiptSchema.parse(body)
  const start=atob(entry.content.slice(0,16))
  if (!start.startsWith(signatures[entry.mime]) || (entry.mime==='image/webp'&&start.slice(8,12)!=='WEBP')) {
    throw new HttpError(400,'File content does not match the receipt type.')
  }
  const id=crypto.randomUUID()
  const key=bucket?receiptKey(id):null
  if (bucket&&key) await bucket.put(key,receiptBytes(entry.content))
  await db.batch([
    sql(db,'INSERT INTO expense_receipts(id,expense_id,name,mime,content,storage_key) VALUES (?,?,?,?,?,?)',id,expense,entry.name,entry.mime,key?'':entry.content,key),
    audit(db,actor,'expense.receipt.attach',expense),
  ])
  return {id}
}
export async function downloadReceipt(db:Database,id:string,bucket?:BackupBucket) {
  const file=await sql(db,'SELECT name,mime,content,storage_key FROM expense_receipts WHERE id=?',id).first<{name:string;mime:string;content:string;storage_key:string|null}>()
  if (!file) throw new HttpError(404,'Receipt not found.')
  const object=file.storage_key ? await bucket?.get(file.storage_key) : null
  if (file.storage_key&&!object) throw new HttpError(503,'The receipt file is temporarily unavailable.')
  return new Response(object?.body??receiptBytes(file.content),{headers:{
    'Content-Type':file.mime,'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(file.name).replaceAll("'",'%27')}`,
  }})
}

const recurrenceSchema=z.object({starts:date,ends:date.nullable(),frequency:z.enum(['weekly','monthly','yearly']),expense:expenseSchema})
export async function saveRule(db:Database,body:unknown,actor:string) {
  const entry=recurrenceSchema.parse(body)
  if (entry.expense.spool) throw new HttpError(400,'A spool receipt cannot be recurring.')
  if (entry.ends && entry.ends<entry.starts) throw new HttpError(400,'End date is before the first occurrence.')
  if (entry.starts<'2000-01-01') throw new HttpError(400,'Use a start date in 2000 or later.')
  const id=crypto.randomUUID()
  await db.batch([
    sql(db,'INSERT INTO expense_rules(id,template,starts_on,ends_on,frequency) VALUES (?,?,?,?,?)',
      id,JSON.stringify(entry.expense),entry.starts,entry.ends,entry.frequency),audit(db,actor,'expense.rule.create',id),
  ])
  return {id}
}
export const todayIndia=(at=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(at)
export function recurrenceDate(start:string,frequency:string,index:number) {
  const [year,month,day]=start.split('-').map(Number)
  if (frequency==='weekly') return new Date(Date.UTC(year,month-1,day+7*index)).toISOString().slice(0,10)
  const months=month-1+(frequency==='yearly'?12:1)*index
  const end=new Date(Date.UTC(year,months+1,0)).getUTCDate()
  return new Date(Date.UTC(year,months,Math.min(day,end))).toISOString().slice(0,10)
}
export async function postRecurring(db:Database,through=todayIndia()) {
  const rules=await all<{id:string;template:string;starts_on:string;ends_on:string|null;frequency:string}>(db,
    'SELECT id,template,starts_on,ends_on,frequency FROM expense_rules WHERE active=1 AND starts_on<=? ORDER BY starts_on,id',through)
  const rows=await all<{rule_id:string;incurred_on:string}>(db,'SELECT rule_id,MAX(incurred_on) AS incurred_on FROM expenses WHERE rule_id IS NOT NULL GROUP BY rule_id')
  const last=new Map(rows.map(row=>[row.rule_id,row.incurred_on]))
  const statements:Statement[]=[]
  for (const rule of rules) {
    const entry=expenseSchema.parse(JSON.parse(rule.template))
    for (let index=0;index<6000 && statements.length<200;index++) {
      const occurs=recurrenceDate(rule.starts_on,rule.frequency,index)
      if (occurs>through || (rule.ends_on && occurs>rule.ends_on)) break
      if (occurs<=(last.get(rule.id)??'')) continue
      const data={...expenseData({...entry,incurredOn:occurs,paidOn:null,invoice:''}),rule_id:rule.id}
      statements.push(sql(db,`INSERT INTO expenses(id,${Object.keys(data).join(',')}) VALUES (?,${Object.keys(data).map(()=>'?').join(',')})
        ON CONFLICT(rule_id,incurred_on) DO NOTHING`,crypto.randomUUID(),...Object.values(data)))
    }
  }
  if (statements.length) await db.batch(statements)
  return {processed:statements.length}
}
