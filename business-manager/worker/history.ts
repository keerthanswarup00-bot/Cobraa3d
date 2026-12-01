import { z } from 'zod'
import { all,audit,HttpError,sql,type Database } from './db.ts'
import { idSchema } from './validation.ts'

const month=z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/)
const amount=z.number().int().min(0).max(10_000_000_000)
const record=z.object({id:z.string().min(1).max(250),source:z.string().min(1).max(150),tab:z.string().min(1).max(80),
  row:z.number().int().positive(),raw:z.array(z.union([z.string(),z.number(),z.boolean(),z.null()])).max(40),
  kind:z.enum(['sale','expense','investment','reference']),month:month.nullable(),day:z.iso.date().nullable(),
  description:z.string().max(300),amount:amount.nullable(),quantity:z.number().int().positive().nullable(),
  classification:z.enum(['operating','production','capital','inventory']),flag:z.string().max(500),
}).refine(r=>!r.day||r.day.slice(0,7)===r.month,{message:'The record date must match its month.'})

export async function stageHistory(db:Database,body:unknown,actor:string) {
  const records=z.array(record).min(1).max(250).parse(body)
  await db.batch([
    ...records.map(r=>sql(db,`INSERT INTO historical_records(id,source,tab,source_row,raw,kind,month,occurred_on,description,
      amount_paise,quantity,classification,flag) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source,tab,source_row) DO NOTHING`,
      r.id,r.source,r.tab,r.row,JSON.stringify(r.raw),r.kind,r.month,r.day,r.description,r.amount,r.quantity,r.classification,r.flag)),
    audit(db,actor,'history.stage',records[0].source),
  ])
  return {received:records.length}
}

export const listHistory=(db:Database)=>all(db,`SELECT h.id,h.source,h.tab,h.source_row,h.kind,h.month,h.occurred_on,
  h.description,h.amount_paise,h.quantity,h.product_id,h.cogs_paise,h.classification,h.status,h.flag,h.review_note,
  (SELECT COUNT(*) FROM historical_records d WHERE d.id<>h.id AND d.kind=h.kind AND d.month IS h.month
    AND d.occurred_on IS h.occurred_on AND d.amount_paise=h.amount_paise AND d.description=h.description
    AND d.status<>'excluded') AS duplicates
  FROM historical_records h WHERE h.kind<>'reference' ORDER BY h.source,h.tab,h.source_row`)

const decision=z.object({status:z.enum(['pending','approved','excluded']),classification:z.enum(['operating','production','capital','inventory']),
  month:month.nullable(),product:idSchema.nullable(),cogs:amount.nullable(),notes:z.string().trim().max(2000)})
export async function reviewHistory(db:Database,id:string,body:unknown,actor:string) {
  const input=decision.parse(body)
  const row=await sql(db,'SELECT * FROM historical_records WHERE id=?',id).first()
  if(!row||row.kind==='reference') throw new HttpError(404,'Review record not found.')
  if(row.occurred_on&&String(row.occurred_on).slice(0,7)!==input.month) throw new HttpError(409,'The original transaction date determines its month.')
  if(input.status==='approved'&&(row.amount_paise===null||!input.month))
    throw new HttpError(409,'Approval requires a recorded amount and reporting month.')
  if(input.status==='approved'&&!input.notes)
    throw new HttpError(409,'Add a review note before approval. Confirm the entry does not duplicate live or historical records.')
  if(input.status==='approved'&&(row.flag||row.kind==='investment')&&!input.notes)
    throw new HttpError(409,'Resolve the flagged issue in the review note.')
  await db.batch([
    sql(db,`UPDATE historical_records SET status=?,classification=?,month=?,product_id=?,cogs_paise=?,review_note=?,reviewed_by=?,reviewed_at=?
      WHERE id=?`,input.status,input.classification,input.month,row.kind==='sale'?input.product:null,row.kind==='sale'?input.cogs:null,
      input.notes,actor,new Date().toISOString(),id),
    audit(db,actor,'history.'+input.status,id),
  ])
  return {ok:true}
}
