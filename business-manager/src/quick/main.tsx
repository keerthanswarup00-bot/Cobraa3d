import { useEffect,useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowUpRight,Box,Calculator,ClipboardList,House,Moon,Plus,Sun,WifiOff } from 'lucide-react'
import type { Settings } from '../costing.ts'
import { PwaUpdate } from '../pwa-update.tsx'
import { Problem,useResource } from '../ui.tsx'
import { QuickCatalogue } from './catalogue.tsx'
import { QuickOrderForm,QuickOrders } from './orders.tsx'
import { QuickPricing } from './pricing.tsx'
import type { QuickProduct,OrderDraft } from './model.ts'
import '../styles.css'
import './quick.css'

const screens={
  home:{title:'Home',icon:House},
  pricing:{title:'Quick Pricing',icon:Calculator},
  catalogue:{title:'Catalogue',icon:Box},
  orders:{title:'Orders',icon:ClipboardList},
}
type Screen=keyof typeof screens
type InstallPrompt=Event & {prompt:()=>Promise<void>;userChoice:Promise<{outcome:string}>}

function screenFromHash():Screen {
  const key=location.hash.slice(1)
  return Object.hasOwn(screens,key)?key as Screen:'home'
}

function QuickApp() {
  const [screen,setScreen]=useState(screenFromHash)
  const [install,setInstall]=useState<InstallPrompt>()
  const [online,setOnline]=useState(navigator.onLine)
  const [dark,setDark]=useState(()=>localStorage.getItem('cobraa-theme')==='dark'||
    (!localStorage.getItem('cobraa-theme')&&matchMedia('(prefers-color-scheme: dark)').matches))
  const [order,setOrder]=useState<{key:string;draft?:OrderDraft;saved?:boolean}>()
  const [revision,setRevision]=useState(0)
  const [sessionRevision,setSessionRevision]=useState(0)
  const session=useResource<{role:string}>('session',sessionRevision)
  const refresh=()=>setRevision(value=>value+1)
  useEffect(()=>{
    const route=()=>{setScreen(screenFromHash());setOrder(undefined);scrollTo(0,0)}
    const connectivity=()=>{setOnline(navigator.onLine);if(navigator.onLine){setRevision(value=>value+1);setSessionRevision(value=>value+1)}}
    const available=(event:Event)=>{event.preventDefault();setInstall(event as InstallPrompt)}
    addEventListener('hashchange',route)
    addEventListener('online',connectivity)
    addEventListener('offline',connectivity)
    addEventListener('beforeinstallprompt',available)
    return ()=>{
      removeEventListener('hashchange',route)
      removeEventListener('online',connectivity)
      removeEventListener('offline',connectivity)
      removeEventListener('beforeinstallprompt',available)
    }
  },[])
  useEffect(()=>{
    document.documentElement.dataset.theme=dark?'dark':'light'
    localStorage.setItem('cobraa-theme',dark?'dark':'light')
  },[dark])
  const newOrder=(draft?:OrderDraft)=>{setOrder({key:crypto.randomUUID(),draft});scrollTo(0,0)}
  return <div className="quick">
    <a className="skip" href="#quick-main" onClick={event=>{event.preventDefault();document.getElementById('quick-main')?.focus()}}>Skip to content</a>
    <header className="quick-header">
      <a className="quick-brand" href="#home" onClick={()=>setOrder(undefined)}>Cobraa3D <span>Quick</span></a>
      <button className="icon-button" aria-label={dark?'Use light mode':'Use dark mode'} onClick={()=>setDark(value=>!value)}>{dark?<Sun size={20}/>:<Moon size={20}/>}</button>
    </header>
    <main id="quick-main" tabIndex={-1} className="quick-main stack">
      <PwaUpdate/>
      {!online&&<p className="notice" role="status"><WifiOff size={18}/> Offline. Reconnect to open current records or save changes.</p>}
      <div className="quick-title"><h1>{order?.saved?'Order confirmation':order?'New Order':screens[screen].title}</h1>
        {session.data&&online&&(!order||order.saved)&&<button className="button primary" onClick={()=>newOrder()}><Plus size={18}/>{order?.saved?'Create another order':'New Order'}</button>}
        {order&&!order.saved&&<button className="button secondary" onClick={()=>setOrder(undefined)}>Back</button>}
      </div>
      {session.data?<QuickWorkspace screen={screen} order={order} online={online} revision={revision} refresh={refresh} newOrder={newOrder}
        saved={()=>{setOrder(current=>current?{...current,saved:true}:current);refresh();scrollTo(0,0)}}/>
        :online?(session.error?<Problem message={session.error} retry={session.retry}/>:<p role="status">Checking your session…</p>):null}
      {screen==='home'&&!order&&<div className="quick-footer">
        <a href="/#dashboard">Full Business Manager <ArrowUpRight size={16}/></a>
        {install&&<button className="button secondary" onClick={async()=>{await install.prompt();await install.userChoice;setInstall(undefined)}}>Install Quick</button>}
        {!install&&<details><summary>Install on your phone</summary><p>Open Quick in your phone browser and choose Add to Home Screen or Install from its menu.</p></details>}
      </div>}
    </main>
    <nav className="quick-nav" aria-label="Quick navigation">
      {(Object.keys(screens) as Screen[]).map(key=>{
        const Icon=screens[key].icon
        return <a key={key} href={'#'+key} onClick={()=>setOrder(undefined)} aria-current={!order&&screen===key?'page':undefined}>
          <Icon size={20}/><span>{screens[key].title}</span>
        </a>
      })}
    </nav>
  </div>
}

