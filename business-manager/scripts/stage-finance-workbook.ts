import { readFileSync } from 'node:fs'
import { localDatabase } from './sqlite.ts'
import { stageHistory } from '../worker/history.ts'

type Cell=string|number|boolean|null
const source='finance-tracker-1JV6-YjZFjUL1fLuRi3uKmW5OPcb7MfbRKgOr_Qq06Ss'
const path=process.argv[2]
if(!path) throw new Error('Pass the extracted workbook values JSON.')
const workbook:Record<string,{rows:{row:number;values:Cell[]}[]}>=JSON.parse(readFileSync(path,'utf8'))
const monthOf=(value:Cell|undefined)=>{
  if(typeof value!=='string') return null
  if(/^20\d{2}-\d{2}-\d{2}/.test(value)) return value.slice(0,7)
  const match=/^([A-Za-z]{3})-(20\d{2})$/.exec(value)
  const month=match?'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').indexOf(match[1]):-1
  return match&&month>=0?match[2]+'-'+String(month+1).padStart(2,'0'):null
}
const money=(value:Cell|undefined)=>typeof value==='number'?Math.round(value*100):null
const rows=Object.entries(workbook).flatMap(([tab,sheet])=>sheet.rows.map(({row,values:v})=>{
  const kind=tab==='Sales Log'&&row>4?'sale':tab==='Expenses'&&row>4?'expense':tab==='Investment'&&row>=5&&row<=14?'investment':'reference'
  const sale=kind==='sale'
  const expense=kind==='expense'
  const date=sale||expense?v[0]:null
  const day=typeof date==='string'&&/^20\d{2}-\d{2}-\d{2}/.test(date)?date.slice(0,10):null
  const amount=sale?money(v[6]):expense||kind==='investment'?money(v[4]):null
  const notes=String(expense?v[6]??'':kind==='investment'?v[5]??'':'')
  const flag=[
    amount===null&&kind!=='reference'?'Missing amount.':'',
    sale&&!day?'Exact date unavailable.':'',
    expense&&v[5]!==1?'Excluded from source totals.':'',
    expense&&v[2]==='Filament'?'Check against Filament Log and investment before approval.':'',
    notes,
  ].filter(Boolean).join(' ').slice(0,500)
  return {id:source+'/'+encodeURIComponent(tab)+'/'+row,source,tab,row,raw:v,kind,
    month:sale||expense?monthOf(date??v[1]):null,day,description:String(sale?v[4]??v[3]:expense?v[3]:v[0]??'').slice(0,300),
    amount,quantity:sale&&typeof v[5]==='number'?v[5]:null,
    classification:kind==='investment'?'capital':expense&&v[2]==='Filament'?'inventory':'operating',flag}
}))
const db=localDatabase(process.env.BUSINESS_LOCAL_DB||'.local/business.sqlite')
for(let index=0;index<rows.length;index+=200) await stageHistory(db,rows.slice(index,index+200),'local-workbook-import')
console.log('Staged '+rows.length+' source rows. Approvals remain manual.')
