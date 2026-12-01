import { readFileSync } from 'node:fs'
import { localDatabase } from './sqlite.ts'
import { sql } from '../worker/db.ts'

type Cell = string | number | null
type Extract = Record<string, {rows:{row:number;values:Cell[]}[]}>
const path = process.argv[2]
if (!path) throw new Error('Pass the local workbook values JSON.')
const workbook:Extract = JSON.parse(readFileSync(path,'utf8'))
const rupees = (value:Cell | undefined) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('Expected a nonnegative numeric amount.')
  return Math.round(value*100)
}
const month = (value:Cell | undefined) => {
  const label=String(value??'')
  if (/^\d{4}-\d{2}-\d{2}/.test(label)) return label.slice(0,7)
  const parsed=/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-(\d{4})$/.exec(label)
  if (!parsed) throw new Error('A source row has no usable month.')
  return parsed[2]+'-'+String('Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(parsed[1])+1).padStart(2,'0')
}
const periods=new Map<string,{month:string;sales:number;units:number;revenue:number;expenses:number}>()
const products=new Map<string,{name:string;units:number;revenue:number}>()
const period = (key:string) => {
  if(!periods.has(key)) periods.set(key,{month:key,sales:0,units:0,revenue:0,expenses:0})
  return periods.get(key)!
}
let monthOnlySales=0
let expensesWithoutAmount=0
let flaggedFilament=0
for (const {row,values:v} of workbook['Sales Log'].rows) {
  if (row<=4) continue
  if (typeof v[4]!=='string'||typeof v[5]!=='number'||!Number.isInteger(v[5])||v[5]<=0) throw new Error('Invalid sales row '+row)
  const entry=period(month(v[0]??v[1]))
  const amount=rupees(v[6])
  entry.sales++
  entry.units+=v[5]
  entry.revenue+=amount
  if (!v[0]) monthOnlySales++
  const product=products.get(v[4])??{name:v[4],units:0,revenue:0}
  product.units+=v[5]
  product.revenue+=amount
  products.set(product.name,product)
}
for (const {row,values:v} of workbook.Expenses.rows) {
  if (row<=4||v[5]!==1) continue
  if (v[4]==null) {expensesWithoutAmount++;continue}
  const amount=rupees(v[4])
  period(month(v[0]??v[1])).expenses+=amount
  if(v[2]==='Filament'&&String(v[6]).includes('avoid double counting')) flaggedFilament+=amount
}
const months=[...periods.values()].sort((a,b)=>a.month.localeCompare(b.month))
const totals=months.reduce((sum,item)=>({sales:sum.sales+item.sales,units:sum.units+item.units,revenue:sum.revenue+item.revenue,expenses:sum.expenses+item.expenses}),
  {sales:0,units:0,revenue:0,expenses:0})
const dashboard=new Map(workbook.Dashboard.rows.map(({values:v})=>[v[0],v[1]]))
if (totals.revenue!==rupees(dashboard.get('Total revenue'))||totals.units!==dashboard.get('Units sold')||
    totals.sales!==dashboard.get('Orders')||totals.expenses!==rupees(dashboard.get('Operating expenses logged')))
  throw new Error('Extracted rows did not reconcile to the workbook dashboard.')
const investment=rupees(workbook.Investment.rows.find(({values:v})=>v[0]==='TOTAL INVESTMENT')?.values[4])
if (investment!==rupees(dashboard.get('Initial investment'))) throw new Error('Investment totals did not reconcile.')
const summary={months,totals,investment,monthOnlySales,expensesWithoutAmount,flaggedFilament,
  products:[...products.values()].sort((a,b)=>b.revenue-a.revenue||a.name.localeCompare(b.name))}
const db=localDatabase(process.env.BUSINESS_LOCAL_DB||'.local/business.sqlite')
await db.batch([sql(db,`INSERT INTO sheet_dashboard_imports(id,imported_at,summary) VALUES ('finance-tracker',?,?)
  ON CONFLICT(id) DO UPDATE SET imported_at=excluded.imported_at,summary=excluded.summary`,new Date().toISOString(),JSON.stringify(summary))])
console.log(JSON.stringify({months,totals,investment,monthOnlySales,expensesWithoutAmount,flaggedFilament}))
