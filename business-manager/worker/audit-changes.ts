import { z } from 'zod'
import { all,HttpError,sql,type Database,type Statement } from './db.ts'

export const auditEntities=['price','inventory','payment','costing','settings'] as const

export const startAuditContext=(db:Database,actor:string,suppressed=false)=>
  sql(db,'INSERT INTO audit_context(id,actor,suppressed) VALUES (1,?,?)',actor,Number(suppressed))
export const endAuditContext=(db:Database)=>sql(db,'DELETE FROM audit_context WHERE id=1')

export async function auditedBatch(db:Database,actor:string,statements:Statement[]) {
  const [, ...results]=await db.batch([startAuditContext(db,actor),...statements,endAuditContext(db)])
  return results.slice(0,-1)
}

export async function listAuditChanges(db:Database,params:URLSearchParams) {
  const input=z.object({entity:z.enum(auditEntities).optional(),from:z.iso.date().optional(),to:z.iso.date().optional()}).parse({
    entity:params.get('entity')||undefined,from:params.get('from')||undefined,to:params.get('to')||undefined,
  })
  if(input.from&&input.to&&input.from>input.to) throw new HttpError(400,'The end date must be on or after the start date.')
  const filters:string[]=[]
  const values:string[]=[]
  if(input.entity) { filters.push('entity=?');values.push(input.entity) }
  if(input.from) {
    filters.push('created_at>=?')
    values.push(new Date(input.from+'T00:00:00+05:30').toISOString())
  }
  if(input.to) {
    filters.push('created_at<?')
    values.push(new Date(Date.parse(input.to+'T00:00:00+05:30')+86_400_000).toISOString())
  }
  return all<{id:string;actor:string;created_at:string;entity:string;record_id:string;old_value:string|null;new_value:string|null}>(db,`SELECT * FROM audit_changes ${filters.length?'WHERE '+filters.join(' AND '):''}
    ORDER BY created_at DESC,rowid DESC LIMIT 100`,...values)
}
