import { useState } from 'react'
import { Link2, RefreshCw } from 'lucide-react'
import { sheetModules,type SheetModule } from './sheets-options.ts'
import { api, Empty, Field, Panel, Problem, Table, timestamp, useAction, useResource } from './ui.tsx'

type Settings={workbook:string;modules:SheetModule[];automatic:boolean;twoWay:boolean}
type Run={id:string;status:string;started_at:string;finished_at:string|null;message:string}
type Connection={settings:Settings|null;configured:boolean;lastSync:string|null;runs:Run[]}

function SyncControls({connection,refresh}:{connection:Connection;refresh:()=>void}) {
  const [form,setForm]=useState<Settings>(connection.settings??{workbook:'',modules:[...sheetModules],automatic:false,twoWay:false})
  const save=useAction(refresh)
  const sync=useAction()
  const last=connection.runs[0]
  const ready=connection.configured&&!!connection.settings
  const synced=last?.status==='success'||last?.status==='conflicts'
  const connectionLabel=!connection.configured?'Service account secret missing':!connection.settings?'Workbook ID required':
    synced?'Connected':last?.status==='failed'?'Synchronization failed':'Ready to verify'
  async function synchronize() {
    await sync.run(async()=>{
      try {
        await api('sheets/sync',{})
      } finally {refresh()}
    },'Synchronization finished. See the run history for details.')
  }
  return <div className="stack">
    <Panel title="Google Sheets connection" icon={<Link2 size={19}/>}>
      <div className="facts"><span>Connection <strong>{connectionLabel}</strong></span>
        <span>Last sync <strong>{connection.lastSync?timestamp(connection.lastSync):'No successful sync yet'}</strong></span></div>
      <form className="stack" onSubmit={event=>{event.preventDefault();void save.run(()=>api('sheets',form),'Sheets settings saved.')}}>
        <Field label="Master workbook ID" value={form.workbook} onChange={value=>setForm(current=>({...current,workbook:value}))}
          placeholder="The ID between /d/ and /edit in the workbook link" required/>
        <fieldset className="stack"><legend className="font-semibold">Enabled tabs</legend><div className="fields cols-3">
          {sheetModules.map(name=><label className="check" key={name}><input type="checkbox" checked={form.modules.includes(name)}
            onChange={event=>setForm(current=>({...current,modules:event.target.checked?[...current.modules,name]:current.modules.filter(module=>module!==name)}))}/>{name}</label>)}</div>
        </fieldset>
        <label className="check"><input type="checkbox" checked={form.automatic} onChange={event=>setForm(current=>({...current,automatic:event.target.checked}))}/>
          Synchronize automatically every 15 minutes</label>
        <label className="check"><input type="checkbox" checked={form.twoWay} onChange={event=>setForm(current=>({...current,twoWay:event.target.checked}))}/>
          Accept expense and filament-purchase submissions</label>
        {save.notice}
        <div className="actions"><button className="button primary" disabled={save.busy||!form.modules.length}>Save settings</button>
          <button type="button" className="button secondary" disabled={!ready||sync.busy} onClick={()=>void synchronize()}>
            <RefreshCw size={17}/>{sync.busy?'Synchronizing…':last?.status==='failed'?'Retry sync':'Sync now'}</button></div>
      </form>
      {sync.notice}
      <p className="muted">Use a dedicated workbook shared with the service account as Editor. Submit changes from the submission tabs and review Sync Results for conflicts.</p>
    </Panel>
    <Panel title="Synchronization history">
      {connection.runs.length?<Table headers={['Started','Finished','Status','Details']}>{connection.runs.map(run=><tr key={run.id}>
        <td>{timestamp(run.started_at)}</td><td>{run.finished_at?timestamp(run.finished_at):'—'}</td><td className="capitalize">{run.status}</td><td>{run.message||'In progress'}</td>
      </tr>)}</Table>:<Empty>No synchronization runs.</Empty>}
    </Panel>
  </div>
}
export function Integration({revision,refresh}:{revision:number;refresh:()=>void}) {
  const {data,error,retry}=useResource<Connection>('sheets',revision)
  return error?<Problem message={error} retry={retry}/>:data?<SyncControls connection={data} refresh={refresh}/>:<Empty>Checking integration settings…</Empty>
}
