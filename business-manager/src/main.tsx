import { Customers,ProductionQueue,type Quote } from './workspace.tsx'
import { HistoryReview,Setup } from './readiness.tsx'
import { PwaUpdate } from './pwa-update.tsx'
import { NoteProblem,ProblemNotes } from './feedback.tsx'
import { AuditLog } from './audit-log.tsx'
import { HealthBanner,SystemHealth } from './system-health.tsx'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BarChart3, Box, Calculator, CalendarDays, ClipboardList, Layers3, LockKeyhole, Moon, MoreHorizontal, Plus, Settings2, ShoppingBag, Sun, WifiOff, Link2, Package, Receipt, Wallet } from 'lucide-react'
import { Catalogue, Costing, type Edit, type Product } from './catalogue.tsx'
import { type Settings } from './costing.ts'
import { Dashboard, Events, Inventory, Preferences } from './records.tsx'
import { Orders, POS, type StallEvent } from './trading.tsx'
import { Expenses } from './expenses.tsx'
import { Filament, type Spool } from './filament.tsx'
import { Finance } from './finance.tsx'
import { Integration } from './integration.tsx'
import { Problem, useResource } from './ui.tsx'
import './styles.css'

const pages = {
  costing:{label:'Product costing',icon:Calculator,help:'Calculate production costs and set profitable prices.'},
  catalogue:{label:'Catalogue',icon:Box,help:'Manage saved products, variants, and selling prices.'},
  pos:{label:'Stall POS',icon:ShoppingBag,help:'Record in-person sales and collect payments.'},
  orders:{label:'Pre-orders',icon:ClipboardList,help:'Track production, delivery, and customer payments.'},
  events:{label:'Stall events',icon:CalendarDays,help:'Manage stall dates, expenses, stock, and performance.'},
  inventory:{label:'Inventory',icon:Layers3,help:'Track physical stock, reservations, and movements.'},
  dashboard:{label:'Dashboard',icon:BarChart3,help:'Review sales, profitability, and outstanding balances.'},
  filament:{label:'Filament',icon:Package,help:'Track individual spools, production usage, and waste.'},
  expenses:{label:'Expenses',icon:Receipt,help:'Track spending, invoices, and recurring expenses.'},
  finance:{label:'Financial reports',icon:Wallet,help:'Review monthly profit, cash flow, and inventory value.'},
  integration:{label:'Google Sheets',icon:Link2,help:'Configure workbook synchronization and review its status.'},
  customers:{label:'Customers and quotes',icon:ClipboardList,help:'Manage customer records, balances, and quotations.'},
  production:{label:'Production queue',icon:Layers3,help:'Plan jobs and link actual production outcomes.'},
  setup:{label:'Business setup',icon:Settings2,help:'Record and resume opening setup steps.'},
  history:{label:'Historical review',icon:ClipboardList,help:'Reconcile workbook data before including it in reporting.'},
  settings:{label:'Settings',icon:Settings2,help:'Manage costing defaults, exports, and backups.'},
}
type Page = keyof typeof pages
const pageFromHash = ():Page => {
  const value = location.hash.slice(1)
  return Object.hasOwn(pages,value) ? value as Page : 'costing'
}
const sections: {title:string;pages:Page[]}[] = [
  {title:'Overview',pages:['dashboard','finance']}, {title:'Products',pages:['costing','catalogue','inventory','filament','production']},
  {title:'Sales',pages:['pos','orders','events','customers']}, {title:'Workspace',pages:['expenses','settings','integration','setup','history']},
]
const mobilePages:Page[] = ['costing','catalogue','pos','orders']
const mobileNames = {costing:'Costing',catalogue:'Catalogue',pos:'POS',orders:'Orders',events:'Events',inventory:'Stock',dashboard:'Overview',settings:'Settings',filament:'Filament',expenses:'Expenses',finance:'Finance',integration:'Sheets',setup:'Setup',history:'History',customers:'Customers',production:'Queue'}

