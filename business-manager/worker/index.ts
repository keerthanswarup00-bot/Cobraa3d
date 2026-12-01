import { cancelPaidOrder } from './operations.ts'
import { transactionReceipt } from './receipts.ts'
import { refundDetails,refundSale } from './refunds.ts'
import { API_VERSION,API_VERSION_HEADER,RELOAD_REQUIRED } from '../src/api-version.ts'
import { saveProblemNote } from './feedback.ts'
import { getPage,type PagedList } from './pagination.ts'
import { previewBulk,applyBulk } from './bulk-entry.ts'
import { listAuditChanges } from './audit-changes.ts'
import { healthSummary,logSystemError } from './health.ts'
import { BACKUP_CRON,scheduledBackup,type BackupBucket } from './backup-storage.ts'
import { beginRestore,finishRestore,restoreChunk } from './restore-upload.ts'
import { z } from 'zod'
import { authenticate, passwordChallenge, type AccessEnv, type Actor } from './auth.ts'
import { getSettings, idSchema, listProducts, listQuickProducts, saveProduct, saveSettings } from './catalogue.ts'
import { all, audit, HttpError, sql, type Database } from './db.ts'
import { backup,backupJSON,exportFile } from './exports.ts'
import { closeEvent, completeSale, createEvent, createOrder, editOrder, fulfilOrder,
  inventoryChange, listOperations, lists, orderPayment, orderSummary, report, undoableSale, undoSale, updateOrder } from './operations.ts'

import { attachReceipt, downloadReceipt, postRecurring, saveExpense, saveRule } from './ledger.ts'
import { adjustSpool, filamentHistory, productionLog, recordProduction, saveSpool } from './filament.ts'
import { financialReport } from './finance.ts'
import { getSheetsSettings, saveSheetsSettings, sheetsStatus, syncSheets } from './sheets.ts'

import { listHistory,reviewHistory,stageHistory } from './history.ts'
import { saveOnboarding,savePreset,setProductLifecycle } from './readiness.ts'

import { collectOpeningBalance,openingReceivables,setOpeningBalance,createJob,customers,printerList,productionQueue,quotations,saveCustomer,savePrinter,saveQuotation,statusQuotation,updateJob } from './workspace.ts'

export interface Env extends AccessEnv {
  DB: Database
  BACKUPS?: BackupBucket
  GOOGLE_SERVICE_ACCOUNT?: string
  ASSETS: {fetch(request: Request): Promise<Response>}
}

async function body(request: Request) {
  const path=new URL(request.url).pathname
  const limit = path.endsWith('/chunk') ? 350_000 : path.endsWith('/receipts') ? 1_005_000 : 100_000
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') throw new HttpError(415,'Send a JSON request.')
  const reader = request.body?.getReader()
  let length = 0
  let content = ''
  const decoder = new TextDecoder()
  while (reader) {
    const result = await reader.read()
    if (result.done) break
    length += result.value.length
    if (length > limit) {
      await reader.cancel()
      throw new HttpError(413, 'The request is too large.')
    }
    content += decoder.decode(result.value,{stream:true})
  }
  try { return JSON.parse(content + decoder.decode()) }
  catch { throw new HttpError(400,'Invalid JSON request.') }
}

