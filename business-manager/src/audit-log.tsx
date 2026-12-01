import { useState } from 'react'
import { Field,Panel,Problem,Select,Table,timestamp,useResource } from './ui.tsx'

type Change={id:string;actor:string;created_at:string;entity:string;record_id:string;old_value:string|null;new_value:string|null}
const entities=['price','inventory','payment','costing','settings']
const display=(value:string|null)=>value?JSON.stringify(JSON.parse(value),null,2):'—'

export function AuditLog({revision}:{revision:number}) {
  const [entity,setEntity]=useState('')
  const [from,setFrom]=useState('')
  const [to,setTo]=useState('')
  const {data,error,retry}=useResource<Change[]>('audit-log?'+new URLSearchParams({entity,from,to}),revision)
  return <Panel title="Audit log">
    <div className="fields cols-3">
      <Select label="Entity" value={entity} onChange={setEntity}><option value="">All entities</option>
        {entities.map(value=><option key={value}>{value}</option>)}
      </Select>
      <Field label="From" type="date" value={from} onChange={setFrom}/>
      <Field label="Through" type="date" value={to} onChange={setTo}/>
    </div>
    {error?<Problem message={error} retry={retry}/>:data?.length?<>
      <p className="muted">Showing up to 100 recent changes.</p>
      <Table headers={['Time','User','Entity','Change']}>{data.map(row=><tr key={row.id}>
        <td>{timestamp(row.created_at)}</td><td>{row.actor}</td><td>{row.entity}</td>
        <td><details><summary>{row.record_id}</summary><strong>Before</strong><pre>{display(row.old_value)}</pre>
          <strong>After</strong><pre>{display(row.new_value)}</pre></details></td>
      </tr>)}</Table>
    </>:<p>{data?'No matching changes.':'Loading audit log…'}</p>}
  </Panel>
}
