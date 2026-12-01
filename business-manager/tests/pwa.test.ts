import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { localDatabase } from '../scripts/sqlite.ts'
import { handle } from '../worker/index.ts'
import { all } from '../worker/db.ts'
import { API_VERSION,API_VERSION_HEADER } from '../src/api-version.ts'
import { appRequest } from './http.ts'

test('stale clients cannot write to the API and current clients receive the matching version',async()=>{
  const db=localDatabase()
  const host='https://business.cobraa3d.com'
  const env={DB:db,ASSETS:{fetch:async()=>new Response('app')}}
  const auth=async()=>({role:'editor' as const,email:'operator@example.invalid'})
  const body={id:crypto.randomUUID(),page:'pos',note:'Original submit'}
  const make=(version?:string)=>new Request(host+'/api/feedback',{method:'POST',headers:{
    Origin:host,'Content-Type':'application/json',...(version?{[API_VERSION_HEADER]:version}:{}),
  },body:JSON.stringify(body)})
  for(const old of [make(),make('older')]) {
    const rejected=await handle(old,env,auth)
    assert.equal(rejected.status,409)
    assert.equal(rejected.headers.get(API_VERSION_HEADER),API_VERSION)
    assert.match((await rejected.json()).error,/Reload/)
  }
  assert.deepEqual(await all(db,'SELECT id FROM problem_notes'),[])
  assert.equal((await handle(make(API_VERSION),env,auth)).status,200)
  assert.equal((await handle(appRequest(host+'/api/session'),env,auth)).headers.get(API_VERSION_HEADER),API_VERSION)
  assert.equal((await handle(new Request(host+'/'),env,auth)).headers.get('Cache-Control'),'private, no-store')
})

test('service worker waits for explicit activation and uses a network-only app shell',async()=>{
  const handlers=new Map<string,(event:any)=>void>()
  let activated=0
  let cacheMode=''
  const host='https://business.cobraa3d.com'
  runInNewContext(readFileSync(new URL('../src/service-worker.js',import.meta.url),'utf8'),{
    self:{location:{origin:host},clients:{claim:async()=>{}},skipWaiting:async()=>{activated++},
      addEventListener:(name:string,fn:(event:any)=>void)=>handlers.set(name,fn)},
    Response,URL,fetch:async(_request:Request,options:RequestInit)=>{cacheMode=String(options.cache);throw new Error('offline')},
  })
  assert.equal(handlers.has('install'),true)
  handlers.get('message')?.({data:'OTHER',waitUntil:()=>{}})
  assert.equal(activated,0)
  handlers.get('message')?.({data:'ACTIVATE_UPDATE',waitUntil:()=>{}})
  assert.equal(activated,1)
  let response:Promise<Response>|undefined
  handlers.get('fetch')?.({request:{mode:'navigate',url:host+'/'},respondWith:(r:Promise<Response>)=>{response=r}})
  assert.equal(cacheMode,'no-store')
  assert.equal((await response)?.status,503)
  assert.match(await (await response)!.text(),/Reconnect and reload/)
})

test('Quick service worker falls back to static assets and leaves API requests online-only',async()=>{
  const handlers=new Map<string,(event:any)=>void>()
  const host='https://business.cobraa3d.com'
  const matched:string[]=[]
  const source=readFileSync(new URL('../src/service-worker.js',import.meta.url),'utf8')
    .replace('[] /*__QUICK_ASSETS__*/',JSON.stringify(['/quick','/assets/quick.js']))
  runInNewContext(source,{
    self:{location:{origin:host},addEventListener:(name:string,fn:(event:any)=>void)=>handlers.set(name,fn)},
    Response,URL,fetch:async()=>{throw new Error('offline')},
    caches:{match:async(path:string)=>{matched.push(path);return new Response('cached '+path)}},
  })
  function request(path:string,mode='cors',method='GET') {
    let response:Promise<Response>|undefined
    handlers.get('fetch')?.({request:{mode,method,url:host+path},respondWith:(value:Promise<Response>)=>{response=value}})
    return response
  }
  assert.equal(await (await request('/quick','navigate'))?.text(),'cached /quick')
  assert.equal(await (await request('/assets/quick.js'))?.text(),'cached /assets/quick.js')
  assert.equal(request('/api/products?view=quick'),undefined)
  assert.equal(request('/api/orders/quick','cors','POST'),undefined)
  assert.equal((await request('/','navigate'))?.status,503)
  assert.deepEqual(matched,['/quick','/assets/quick.js'])
})
