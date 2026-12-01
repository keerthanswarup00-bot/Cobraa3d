import { useState } from 'react'
import type { Product } from './catalogue.tsx'
import { bulkFields,bulkLimit,openingStockReason,parseBulkCSV,type BulkKind } from './bulk-fields.ts'
import { api,Panel,Select,Table,useAction } from './ui.tsx'

type GridRow={id:string;values:string[]}
type Preview={token:string;valid:number;errors:{row:number;message:string}[]}
const labels:Record<string,string>={variant_id:'Variant',product_id:'Product',retail:'Retail (₹)',stall:'Stall (₹)',wholesale:'Wholesale (₹)',
  quantity:'Quantity',reason:'Reason',filament_rate:'Filament rate (₹/g)',grams:'Batch grams',hours:'Hours',minutes:'Minutes',packaging:'Packaging (₹)'}
const gridRow=(values:string[]):GridRow=>({id:crypto.randomUUID(),values})
const blank=(kind:BulkKind)=>gridRow(bulkFields[kind].map(field=>field==='reason'?openingStockReason:''))

export function BulkEntry({products,refresh}:{products:Product[];refresh:()=>void}) {
  const [kind,setKind]=useState<BulkKind>('price')
  const [rows,setRows]=useState<GridRow[]>(()=>[blank('price')])
  const [preview,setPreview]=useState<Preview>()
  const [result,setResult]=useState('')
  const task=useAction()
  const choices=products.filter(product=>!product.archived).flatMap(product=>kind==='costing'
    ? [{id:product.id,label:product.sku+' · '+product.name}]
    : product.variants.map(variant=>({id:variant.id,label:product.sku+' · '+product.name+' · '+variant.name})))
  const payload={kind,rows:rows.map(row=>row.values)}
  function updateRows(value:GridRow[]) {
    setRows(value)
    setPreview(undefined)
    setResult('')
  }
  return <Panel title="Bulk entry">
    <details><summary>Enter prices, opening stock, or costings</summary>
      <div className="stack">
        <fieldset className="stack" disabled={task.busy}>
          <Select label="Entry type" value={kind} onChange={value=>{
            const next=value as BulkKind
            setKind(next)
            updateRows([blank(next)])
          }}><option value="price">Prices</option><option value="stock">Opening stock</option><option value="costing">Basic costing</option></Select>
          <p className="muted">CSV columns: {bulkFields[kind].join(', ')}. Use IDs from the catalogue CSV. Up to {bulkLimit} rows per import.</p>
          {kind==='price'&&<p className="muted">Price fields use rupees. An empty price clears that field.</p>}
          {kind==='stock'&&<p className="muted">Use positive quantities and set the reason to Opening stock.</p>}
          <label className="field"><span>Load CSV into the grid</span><input type="file" accept=".csv,text/csv" onChange={event=>{
            const file=event.target.files?.[0]
            event.target.value=''
            if(file) void task.run(async()=>updateRows(parseBulkCSV(await file.text(),kind).map(gridRow)),'CSV loaded. Preview the rows before applying.')
          }}/></label>
          <Table headers={[...bulkFields[kind].map(field=>labels[field]),'']}>
            {rows.map((row,index)=><tr key={row.id}>{bulkFields[kind].map((field,column)=><td key={field}>
              {column===0?<select aria-label={labels[field]+' row '+(index+1)} value={row.values[column]} onChange={event=>{
                updateRows(rows.map(entry=>entry.id===row.id?{...entry,values:[event.target.value,...entry.values.slice(1)]}:entry))
              }}><option value="">Choose {labels[field].toLowerCase()}</option>
                {row.values[column]&&!choices.some(choice=>choice.id===row.values[column])&&<option value={row.values[column]}>{row.values[column]}</option>}
                {choices.map(choice=><option key={choice.id} value={choice.id}>{choice.label}</option>)}
              </select>:<input aria-label={labels[field]+' row '+(index+1)} className="bulk-cell" value={row.values[column]} onChange={event=>{
                const values=row.values.map((value,position)=>position===column?event.target.value:value)
                updateRows(rows.map(entry=>entry.id===row.id?{...entry,values}:entry))
              }}/>}
            </td>)}<td><button type="button" className="button secondary compact" disabled={rows.length===1}
              onClick={()=>updateRows(rows.filter(entry=>entry.id!==row.id))}>Remove</button></td></tr>)}
          </Table>
          <div className="actions">
            <button type="button" className="button secondary" disabled={rows.length>=bulkLimit} onClick={()=>updateRows([...rows,blank(kind)])}>Add row</button>
            <button type="button" className="button secondary" onClick={()=>void task.run(async()=>{
              setPreview(undefined)
              setResult('')
              setPreview(await api<Preview>('catalogue-bulk/preview',payload))
            },'Preview checked.')}>Preview changes</button>
          </div>
        </fieldset>
        {task.notice}
        {preview&&<div className="stack">
          <p>{preview.valid} of {rows.length} rows valid.</p>
          {preview.errors.length>0?<ul>{preview.errors.map(error=><li key={error.row}>Row {error.row}: {error.message}</li>)}</ul>:
            <button type="button" className="button primary self-start" disabled={task.busy} onClick={()=>{
              if(!window.confirm('Apply these '+preview.valid+' rows?')) return
              void task.run(async()=>{
                const response=await api<{applied:number;duplicate:boolean}>('catalogue-bulk/apply',{...payload,token:preview.token})
                setResult(response.duplicate?'This import was already applied.':`${response.applied} rows applied.`)
                setPreview(undefined)
                refresh()
              },'Import request completed.')
            }}>Confirm and apply changes</button>}
        </div>}
        {result&&<p role="status">{result}</p>}
      </div>
    </details>
  </Panel>
}