function QuickWorkspace({screen,order,online,revision,refresh,newOrder,saved}:{
  screen:Screen;order?:{key:string;draft?:OrderDraft};online:boolean;revision:number;refresh:()=>void;
  newOrder:(draft?:OrderDraft)=>void;saved:()=>void
}) {
  return order?<ProductWorkspace screen="order" order={order} online={online} revision={revision} newOrder={newOrder} saved={saved}/>:
    screen==='pricing'?<PricingWorkspace online={online} refresh={refresh} newOrder={newOrder}/>:
    screen==='catalogue'?<ProductWorkspace screen="catalogue" online={online} revision={revision} newOrder={newOrder} saved={saved}/>:
    screen==='orders'?<QuickOrders revision={revision} refresh={refresh} online={online}/>:
    <div className="quick-home">{(['pricing','catalogue','orders'] as const).map(key=>{
      const Icon=screens[key].icon
      return <a key={key} href={'#'+key} className="quick-card quick-home-link"><Icon size={24}/><strong>{screens[key].title}</strong><ArrowUpRight size={18}/></a>
    })}</div>
}

function ProductWorkspace({screen,order,online,revision,newOrder,saved}:{
  screen:'catalogue'|'order';order?:{key:string;draft?:OrderDraft};online:boolean;revision:number;
  newOrder:(draft?:OrderDraft)=>void;saved:()=>void
}) {
  const products=useResource<QuickProduct[]>('products?view=quick',revision)
  if(screen==='order'&&order) return <>
    {products.error&&<Problem message={'Could not load catalogue products. '+products.error} retry={products.retry}/>}
    <QuickOrderForm key={order.key} draft={order.draft} products={products.data??[]} online={online} saved={saved}/>
  </>
  if(products.error&&!products.data)return <Problem message={products.error} retry={products.retry}/>
  return products.data?<>{products.error&&<Problem message={'Showing previously loaded catalogue. '+products.error} retry={products.retry}/>}
    <QuickCatalogue products={products.data} newOrder={newOrder}/></>:<p role="status">Loading catalogue…</p>
}

function PricingWorkspace({online,refresh,newOrder}:{online:boolean;refresh:()=>void;newOrder:(draft?:OrderDraft)=>void}) {
  const settings=useResource<Settings>('settings')
  return settings.error?<Problem message={settings.error} retry={settings.retry}/>:settings.data?
    <QuickPricing settings={settings.data} newOrder={newOrder} refresh={refresh} online={online}/>:<p role="status">Loading costing settings…</p>
}

createRoot(document.getElementById('root')!).render(<QuickApp/>)
