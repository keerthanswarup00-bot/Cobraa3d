import assert from 'node:assert/strict'
import { test } from 'node:test'
import { localDatabase } from '../scripts/sqlite.ts'
import { handle } from '../worker/index.ts'
import { all } from '../worker/db.ts'
import { backupJSON,restore } from '../worker/exports.ts'
import { calculate, costSchema, defaults, plateTotals } from '../src/costing.ts'
import { appRequest } from './http.ts'

const actor={email:'quick@example.invalid',role:'editor' as const}
const host='https://business.cobraa3d.com'

test('Quick shares the pre-order register and converts an exact paid total once after costing',async()=>{
  const db=localDatabase()
  const env={DB:db,ASSETS:{fetch:async()=>new Response('Quick')}}
  const request=(path:string,body?:object)=>handle(appRequest(host+'/api/'+path,body?{
    method:'POST',headers:{Origin:host,'Content-Type':'application/json'},body:JSON.stringify(body),
  }:undefined),env,async()=>actor)
  async function success(path:string,body?:object) {
    const response=await request(path,body)
    assert.equal(response.status,200,response.ok?undefined:await response.text())
    return response.json()
  }

  const id=crypto.randomUUID()
  const input={id,customer:'Quick Test',phone:'+919876543210',variant:null,custom:'Custom display',
    quantity:3,total:100001,advance:25000,method:'cash',customCost:null,deliveryOn:'',customization:'Black',notes:''}
  const [order,retry]=await Promise.all([success('orders/quick',input),success('orders/quick',input)])
  assert.equal(order.id,id)
  assert.equal(order.created_at,retry.created_at)
  assert.equal(order.total,100001)
  assert.equal(order.paid,25000)
  assert.equal(order.costing_pending,1)
  assert.equal((await request('orders/quick',{...input,total:100000})).status,409)
  assert.equal((await request('orders/quick',{...input,id:crypto.randomUUID(),advance:100002})).status,400)
  assert.equal((await success('orders?search=9876543210')).rows.length,1)
  assert.equal((await success('orders?search=custom%20display')).rows[0].id,id)
  assert.equal((await all(db,'SELECT id FROM sales')).length,0)
  assert.equal((await all(db,'SELECT id FROM inventory_movements')).length,0)

  const path='orders/'+id+'/'
  const payment={id:crypto.randomUUID(),method:'upi',amount:75001}
  await Promise.all([success(path+'payment',payment),success(path+'payment',payment)])
  assert.equal((await success(path+'payments')).length,2)
  assert.equal((await request(path+'edit',{customization:'',notes:'',deliveryOn:'',total:100000})).status,409)
  await success(path+'status',{production:'ready',delivery:'delivered'})
  assert.equal((await request(path+'fulfil',{})).status,409)
  await success(path+'edit',{customization:'Black',notes:'Verified cost',deliveryOn:'',customCost:16000})
  const sale=await success(path+'fulfil',{})
  assert.equal(sale.total_paise,100001)
  assert.equal((await success(path+'fulfil',{})).id,sale.id)
  assert.equal((await all(db,'SELECT id FROM sales')).length,1)
  assert.equal((await all(db,'SELECT quantity*price_paise-discount_paise AS total,cost_paise FROM sale_items'))[0].total,100001)

  const restored=localDatabase()
  await restore(restored,JSON.parse(await backupJSON(db)),'test-admin')
  const [restoredOrder]=await all(restored,'SELECT request_hash FROM pre_orders WHERE id=?',id)
  assert.ok(restoredOrder.request_hash)
  assert.equal((await all(restored,'SELECT id FROM payments')).length,2)
})