async function api(request: Request, env: Env, actor: Actor, url: URL): Promise<Response> {
  const db=env.DB
  const [, , resource, identifier, action, extra] = url.pathname.split('/')
  const admin = () => {
    if (actor.role !== 'admin') throw new HttpError(403, 'An administrator role is required.')
  }
  const json = Response.json
  const id = () => idSchema.parse(identifier)
  const email = actor.email
  if (extra) throw new HttpError(404,'Page not found.')
  if (request.method === 'GET') {
    if (resource==='health' && (!identifier||identifier==='details')) {
      if(identifier) admin()
      return json(await healthSummary(db,Boolean(identifier)))
    }
    if (!identifier && resource==='feedback') {admin();return json(await getPage(db,'feedback',url.searchParams))}
    if (!identifier && resource==='audit-log') {admin();return json(await listAuditChanges(db,url.searchParams))}
    if ((resource==='sales'||resource==='orders')&&action==='receipt') return transactionReceipt(db,id(),resource)
    if (resource==='sales'&&action==='refunds') return json(await refundDetails(db,id()))
    if (!identifier&&resource==='opening-receivables') return json(await openingReceivables(db))
    if (!identifier && resource==='customers') return json(await customers(db))
    if (!identifier && resource==='quotations') return json(await quotations(db))
    if (!identifier && resource==='printers') return json(await printerList(db))
    if (!identifier && resource==='production-queue') return json(await productionQueue(db))
    if (!identifier && resource==='history') {admin();return json(await listHistory(db))}
    if (resource==='history' && identifier==='raw' && action) {
      admin()
      const record=await sql(db,'SELECT raw FROM historical_records WHERE id=?',decodeURIComponent(action)).first()
      if(!record) throw new HttpError(404,'Source row not found.')
      return json(JSON.parse(String(record.raw)))
    }
    if (!identifier && resource==='onboarding') {admin();return json(await all(db,'SELECT * FROM onboarding_steps'))}
    if (!identifier && resource==='presets') return json(await all(db,'SELECT * FROM accessory_presets ORDER BY name'))
    if (!identifier && resource === 'session') return json(actor)
    if (!identifier && resource === 'settings') return json(await getSettings(db))
    if (!identifier && resource === 'products')
      return json(await (url.searchParams.get('view')==='quick'?listQuickProducts(db):listProducts(db)))
    if (resource === 'products' && action === 'history') {
      return json(await all(db,'SELECT version,snapshot,unit_paise,created_at FROM product_costing_versions WHERE product_id=? ORDER BY version DESC',id()))
    }
    if (resource==='orders'&&action==='payments') return json(await all(db,
      'SELECT id,method,amount_paise,created_at FROM payments WHERE order_id=? ORDER BY created_at,id',id()))
    if (!identifier && ['sales','orders','movements','expenses'].includes(resource)) return json(await getPage(db,resource as PagedList,url.searchParams))
    if (resource==='expenses' && action==='receipts') return json(await all(db,
      'SELECT id,name,mime,created_at FROM expense_receipts WHERE expense_id=? ORDER BY created_at DESC',id()))
    if (resource==='receipts' && identifier && !action) return downloadReceipt(db,id(),env.BACKUPS)
    if (resource==='expense-rules' && !identifier) return json(await all(db,'SELECT * FROM expense_rules ORDER BY created_at DESC'))
    if (resource==='filament' && !identifier) return json(await all(db,'SELECT * FROM spool_stock ORDER BY purchased_on DESC,id'))
    if (resource==='filament' && identifier==='history') return json(await all(db,filamentHistory+' ORDER BY m.created_at DESC,m.rowid DESC LIMIT 250'))
    if (resource==='production' && !identifier) return json(await all(db,productionLog+' ORDER BY b.created_at DESC,b.id DESC LIMIT 250'))
    if (resource==='finance' && !identifier) return json(await financialReport(db,url.searchParams.get('month')??''))
    if (resource==='sheets' && !identifier) {
      admin()
      return json(await sheetsStatus(db,!!env.GOOGLE_SERVICE_ACCOUNT))
    }
    if (resource==='sales' && identifier==='undoable') return json(await undoableSale(db,email))
    if (!identifier && Object.hasOwn(lists,resource)) return json(await listOperations(db, resource as keyof typeof lists))
    if (!identifier && resource === 'sheet-dashboard') {
      const record=await sql(db,"SELECT imported_at,summary FROM sheet_dashboard_imports WHERE id='finance-tracker'").first<{imported_at:string;summary:string}>()
      return json(record ? {importedAt:record.imported_at,...JSON.parse(record.summary)} : null)
    }
    if (!identifier && resource === 'report') return json(await report(db,url.searchParams.get('from') ?? '',url.searchParams.get('to') ?? ''))
    if (resource === 'export' && identifier && action) {
      admin()
      return exportFile(db,identifier,action,email)
    }
    if (!identifier && resource === 'backup') {
      admin()
      return backup(db,email,env.BACKUPS)
    }
  }
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin) throw new HttpError(403,'This request must come from the business manager.')
    if (!identifier&&resource==='opening-receivables') {admin();return json(await setOpeningBalance(db,await body(request),email))}
    if (resource==='opening-receivables'&&action==='collect') return json(await collectOpeningBalance(db,id(),await body(request),email))
    if (!identifier && resource==='customers') return json(await saveCustomer(db,await body(request),email))
    if (!identifier && resource==='quotations') return json(await saveQuotation(db,await body(request),email))
    if (resource==='quotations'&&action==='status') return json(await statusQuotation(db,id(),await body(request),email))
    if (!identifier && resource==='printers') {admin();return json(await savePrinter(db,await body(request),email))}
    if (!identifier && resource==='production-queue') return json(await createJob(db,await body(request),email))
    if (resource==='production-queue'&&action==='status') return json(await updateJob(db,id(),await body(request),email))
    if (resource==='history') {
      admin()
      if(!identifier) return json(await stageHistory(db,await body(request),email))
      if(action==='review') return json(await reviewHistory(db,decodeURIComponent(identifier),await body(request),email))
    }
    if (!identifier && resource==='onboarding') {admin();return json(await saveOnboarding(db,await body(request),email))}
    if (!identifier && resource==='presets') return json(await savePreset(db,await body(request),email))
    if (!identifier && resource==='feedback') return json(await saveProblemNote(db,await body(request),email))
    if (resource==='catalogue-bulk' && (identifier==='preview'||identifier==='apply') && !action) {
      const input=await body(request)
      return json(await (identifier==='preview'?previewBulk:applyBulk)(db,input,email))
    }
    if (resource==='products' && identifier==='lifecycle' && !action) return json(await setProductLifecycle(db,await body(request),email))
    if (!identifier && resource === 'settings') {
      admin()
      return json(await saveSettings(db,await body(request),email))
    }
    if (!identifier && resource === 'products') return json(await saveProduct(db,await body(request),email))
    if (resource === 'products' && action === 'archive') {
      const value = z.object({archived:z.boolean()}).parse(await body(request))
      await db.batch([sql(db,`UPDATE products SET archived=?,lifecycle=CASE WHEN ?=1 THEN 'archived' WHEN EXISTS(SELECT 1 FROM product_costing_versions WHERE product_id=products.id) THEN 'active' ELSE 'costing_pending' END,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`,Number(value.archived),Number(value.archived),id()),
        audit(db,email,value.archived ? 'product.archive' : 'product.reactivate',id())])
      return json({ok:true})
    }
    if (resource==='sales'&&action==='refunds') return json(await refundSale(db,id(),await body(request),email))
    if (resource === 'sales' && action === 'undo') return json(await undoSale(db,id(),email))
    if (!identifier && resource === 'sales') return json(await completeSale(db,await body(request),email))
    if (resource==='orders'&&identifier==='quick'&&!action) {
      const order=await createOrder(db,await body(request),email,true)
      return json(await sql(db,orderSummary+' WHERE o.id=?',order.id).first())
    }
    if (resource==='orders'&&action==='edit') return json(await editOrder(db,id(),await body(request),email))
    if (!identifier && resource === 'orders') return json(await createOrder(db,await body(request),email))
    if (resource==='orders'&&action==='cancel-paid') return json(await cancelPaidOrder(db,id(),await body(request),email))
    if (resource === 'orders' && action === 'status') return json(await updateOrder(db,id(),await body(request),email))
    if (resource === 'orders' && action === 'payment') return json(await orderPayment(db,id(),await body(request),email))
    if (resource === 'orders' && action === 'fulfil') return json(await fulfilOrder(db,id(),email))
    if (!identifier && resource === 'inventory') return json(await inventoryChange(db,await body(request),email))
    if (!identifier && resource === 'events') return json(await createEvent(db,await body(request),email))
    if (resource === 'events' && action === 'close') return json(await closeEvent(db,id(),email))
    if (resource==='expenses' && !identifier) return json(await saveExpense(db,await body(request),email))
    if (resource==='expenses' && action==='receipts') return json(await attachReceipt(db,id(),await body(request),email,env.BACKUPS))
    if (resource==='expense-rules' && !identifier) return json(await saveRule(db,await body(request),email))
    if (resource==='expense-rules' && identifier==='post') return json(await postRecurring(db))
    if (resource==='expense-rules' && action==='pause') {
      const {active}=z.object({active:z.boolean()}).parse(await body(request))
      await db.batch([sql(db,'UPDATE expense_rules SET active=? WHERE id=?',Number(active),id()),audit(db,email,active?'expense.rule.resume':'expense.rule.pause',id())])
      return json({id:id()})
    }
    if (resource==='filament' && !identifier) return json(await saveSpool(db,await body(request),email))
    if (resource==='filament' && action==='adjust') return json(await adjustSpool(db,id(),await body(request),email))
    if (resource==='production' && !identifier) return json(await recordProduction(db,await body(request),email))
    if (resource==='sheets') {
      admin()
      if (!identifier) return json(await saveSheetsSettings(db,await body(request),email))
      if (identifier==='sync' && !action) {
        const result=await syncSheets(db,env.GOOGLE_SERVICE_ACCOUNT??'',email)
        return json(result.status==='failed'?{...result,error:result.message}:result,{status:result.status==='failed'?502:200})
      }
    }
    if (resource === 'restore') {
      admin()
      if (!identifier) return json(await beginRestore(db,email))
      if (action==='chunk') return json(await restoreChunk(db,id(),email,await body(request)))
      if (action==='finish') return json(await finishRestore(db,id(),email,await body(request),env.BACKUPS))
    }
  }
  throw new HttpError(404,'Page not found.')
}

