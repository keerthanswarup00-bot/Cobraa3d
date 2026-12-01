import { useState } from 'react'
import { MessageSquareWarning } from 'lucide-react'
import { PageControls,usePage } from './pagination.tsx'
import { api,Area,Panel,Problem,Table,timestamp,useAction } from './ui.tsx'

export function NoteProblem({page,refresh}:{page:string;refresh:()=>void}) {
  const [open,setOpen]=useState(false)
  const [note,setNote]=useState('')
  const [origin,setOrigin]=useState(page)
  const [id,setId]=useState(()=>crypto.randomUUID())
  const action=useAction(refresh)
  return <div className="problem-float">
    {open&&<Panel title="Note a problem">
      <form className="stack" onSubmit={async event=>{
        event.preventDefault()
        if(await action.run(()=>api('feedback',{id,page:origin,note}),'Problem noted.')) {
          setNote('')
          setId(crypto.randomUUID())
        }
      }}>
        <p className="muted">Page: {origin}</p>
        <Area label="What happened?" value={note} onChange={value=>{setNote(value);setId(crypto.randomUUID())}}/>
        {action.notice}
        <div className="actions">
          <button type="submit" className="button primary compact" disabled={!note.trim()||note.trim().length>2000||action.busy}>Save note</button>
          <button type="button" className="button secondary compact" disabled={action.busy} onClick={()=>setOpen(false)}>Close</button>
        </div>
        {note.length>2000&&<p role="alert">Keep the note to 2,000 characters.</p>}
      </form>
    </Panel>}
    {!open&&<button type="button" className="button secondary" onClick={()=>{
      if(!note.trim()) setOrigin(page)
      setOpen(true)
    }}><MessageSquareWarning size={16}/> Note a problem</button>}
  </div>
}

type Note={id:string;page:string;note:string;actor:string;created_at:string}
export function ProblemNotes({revision}:{revision:number}) {
  const notes=usePage<Note>('feedback',revision)
  return <Panel title="Problem notes" action={<a className="button secondary compact" href="/api/export/feedback/csv">Download CSV</a>}>
    {notes.error?<Problem message={notes.error} retry={notes.retry}/>:notes.data?.rows.length?<Table headers={['Time','Page','Note','User']}>
      {notes.data.rows.map(row=><tr key={row.id}><td>{timestamp(row.created_at)}</td><td>{row.page}</td>
        <td className="problem-note-text">{row.note}</td><td>{row.actor}</td></tr>)}
    </Table>:<p>{notes.data?'No problem notes yet.':'Loading problem notes…'}</p>}
    <PageControls {...notes}/>
  </Panel>
}
