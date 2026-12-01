export const bulkFields={
  price:['variant_id','retail','stall','wholesale'],
  stock:['variant_id','quantity','reason'],
  costing:['product_id','filament_rate','grams','hours','minutes','quantity','packaging'],
} as const
export type BulkKind=keyof typeof bulkFields
export const bulkLimit=100
export const openingStockReason='Opening stock'

export function parseBulkCSV(text:string,kind:BulkKind) {
  const raw=text.replace(/^\uFEFF/,'')
  const rows:string[][]=[]
  let row:string[]=[]
  let field=''
  let quoted=false
  let closed=false
  const cell=()=>{row.push(field.trim());field='';closed=false}
  const line=()=>{cell();if(row.some(Boolean))rows.push(row);row=[]}
  for(let i=0;i<raw.length;i++) {
    const c=raw[i]
    if(quoted) {
      if(c==='"' && raw[i+1]==='"') {field+='"';i++}
      else if(c==='"') {quoted=false;closed=true}
      else field+=c
    } else if(c===',') cell()
    else if(c==='\r'||c==='\n') {if(c==='\r'&&raw[i+1]==='\n')i++;line()}
    else if(c==='"'&&!field&&!closed) quoted=true
    else if(c==='"'||closed) throw new Error('Malformed quoted CSV field.')
    else field+=c
  }
  if(quoted) throw new Error('A quoted CSV field was left open.')
  line()
  const [headers,...data]=rows
  const expected=bulkFields[kind]
  if(headers?.join(',')!==expected.join(',')) throw new Error('Use these CSV headers: '+expected.join(', '))
  if(!data.length || data.length>bulkLimit) throw new Error('Enter between 1 and '+bulkLimit+' rows.')
  for(const [index,record] of data.entries()) {
    if(record.length!==expected.length) throw new Error('CSV row '+(index+2)+' has the wrong number of columns.')
  }
  return data
}