function secured(response: Response, isApi: boolean) {
  const result = new Response(response.body, response)
  result.headers.set('Cache-Control','private, no-store')
  if (isApi) result.headers.set(API_VERSION_HEADER,API_VERSION)
  result.headers.set('X-Content-Type-Options','nosniff')
  result.headers.set('X-Frame-Options','DENY')
  result.headers.set('Referrer-Policy','no-referrer')
  result.headers.set('X-Robots-Tag','noindex, nofollow')
  if (!isApi) result.headers.set('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' https:; script-src 'self'; style-src 'self' 'unsafe-inline'")
  return result
}

export async function handle(request: Request, env: Env, verify = authenticate) {
  const url = new URL(request.url)
  const isApi = url.pathname.startsWith('/api/')
  let actor:Actor|undefined
  try {
    actor=await verify(request,env)
    const download=request.method==='GET'&&/^\/api\/(backup$|export\/[^/]+\/[^/]+$|receipts\/[^/]+$|(?:sales|orders)\/[^/]+\/receipt$|history\/raw\/[^/]+$)/.test(url.pathname)
    if (isApi&&!download&&request.headers.get(API_VERSION_HEADER)!==API_VERSION) {
      return secured(Response.json({error:RELOAD_REQUIRED},{status:409}),true)
    }
    const response=isApi?await api(request,env,actor,url):await env.ASSETS.fetch(request)
    if (isApi&&!response.ok) await logSystemError(env.DB,url.pathname,'The request could not be completed (HTTP '+response.status+').',actor.email)
    return secured(response,isApi)
  } catch (error) {
    let status = 500
    let message = 'The operation failed. Please try again.'
    if (error instanceof HttpError) ({status,message} = error)
    else if (error instanceof z.ZodError) {
      status = 400
      message = error.issues.slice(0,3).map(issue => issue.path.join('.') + ' — ' + issue.message).join(' ')
    } else if (error instanceof Error) {
      const failure = error.message
      if (/Insufficient stock|Order payment exceeds balance|Order must be delivered and paid|Order costing is pending|Order total cannot be below payments|Closed orders or orders|This stall event is closed|Filament balance would|Spool cost and original weight|Expense product does not match|Inventory expense must reference|Recurring expense dates|The pre-order must match/.test(failure)) {
        status = 409
        message = failure.replace(/^D1_ERROR: /,'').replace(/: SQLITE_CONSTRAINT.*$/,'')
      } else if (/NOT NULL constraint failed: (expenses|filament_spools)\.version/.test(failure)) {
        status = 409
        message = 'Version conflict. Refresh and review the latest record.'
      } else if (/UNIQUE constraint failed.*products.sku/.test(failure)) {
        status = 409
        message = 'This SKU is already in use.'
      } else if (/constraint failed|SQLITE_CONSTRAINT/.test(failure)) {
        status = 409
        message = 'This change conflicts with an existing record or contains an invalid reference.'
      }
    }
    if (isApi&&actor) await logSystemError(env.DB,url.pathname,message,actor.email)
    const response=secured(isApi ? Response.json({error:message},{status}) : new Response(message,{status}),isApi)
    if(!actor&&!isApi&&status===401&&env.AUTH_MODE==='password'&&url.protocol==='https:')
      response.headers.set('WWW-Authenticate',passwordChallenge)
    return response
  }
}
export default {
  fetch: (request: Request, env: Env) => handle(request, env),
  async scheduled(event: {cron:string;scheduledTime:number}, env: Env, ctx: {waitUntil(promise:Promise<unknown>):void}) {
    if (event.cron===BACKUP_CRON) {
      ctx.waitUntil(scheduledBackup(env.DB,env.BACKUPS,event.scheduledTime,()=>backupJSON(env.DB,env.BACKUPS)))
      return
    }
    ctx.waitUntil((async()=>{
      await postRecurring(env.DB)
      const settings=await getSheetsSettings(env.DB)
      if (settings?.automatic && env.GOOGLE_SERVICE_ACCOUNT) {
        try {
          const result=await syncSheets(env.DB,env.GOOGLE_SERVICE_ACCOUNT,'scheduled',undefined,settings)
          if(result.status==='failed') await logSystemError(env.DB,'scheduled/sheets','Google Sheets sync failed.','scheduled')
        }
        catch(error) {if(!(error instanceof HttpError && error.status===409)) throw error}
      }
    })().catch(async()=>{
      console.error(JSON.stringify({event:'scheduled.operations_failed'}))
      await logSystemError(env.DB,'scheduled/operations','Scheduled expenses or Sheets synchronization failed.','scheduled')
    }))
  },
}
