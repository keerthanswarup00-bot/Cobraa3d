import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localDatabase } from '../scripts/sqlite.ts'
import { defaults } from '../src/costing.ts'
import { handle } from '../worker/index.ts'
import { todayIndia } from '../worker/ledger.ts'
import { appRequest } from './http.ts'

const origin='https://business.cobraa3d.com'
const authenticate=async()=>({email:'operator@example.invalid',role:'admin' as const})

test('costing to production to POS and pre-order to reconciled monthly report',async()=>{
  const env={DB:localDatabase(),ASSETS:{fetch:async()=>new Response('app')}}
  const day=todayIndia()
  const month=day.slice(0,7)
  async function request(path:string,data?:unknown) {
    const response=await handle(appRequest(origin+'/api/'+path,data===undefined?undefined:{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data),
    }),env,authenticate)
    const payload=await response.json()
    assert.equal(response.status,200,path+' '+JSON.stringify(payload))
    return payload
  }

  await request('settings',{...defaults,purchase:0,maintenance:0,powerWatts:0,electricityRate:0,packaging:0})
  const spool=await request('filament',{brand:'Workshop PLA',material:'PLA',colour:'White',purchasedOn:day,supplier:'Fixture supplier',
    net:1_000_000,cost:100_000,low:100_000})
  await request('products',{sku:'E2E-01',name:'Wall Mount',category:'Mounts',material:'PLA',image:'',
    cost:{filamentRate:100,grams:20,hours:1,minutes:0,quantity:2,packaging:0,magnets:0,rods:0,lighting:0,
      accessories:0,labourHours:0,labourApplies:false,labourRate:null},
    variants:[{name:'Standard',retail:6000,stall:5000,wholesale:4000}],
  })
  const [product]=await request('products')
  const variant=product.variants[0].id
  // ₹1 per gram × 20 g / 2 units = ₹10 each.
  assert.equal(product.unit_paise,1000)

  const stock=async()=>{
    const [row]=await request('inventory')
    return [row.physical,row.reserved,row.available]
  }
  await request('production',{id:crypto.randomUUID(),variant,kind:'finished',quantity:3,notes:'Production test',
    materials:[{spool:spool.id,model:27_000,supports:2000,purge:1000,failed:0}]})
  assert.deepEqual(await stock(),[3,0,3])
  const [batch]=await request('production')
  assert.deepEqual([batch.quantity,batch.cost_paise,batch.filament_paise],[3,1000,3000])
  const opening={kind:'stock',rows:[[variant,'2','Opening stock']]}
  const preview=await request('catalogue-bulk/preview',opening)
  assert.deepEqual(preview.errors,[])
  await request('catalogue-bulk/apply',{...opening,token:preview.token})
  assert.deepEqual(await stock(),[5,0,5])

  const pos=await request('sales',{id:crypto.randomUUID(),event:null,
    items:[{variant,quantity:2,price:5000,discount:500}],
    payments:[{method:'cash',amount:4000},{method:'upi',amount:5500}]})
  assert.equal(pos.total_paise,9500)
  assert.deepEqual(await stock(),[3,0,3])

  const order=await request('orders',{customer:'Fixture buyer',phone:'+919999999999',event:null,variant,custom:'',customCost:null,
    customization:'',quantity:2,price:6000,advance:3000,method:'cash',deliveryOn:day,deliveryMethod:'Pickup',notes:'',reserve:true})
  assert.deepEqual(await stock(),[3,2,1])
  const orders=async()=> (await request('orders')).rows[0]
  assert.deepEqual([(await orders()).total,(await orders()).paid],[12000,3000])
  await request('orders/'+order.id+'/payment',{id:crypto.randomUUID(),method:'card',amount:9000})
  assert.equal((await orders()).paid,12000)
  await request('orders/'+order.id+'/status',{production:'ready',delivery:'delivered'})
  const completed=await request('orders/'+order.id+'/fulfil',{})
  assert.equal(completed.total_paise,12000)
  assert.equal((await orders()).sale_id,completed.id)
  assert.deepEqual(await stock(),[1,0,1])

  await request('expenses',{description:'Stall supplies',category:'Supplies',supplier:'Fixture supplier',amount:2000,
    incurredOn:day,paidOn:day,method:'cash',invoice:'',classification:'operating'})
  const finance=await request('finance?month='+month)
  // ₹95 + ₹120 revenue; four ₹10 units; ₹20 operating expense.
  // Cash out is the ₹1,000 spool and ₹20 supplies.
  const expected={revenue:21500,cogs:4000,gross:17500,expenses:2000,filament_losses:0,net:15500,unknown_cost:0,
    capital:0,inventory_purchases:100000,cash_in:21500,order_receipts:12000,cash_out:102000,cash_flow:-80500,
    outstanding:0,open_advances:0,filament_value:97000,finished_value:1000}
  for(const [key,value] of Object.entries(expected)) assert.equal(finance[key],value,key)
  const dashboard=await request('report?from='+month+'-01&to='+day)
  assert.deepEqual([dashboard.sales,dashboard.units,dashboard.pending,dashboard.outstanding,dashboard.net],[2,4,0,0,15500])
  const sales=await request('sales')
  assert.equal(sales.total,2)
  assert.deepEqual(sales.rows.map((row:{total_paise:number})=>row.total_paise).sort((a:number,b:number)=>a-b),[9500,12000])
})
