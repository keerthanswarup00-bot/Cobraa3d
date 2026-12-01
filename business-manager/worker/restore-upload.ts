import { z } from 'zod'
import { all,HttpError,sql,type Database } from './db.ts'
import { restore } from './exports.ts'
import type { BackupBucket } from './backup-storage.ts'

export async function beginRestore(db:Database,actor:string) {
  const id=crypto.randomUUID()
  await db.batch([
    sql(db,`DELETE FROM restore_jobs WHERE created_at<strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')`),
    sql(db,'INSERT INTO restore_jobs(id,actor) VALUES (?,?)',id,actor),
  ])
  return {id}
}

export async function restoreChunk(db:Database,id:string,actor:string,body:unknown) {
  const {sequence,content}=z.object({sequence:z.number().int().nonnegative(),content:z.string().min(1).max(48_000)}).parse(body)
  const job=await sql(db,'SELECT id FROM restore_jobs WHERE id=? AND actor=?',id,actor).first()
  if(!job) throw new HttpError(404,'This restore upload has expired. Select the backup and try again.')
  await db.batch([sql(db,`INSERT INTO restore_chunks(job_id,sequence,content) VALUES (?,?,?)
    ON CONFLICT(job_id,sequence) DO UPDATE SET content=CASE WHEN content=excluded.content THEN content ELSE NULL END`,id,sequence,content)])
  return {sequence}
}

export async function finishRestore(db:Database,id:string,actor:string,body:unknown,bucket?:BackupBucket) {
  const {chunks}=z.object({chunks:z.number().int().positive()}).parse(body)
  const job=await sql(db,'SELECT id FROM restore_jobs WHERE id=? AND actor=?',id,actor).first()
  if(!job) throw new HttpError(404,'This restore upload has expired. Select the backup and try again.')
  const parts:string[]=[]
  for(let offset=0;offset<chunks;offset+=64) {
    const rows=await all<{sequence:number;content:string}>(db,`SELECT sequence,content FROM restore_chunks
      WHERE job_id=? AND sequence>=? AND sequence<? ORDER BY sequence`,id,offset,offset+64)
    for(const row of rows) {
      if(row.sequence!==parts.length) throw new HttpError(409,'The backup upload is incomplete. Retry the restore.')
      parts.push(row.content)
    }
  }
  if(parts.length!==chunks) throw new HttpError(409,'The backup upload is incomplete. Retry the restore.')
  let backup:unknown
  try { backup=JSON.parse(parts.join('')) }
  catch { throw new HttpError(400,'This file is not a valid JSON backup.') }
  return restore(db,backup,actor,bucket,id)
}
