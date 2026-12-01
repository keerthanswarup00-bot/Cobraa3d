import { z } from 'zod'
import { sql,type Database } from './db.ts'
import { expenseSelect } from './ledger.ts'
import { lists } from './operations.ts'

const pageSize=50
export type PagedList='sales'|'orders'|'movements'|'expenses'|'feedback'
export async function getPage(db:Database,key:PagedList,params:URLSearchParams) {
  const page=z.coerce.number().int().min(1).max(1_000_000).parse(params.get('page')??1)
  const query=params.get('search')?.trim().slice(0,150).toLowerCase()
  const category=params.get('category')?.trim().slice(0,150)
  const month=params.get('month')
  const classification=params.get('classification')
  const filters:string[]=[]
  const values:string[]=[]
  if(query&&key==='orders') {
    filters.push("instr(lower(customer||' '||phone||' '||COALESCE(items,'')||' '||id),?)>0")
    values.push(query)
  }
  if(key==='sales') {
    if(query){filters.push("instr(lower(id||' '||COALESCE(items,'')),?)>0");values.push(query)}
    const from=params.get('from')
    const to=params.get('to')
    if(from){filters.push("date(created_at,'+330 minutes')>=?");values.push(z.iso.date().parse(from))}
    if(to){filters.push("date(created_at,'+330 minutes')<=?");values.push(z.iso.date().parse(to))}
  }
  if(key==='expenses') {
    if(query) {
      filters.push("instr(lower(description||' '||category||' '||supplier||' '||invoice||' '||notes),?)>0")
      values.push(query)
    }
    if(category) {filters.push('category=?');values.push(category)}
    if(classification) {filters.push('classification=?');values.push(classification)}
    if(month) {
      z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).parse(month)
      filters.push("incurred_on>=? AND incurred_on < date(?,'+1 month')")
      values.push(month+'-01',month+'-01')
    }
  }
  const where=filters.length?' WHERE '+filters.join(' AND '):''
  const from='FROM ('+(key==='expenses'?expenseSelect:key==='feedback'?'SELECT * FROM problem_notes':lists[key])+')'+where
  const order=key==='expenses'?'incurred_on DESC,created_at DESC,id DESC':'created_at DESC,id DESC'
  const [count,contents,groups,categories]=await db.batch([
    sql(db,'SELECT COUNT(*) AS total '+from,...values),
    sql(db,'SELECT * '+from+' ORDER BY '+order+' LIMIT ? OFFSET ?',...values,pageSize,(page-1)*pageSize),
    ...(key==='expenses'?[
      sql(db,'SELECT category,SUM(amount_paise) AS total FROM expenses'+where+' GROUP BY category ORDER BY total DESC',...values),
      sql(db,'SELECT DISTINCT category FROM expenses ORDER BY category'),
    ]:[]),
  ])
  return {
    rows:contents.results,total:Number(count.results[0].total),page,pageSize,
    ...(groups&&categories?{groups:groups.results,categories:categories.results.map(row=>row.category)}:{}),
  }
}
