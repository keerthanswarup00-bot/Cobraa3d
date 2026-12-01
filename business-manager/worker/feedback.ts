import { z } from 'zod'
import { HttpError,sql,type Database } from './db.ts'

export async function saveProblemNote(db:Database,body:unknown,actor:string) {
  const value=z.object({id:z.uuid(),page:z.enum(['costing','catalogue','inventory','filament','pos','orders','events','dashboard','finance','expenses','settings','integration']),
    note:z.string().trim().min(1).max(2000)}).parse(body)
  const [,result]=await db.batch([
    sql(db,'INSERT INTO problem_notes(id,page,note,actor) VALUES (?,?,?,?) ON CONFLICT(id) DO NOTHING',value.id,value.page,value.note,actor),
    sql(db,'SELECT id FROM problem_notes WHERE id=? AND page=? AND note=? AND actor=?',value.id,value.page,value.note,actor),
  ])
  if(!result.results.length) throw new HttpError(409,'This note has already been saved with different content.')
  return {id:value.id}
}