function App() {
  const [page,setPage] = useState(pageFromHash)
  const [revision,setRevision] = useState(0)
  const [healthRefresh,setHealthRefresh]=useState(0)
  const [quote,setQuote]=useState<Quote>()
  const [edit,setEdit] = useState<Edit>()
  const [resetId,setResetId] = useState(0)
  const [more,setMore] = useState(false)
  const [online,setOnline] = useState(navigator.onLine)
  const [dark,setDark] = useState(()=>localStorage.getItem('cobraa-theme') === 'dark' ||
    (!localStorage.getItem('cobraa-theme')&&matchMedia('(prefers-color-scheme: dark)').matches))
  const health=useResource<{lastBackup:string|null;lastSheetsSync:{status:string;finished_at:string}|null}>('health',healthRefresh+revision)
  useEffect(()=>{
    const timer=window.setInterval(()=>setHealthRefresh(value=>value+1),300_000)
    return ()=>window.clearInterval(timer)
  },[])
  const session = useResource<{email:string;role:'admin'|'editor'}>('session')
  const config = useResource<Settings>('settings',revision)
  const products = useResource<Product[]>('products',revision)
  const events = useResource<StallEvent[]>('events',revision)
  const spools = useResource<Spool[]>('filament',revision)
  useEffect(()=>{
    const hash = () => {setPage(pageFromHash());setMore(false);scrollTo({top:0})}
    const connectivity = () => setOnline(navigator.onLine)
    addEventListener('hashchange',hash)
    addEventListener('online',connectivity)
    addEventListener('offline',connectivity)
    return ()=>{removeEventListener('hashchange',hash);removeEventListener('online',connectivity);removeEventListener('offline',connectivity)}
  },[])
  useEffect(()=>{document.documentElement.dataset.theme = dark?'dark':'light';localStorage.setItem('cobraa-theme',dark?'dark':'light')},[dark])
  const refresh = () => setRevision(value=>value+1)
  const navigate = (target:Page) => {location.hash=target;setMore(false)}
  const reset = () => {setEdit(undefined);setResetId(value=>value+1)}
  const changeProduct = (entry:Edit) => {setEdit(entry);setResetId(value=>value+1);navigate('costing')}
  const navItem = (key:Page,mobile=false) => {
    if (['integration','setup','history'].includes(key)&&session.data?.role!=='admin') return null
    const Icon = pages[key].icon
    return <a key={key} href={'#'+key} onClick={()=>setMore(false)} aria-current={page===key?'page':undefined} className={page===key?'active':''}>
      <Icon size={18}/><span>{mobile?mobileNames[key]:pages[key].label}</span>
    </a>
  }
  const nextCosting=edit&&!edit.duplicate?products.data?.find(product=>product.id!==edit.product.id&&!product.archived&&!product.snapshot):undefined
  const admin = session.data?.role==='admin'
  const title = page==='costing'&&edit ? edit.duplicate?'Duplicate product':'Edit product' : pages[page].label
  const itemError = !products.data && products.error && ['catalogue','pos','orders','events','inventory','filament','expenses'].includes(page) ? products.error : undefined
  const eventError = !events.data && events.error && ['pos','orders','events','expenses'].includes(page) ? events.error : undefined
  return <div className="shell">
    <a className="skip" href="#main" onClick={event=>{event.preventDefault();document.getElementById('main')?.focus()}}>Skip to content</a>
    <aside className="sidebar">
      <a className="brand" href="#costing"><span className="mark"><Layers3 size={22}/></span><span><strong>Cobraa<span className="brand-accent">3D</span></strong><small>Business Manager</small></span></a>
      <nav aria-label="Main navigation"><a href="/quick">Cobraa3D Quick</a>{sections.map(section=><div className="nav-group" key={section.title}><p>{section.title}</p>{section.pages.map(key=>navItem(key))}</div>)}</nav>
      <div className="sidebar-foot"><LockKeyhole size={16}/><div><strong>Private workspace</strong><small>{session.data?.email ?? 'Cloudflare Access'}</small></div></div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="breadcrumb"><span className="mobile-brand mark"><Layers3 size={17}/></span><span>Workspace</span><span className="divider">/</span><strong>{pages[page].label}</strong></div>
        <div className="top-actions"><span className="connection" title={online?'Connected':'Offline'}><i className={online?'':'offline'}/>{online?'Connected':'Offline'}</span>
          <button className="icon-button theme" aria-label={dark?'Use light theme':'Use dark theme'} title={dark?'Use light theme':'Use dark theme'} onClick={()=>setDark(value=>!value)}>{dark?<Sun size={18}/>:<Moon size={18}/>}</button>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <PwaUpdate/>
        <a className="button secondary compact" href="/quick">Cobraa3D Quick</a>
        <div className="page-header"><div><h1>{title}</h1><p>{pages[page].help}</p></div>
          {page==='costing' ? <button className="button secondary header-button" onClick={()=>navigate('catalogue')}><Box size={17}/> View catalogue</button> : null}
          {page==='catalogue' ? <button className="button primary header-button" onClick={()=>{reset();navigate('costing')}}><Plus size={18}/> New costing</button> : null}
        </div>
        {!online ? <div className="notice"><WifiOff size={18}/> Offline. Reconnect to load or save business records.</div> : null}
        {session.data&&health.data&&<HealthBanner health={health.data}/>}
        {session.data&&health.error&&<Problem message={'System health could not be checked. '+health.error} retry={health.retry}/>}
        {products.data&&products.error&&<Problem message={'Showing previously loaded products. '+products.error} retry={products.retry}/>}
        {events.data&&events.error&&<Problem message={'Showing previously loaded events. '+events.error} retry={events.retry}/>}
        {session.error ? <Problem message={session.error} retry={session.retry}/> : !session.data ? <p className="muted" role="status">Checking your session…</p> :
          itemError || eventError ? <Problem message={itemError||eventError||''} retry={itemError?products.retry:events.retry}/> :
          <>
            {page==='costing'||page==='settings' ? config.error ? <Problem message={config.error} retry={config.retry}/> : !config.data ? <p className="muted">Loading settings…</p> :
              page==='costing' ? <Costing key={resetId} settings={config.data} spools={spools.data??[]} saveNext={nextCosting?()=>changeProduct({product:nextCosting}):undefined} edit={edit} refresh={refresh} reset={reset} openCatalogue={()=>{reset();navigate('catalogue')}}/> :
                <><Preferences settings={config.data} admin={admin} refresh={refresh}/>{admin&&<><SystemHealth revision={revision}/><AuditLog revision={revision}/><ProblemNotes revision={revision}/></>}</> : null}
            {page==='catalogue' ? products.data ? <Catalogue products={products.data} admin={admin} edit={changeProduct} refresh={refresh}/> : <p className="muted">Loading catalogue…</p> : null}
            {page==='pos' ? <POS actor={session.data.email} online={online} products={products.data??[]} events={events.data??[]} refresh={refresh} revision={revision}/> : null}
            {page==='orders' ? <Orders key={quote?.id??'standalone'} quote={quote} clearQuote={()=>setQuote(undefined)} edit={changeProduct} products={products.data??[]} events={events.data??[]} refresh={refresh} revision={revision}/> : null}
            {page==='events' ? <Events products={products.data??[]} events={events.data??[]} refresh={refresh} revision={revision}/> : null}
            {page==='inventory' ? <Inventory products={products.data??[]} refresh={refresh} revision={revision}/> : null}
            {page==='filament' ? <Filament spools={spools} products={products.data??[]} revision={revision} refresh={refresh} admin={admin}/> : null}
            {page==='expenses' ? <Expenses spools={spools.data??[]} products={products.data??[]} events={events.data??[]} revision={revision} refresh={refresh} admin={admin}/> : null}
            {page==='finance' ? <Finance revision={revision} admin={admin}/> : null}
            {page==='integration' ? admin?<Integration revision={revision} refresh={refresh}/>:<Problem message="An administrator role is required."/> : null}
            {page==='customers' ? <Customers prepare={entry=>{setQuote(entry);navigate('orders')}} admin={admin} products={products.data??[]} revision={revision} refresh={refresh}/> : null}
            {page==='production' ? <ProductionQueue products={products.data??[]} admin={admin} revision={revision} refresh={refresh}/> : null}
            {page==='setup'||page==='history' ? admin ?
              page==='setup'?<Setup revision={revision} refresh={refresh}/>:<HistoryReview products={products.data??[]} revision={revision} refresh={refresh}/>
              : <Problem message="An administrator role is required."/> : null}
            {page==='dashboard' ? <Dashboard revision={revision}/> : null}
          </>}
      </main>
    </div>
    {session.data&&<NoteProblem page={page} refresh={refresh}/>}
    <nav className="mobile-nav" aria-label="Mobile navigation">
      {more ? <div className="mobile-more">{(['dashboard','finance','inventory','filament','events','expenses','integration','settings','setup','history','customers','production'] as const).map(key=>navItem(key,true))}</div> : null}
      {mobilePages.map(key=>navItem(key,true))}
      <button onClick={()=>setMore(value=>!value)} aria-expanded={more} className={mobilePages.includes(page)?'':'active'}><MoreHorizontal size={20}/>More</button>
    </nav>
  </div>
}

createRoot(document.getElementById('root')!).render(<App/>)
