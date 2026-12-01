import { useEffect,useState } from 'react'
import { API_MISMATCH_EVENT } from './api-version.ts'

export function PwaUpdate() {
  const [waiting,setWaiting]=useState<ServiceWorker>()
  const [mismatch,setMismatch]=useState(false)
  const [status,setStatus]=useState('')
  useEffect(()=>{
    const incompatible=()=>setMismatch(true)
    window.addEventListener(API_MISMATCH_EVENT,incompatible)
    if(!import.meta.env.PROD || !('serviceWorker' in navigator)) return ()=>window.removeEventListener(API_MISMATCH_EVENT,incompatible)

    let active=true
    let registration:ServiceWorkerRegistration|undefined
    let checkInstall: (()=>void)|undefined
    const check=()=>{
      if(registration&&navigator.onLine) void registration.update().then(
        ()=>{if(active)setStatus('')},
        ()=>{if(active)setStatus('Could not check for app updates. Reload to retry.')},
      )
    }
    void navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).then(result=>{
      if(!active) return
      registration=result
      if(result.waiting) setWaiting(result.waiting)
      checkInstall=()=>{
        const installing=result.installing
        installing?.addEventListener('statechange',()=>{
          if(active&&installing.state==='installed'&&navigator.serviceWorker.controller) setWaiting(result.waiting??installing)
        })
      }
      checkInstall()
      result.addEventListener('updatefound',checkInstall)
    },()=>{if(active)setStatus('The app could not enable automatic updates. Reload to retry.')})
    const timer=window.setInterval(check,300_000)
    window.addEventListener('online',check)
    return ()=>{
      active=false
      window.clearInterval(timer)
      window.removeEventListener('online',check)
      window.removeEventListener(API_MISMATCH_EVENT,incompatible)
      if(checkInstall) registration?.removeEventListener('updatefound',checkInstall)
    }
  },[])

  function reload() {
    if(!waiting) {window.location.reload();return}
    const update=navigator.serviceWorker
    const refresh=()=>window.location.reload()
    update.addEventListener('controllerchange',refresh,{once:true})
    waiting.postMessage('ACTIVATE_UPDATE')
    setStatus('Updating the app…')
    // A tab that lost its waiting worker can still fetch the current shell.
    window.setTimeout(()=>{
      update.removeEventListener('controllerchange',refresh)
      refresh()
    },5000)
  }
  if(!waiting&&!mismatch&&!status) return null
  return <div className="notice" role="status">
    {waiting||mismatch?'New version available. Reload to continue.':status}
    <button className="button secondary compact" type="button" onClick={reload}>Reload</button>
  </div>
}
