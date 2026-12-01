import { useState } from 'react'
import { useResource } from './ui.tsx'

type Page<T>={rows:T[];total:number;page:number;pageSize:number}
type Filters=Record<string,string>

export function usePage<T,Extra extends object=object>(path:string,revision:number,filters:Filters={}) {
  const filterKey=new URLSearchParams(filters).toString()
  const [cursor,setCursor]=useState({filterKey,page:1})
  const page=cursor.filterKey===filterKey?cursor.page:1
  const params=new URLSearchParams(filters)
  params.set('page',String(page))
  return {...useResource<Page<T>&Extra>(path+'?'+params,revision),page,setPage:(page:number)=>setCursor({filterKey,page})}
}

export function PageControls({data,page,setPage}:{data?:Page<unknown>;page:number;setPage:(page:number)=>void}) {
  if(!data) return null
  const last=(page-1)*data.pageSize+data.rows.length
  const first=data.rows.length?(page-1)*data.pageSize+1:0
  return <nav aria-label="List pages" className="actions">
    <p role="status">Showing {first && first!==last?`${first}–${last}`:data.rows.length?last:0} of {data.total}</p>
    <button type="button" className="button secondary compact" disabled={page===1} onClick={()=>setPage(page-1)}>Previous</button>
    <button type="button" className="button secondary compact" disabled={!data.rows.length||last>=data.total} onClick={()=>setPage(page+1)}>Next</button>
  </nav>
}
