import { logSystemError,markBackup } from './health.ts'
import { all, audit, HttpError, sql, type Database } from './db.ts'

export interface BackupBucket {
  put(key:string,value:string|Uint8Array):Promise<unknown>
  get(key:string):Promise<{body:ReadableStream<Uint8Array>}|null>
  head(key:string):Promise<unknown>
  list(options:{prefix:string;cursor?:string}):Promise<{objects:{key:string}[];truncated:boolean;cursor?:string}>
  delete(keys:string[]):Promise<void>
}

export const receiptKey=(id:string)=>'receipts/'+id
export const receiptBytes=(content:string)=>Uint8Array.from(atob(content),character=>character.charCodeAt(0))
export const BACKUP_CRON='10 19 * * *'

export async function migrateReceiptFiles(db:Database,bucket?:BackupBucket) {
  for (;;) {
    const rows=await all<{id:string;content:string}>(db,'SELECT id,content FROM expense_receipts WHERE storage_key IS NULL ORDER BY rowid LIMIT 8')
    if (!rows.length) return
    if (!bucket) throw new HttpError(503,'Receipt storage is unavailable. Configure the BACKUPS binding before downloading a full backup.')
    for (const row of rows) {
      const key=receiptKey(row.id)
      await bucket.put(key,receiptBytes(row.content))
      await db.batch([sql(db,'UPDATE expense_receipts SET storage_key=?,content=\'\' WHERE id=? AND storage_key IS NULL',key,row.id)])
    }
  }
}

export async function scheduledBackup(db:Database,bucket:BackupBucket|undefined,time:number,build:()=>Promise<string>) {
  try {
    if (!bucket) throw new Error('Missing BACKUPS binding')
    const prefix='daily/'
    const key=prefix+new Date(time).toISOString().slice(0,10)+'.json'
    await bucket.put(key,await build())
    // Prune only after a new object is successfully written.
    const keys:string[]=[]
    let cursor:string|undefined
    do {
      const page=await bucket.list({prefix,cursor})
      keys.push(...page.objects.map(item=>item.key).filter(key=>/^daily\/\d{4}-\d{2}-\d{2}\.json$/.test(key)))
      cursor=page.truncated?page.cursor:undefined
    } while(cursor)
    const obsolete=keys.sort().reverse().slice(30)
    for(let offset=0;offset<obsolete.length;offset+=500) await bucket.delete(obsolete.slice(offset,offset+500))
    await db.batch([audit(db,'scheduled','backup.scheduled',key),markBackup(db),sql(db,`DELETE FROM restore_jobs WHERE created_at<strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')`)])
    return true
  } catch {
    const message=!bucket?'Backup skipped because BACKUPS is missing.':'Scheduled backup could not finish.'
    console.error(JSON.stringify({event:'backup.failed',message}))
    await logSystemError(db,'scheduled/backup',message,'scheduled')
    return false
  }
}
