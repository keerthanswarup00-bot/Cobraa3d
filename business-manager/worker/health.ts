import { all,sql,type Database } from './db.ts'

export async function logSystemError(db:Database,route:string,message:string,actor:string) {
  try {
    await db.batch([
      sql(db,'INSERT INTO system_errors(route,message,actor) VALUES (?,?,?)',route.slice(0,250),message.slice(0,400),actor),
      sql(db,'DELETE FROM system_errors WHERE id <= (SELECT id FROM system_errors ORDER BY id DESC LIMIT 1 OFFSET 250)'),
    ])
  } catch {
    console.error(JSON.stringify({event:'system.error_log_failed',route}))
  }
}

export function markBackup(db:Database) {
  return sql(db,`INSERT INTO system_status(key,recorded_at) VALUES ('backup',strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    ON CONFLICT(key) DO UPDATE SET recorded_at=excluded.recorded_at`)
}

export async function healthSummary(db:Database,details=false) {
  const [backup,sheets]=await db.batch([
    sql(db,"SELECT recorded_at FROM system_status WHERE key='backup'"),
    sql(db,`SELECT status,finished_at FROM sheets_runs WHERE finished_at IS NOT NULL
      AND workbook=(SELECT workbook FROM sheets_settings WHERE id=1) ORDER BY started_at DESC,rowid DESC LIMIT 1`),
  ])
  return {
    lastBackup:backup.results[0]?.recorded_at??null,
    lastSheetsSync:sheets.results[0]??null,
    ...(details?{errors:await all(db,'SELECT created_at,route,message,actor FROM system_errors ORDER BY id DESC LIMIT 50')}:{}),
  }
}
