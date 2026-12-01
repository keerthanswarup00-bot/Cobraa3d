import { Panel,Problem,Table,timestamp,useResource } from './ui.tsx'

type Health={lastBackup:string|null;lastSheetsSync:{status:string;finished_at:string}|null}
type HealthDetails=Health & {errors:{created_at:string;route:string;message:string;actor:string}[]}

export function HealthBanner({health}:{health:Health}) {
  const stale=!health.lastBackup || Date.now()-Date.parse(health.lastBackup)>3*86_400_000
  const failed=health.lastSheetsSync?.status==='failed'
  return <>
    {stale&&<p className="notice" role="status">{health.lastBackup?'The last scheduled backup is more than 3 days old.':'No successful scheduled backup recorded.'} Check Settings.</p>}
    {failed&&<p className="notice" role="status">The last Google Sheets sync failed. Check the sync history and retry.</p>}
  </>
}

export function SystemHealth({revision}:{revision:number}) {
  const {data,error,retry}=useResource<HealthDetails>('health/details',revision)
  return <Panel title="System health">
    {error?<Problem message={error} retry={retry}/>:data?<>
      <p>Last scheduled backup {data.lastBackup?timestamp(data.lastBackup):'not recorded'}</p>
      <p>Last Sheets sync {data.lastSheetsSync?`${data.lastSheetsSync.status} · ${timestamp(data.lastSheetsSync.finished_at)}`:'not recorded'}</p>
      <h3>Recent errors</h3>
      {data.errors.length?<Table headers={['Time','Route','Message','User']}>{data.errors.map((row,index)=><tr key={index}>
        <td>{timestamp(row.created_at)}</td><td>{row.route}</td><td>{row.message}</td><td>{row.actor}</td>
      </tr>)}</Table>:<p>No errors recorded.</p>}
    </>:<p role="status">Checking system health…</p>}
  </Panel>
}
