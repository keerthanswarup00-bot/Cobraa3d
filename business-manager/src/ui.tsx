import { API_VERSION,API_VERSION_HEADER,API_MISMATCH_EVENT,RELOAD_REQUIRED } from './api-version.ts'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Box, CircleAlert } from 'lucide-react'

export async function api<T>(path: string, data?: unknown): Promise<T> {
  let response:Response
  try {
    response=await fetch('/api/'+path,{
      headers:{[API_VERSION_HEADER]:API_VERSION,...(data===undefined?{}:{'Content-Type':'application/json'})},
      ...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)}),
      cache:'no-store',
    })
  } catch {
    throw new Error(data===undefined?'Could not connect. Check your connection and try again.':
      'Could not confirm the save. Reconnect and check the record before retrying.')
  }
  if (response.headers.get(API_VERSION_HEADER)!==API_VERSION) {
    window.dispatchEvent(new Event(API_MISMATCH_EVENT))
    throw new Error(RELOAD_REQUIRED)
  }
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new Error(error?.error || 'Request failed. Check your session and connection.')
  }
  try { return await response.json() }
  catch { throw new Error('The app returned an unexpected response. Check your session and try again.') }
}

export function useResource<T>(path: string, revision = 0) {
  const [state,set] = useState<{path?:string;data?:T;error?:string}>({})
  const [reload,setReload]=useState(0)
  useEffect(() => {
    let active = true
    api<T>(path).then(data => { if (active) set({path,data}) }, error => { if (active) set(previous=>({path,data:previous.path===path?previous.data:undefined,error:error.message})) })
    return () => { active = false }
  }, [path,revision,reload])
  return {...(state.path===path?state:{}),retry:()=>setReload(count=>count+1)}
}

export function useAction(refresh?: () => void) {
  const pending = useRef(false)
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState<{text:string; error?:boolean}>()
  async function run(action: () => Promise<unknown>, success: string) {
    if(pending.current) return false
    pending.current=true
    setBusy(true)
    setMessage(undefined)
    try {
      await action()
      setMessage({text:success})
      refresh?.()
      return true
    } catch (error) {
      setMessage({text:error instanceof Error ? error.message : 'Request failed.',error:true})
      return false
    } finally { pending.current=false;setBusy(false) }
  }
  return {busy,run,notice: message ? <p role={message.error ? 'alert' : 'status'} className={'notice ' + (message.error ? 'error' : '')}>{message.text}</p> : null}
}

export function Field({label, value, onChange, type = 'text', placeholder, prefix, suffix, required, min, max, step,inputMode,autoComplete}: {
  label:string; value:string|number; onChange:(value:string)=>void; type?:string; placeholder?:string; prefix?:string; suffix?:string;
  inputMode?:'decimal'|'numeric'|'tel'; autoComplete?:string; required?:boolean; min?:number; max?:number; step?:number|string;
}) {
  return <label className="field"><span>{label}</span><span className="input-wrap">
    {prefix ? <span className="affix" aria-hidden="true">{prefix}</span> : null}
    <input aria-label={label} inputMode={inputMode} autoComplete={autoComplete} type={type} value={value} onChange={event=>onChange(event.target.value)} placeholder={placeholder} required={required}
      min={min ?? (type === 'number' ? 0 : undefined)} max={max} step={step ?? (type === 'number' ? 'any' : undefined)}/>
    {suffix ? <span className="affix" aria-hidden="true">{suffix}</span> : null}
  </span></label>
}
export function Select({label,value,onChange,children}: {label:string;value:string;onChange:(value:string)=>void;children:ReactNode}) {
  return <label className="field"><span>{label}</span><select aria-label={label} value={value} onChange={e=>onChange(e.target.value)}>{children}</select></label>
}
export function Area({label,value,onChange}: {label:string;value:string;onChange:(value:string)=>void}) {
  return <label className="field"><span>{label}</span><textarea aria-label={label} value={value} onChange={e=>onChange(e.target.value)}/></label>
}
export function Panel({title, description, icon, children, action, className = ''}: {
  title:string; description?:string; icon?:ReactNode; children:ReactNode; action?:ReactNode; className?:string;
}) {
  return <section className={'panel '+className}><div className="panel-head">
    {icon ? <div className="section-icon">{icon}</div> : null}
    <div className="panel-title"><h2>{title}</h2>{description ? <p>{description}</p> : null}</div>{action}
  </div>{children}</section>
}
export function Empty({children}: {children:ReactNode}) {
  return <div className="empty"><Box size={24}/><p>{children}</p></div>
}
export function Problem({message,retry}: {message:string;retry?:()=>void}) {
  return <p className="notice error" role="alert"><CircleAlert size={17}/>{message}{retry&&<button type="button" className="button secondary compact" onClick={retry}>Retry</button>}</p>
}
export function Table({headers,children}: {headers:string[]; children:ReactNode}) {
  return <div className="table-scroll"><table><thead><tr>{headers.map(header=><th key={header} scope="col">{header}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
}
export const paise = (value:string|number) => Math.round(Number(value) * 100)
export const optionalPrice = (value:string) => value.trim() ? paise(value) : null
export const indiaDate = (date = new Date()) => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(date)
export const timestamp = (value:string) => new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}).format(new Date(value))