test('a Quick catalogue order keeps its variant and negotiated total until costing is available',async()=>{
  const db=localDatabase()
  const env={DB:db,ASSETS:{fetch:async()=>new Response('Quick')}}
  const request=(path:string,body?:object)=>handle(appRequest(host+'/api/'+path,body?{
    method:'POST',headers:{Origin:host,'Content-Type':'application/json'},body:JSON.stringify(body),
  }:undefined),env,async()=>actor)
  const product=crypto.randomUUID()
  const variant=crypto.randomUUID()
  await db.batch([
    db.prepare("INSERT INTO products(id,name,sku,category,material,lifecycle) VALUES (?,'Quick lamp','Q1','Lighting','PLA','costing_pending')").bind(product),
    db.prepare("INSERT INTO product_variants(id,product_id,name,retail_paise) VALUES (?,?,'White',12500)").bind(variant,product),
  ])
  const catalogue=await (await request('products?view=quick')).json()
  assert.equal(catalogue[0].variants[0].retail,12500)
  assert.equal(Object.hasOwn(catalogue[0],'snapshot'),false)
  const id=crypto.randomUUID()
  const response=await request('orders/quick',{id,customer:'Quick Test',phone:'+919876543210',variant,custom:'',
    total:20001,quantity:2,advance:0,customCost:null,deliveryOn:'',customization:'',notes:''})
  assert.equal(response.status,200)
  assert.equal((await response.json()).costing_pending,1)
  const [line]=await all(db,'SELECT variant_id,discount_paise FROM pre_order_items')
  assert.equal(line.variant_id,variant)
  assert.equal(line.discount_paise,1)
  const edit={customization:'',notes:'',deliveryOn:'',applyCatalogueCost:true}
  assert.equal((await request('orders/'+id+'/edit',edit)).status,409)
  await db.batch([db.prepare("INSERT INTO product_costing_versions(product_id,snapshot,unit_paise,actor) VALUES (?,'{}',4100,?)").bind(product,actor.email)])
  assert.equal((await request('orders/'+id+'/edit',edit)).status,200)
  const [costed]=await all(db,'SELECT cost_paise,costing_pending FROM pre_order_items')
  assert.equal(costed.cost_paise,4100)
  assert.equal(costed.costing_pending,0)
  assert.equal((await (await request('products?view=quick')).json())[0].variants[0].retail,12500)
})


test('multipart Quick pricing uses finished units and scopes accessories correctly',()=>{
  const plates=[
    {name:'Front covers',grams:120,minutes:120},
    {name:'Back plates',grams:60,minutes:60},
  ]
  const totals=plateTotals(plates)
  const input=costSchema.parse({
    plates,grams:totals.grams,hours:totals.minutes/60,minutes:0,quantity:6,filamentRate:130,
    packaging:1000,magnets:0,rods:0,lighting:0,accessories:0,labourApplies:false,labourHours:0,labourRate:null,
    accessoryItems:[
      {name:'Screws',quantity:4,unitPrice:250,perUnit:true},
      {name:'Setup hardware',quantity:1,unitPrice:3000,perUnit:false},
    ],
  })
  const result=calculate(input,defaults)
  assert.equal(result.expenses.filament,23400)
  assert.equal(result.expenses.depreciation,5400)
  assert.equal(result.expenses.accessories,9000)
  assert.equal(result.expenses.packaging,6000)
  assert.equal(result.unit,Math.ceil(result.batch/6))
  assert.equal(calculate({...input,quantity:1},defaults).expenses.accessories,4000)
  assert.equal(calculate({...input,accessoryItems:undefined,accessories:3000},defaults).expenses.accessories,3000)
})

test('a Quick quote stores its custom production cost independently of the order price',async()=>{
  const db=localDatabase()
  const env={DB:db,ASSETS:{fetch:async()=>new Response('Quick')}}
  const response=await handle(appRequest(host+'/api/orders/quick',{
    method:'POST',headers:{Origin:host,'Content-Type':'application/json'},
    body:JSON.stringify({
      id:crypto.randomUUID(),customer:'Quick Test',phone:'+919876543210',variant:null,custom:'Wall tag',
      quantity:6,total:120000,advance:0,customCost:7461,deliveryOn:'',customization:'',notes:'',
    }),
  }),env,async()=>actor)
  assert.equal(response.status,200,response.ok?undefined:await response.text())
  assert.equal((await response.json()).costing_pending,0)
  const [item]=await all(db,'SELECT quantity, price_paise, cost_paise FROM pre_order_items')
  assert.equal(item.quantity,6)
  assert.equal(item.price_paise,20000)
  assert.equal(item.cost_paise,7461)
})

test('password mode protects the app and distinguishes administrator and editor accounts',async()=>{
  const db=localDatabase()
  const password='test-password-with-at-least-24-characters'
  const env={DB:db,AUTH_MODE:'password',PASSWORD_USERS:JSON.stringify([
    {username:'shop owner',password,role:'admin'},
    {username:'staff',password,role:'editor'},
  ]),ASSETS:{fetch:async()=>new Response('Quick')}}
  const request=(path:string,username?:string,pass=password)=>handle(appRequest(host+path,{
    headers:username?{Authorization:'Basic '+btoa(username+':'+pass)}:{},
  }),env)
  const signedOut=await request('/quick')
  assert.equal(signedOut.status,401)
  assert.match(signedOut.headers.get('WWW-Authenticate')??'',/^Basic /)
  assert.equal((await request('/quick','shop owner','wrong')).status,401)
  assert.equal((await request('/quick','shop owner')).status,200)
  assert.equal((await request('/api/settings')).status,401)
  assert.equal((await request('/api/backup','staff')).status,403)
  assert.equal((await request('/api/backup','shop owner')).status,200)
  assert.equal((await handle(appRequest(host+'/quick'),{...env,PASSWORD_USERS:undefined})).status,503)
})
