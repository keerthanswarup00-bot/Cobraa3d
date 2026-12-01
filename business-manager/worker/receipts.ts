import { PDFDocument,StandardFonts,rgb } from 'pdf-lib'
import { all,HttpError,sql,type Database } from './db.ts'

const currency=new Intl.NumberFormat('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2})
const amount=(value:number)=>'INR '+currency.format(value/100)
const plain=(value:unknown)=>String(value??'').normalize('NFKD').replace(/\p{Mark}/gu,'').replace(/[\u2010-\u2015]/g,'-')
  .replace(/[^\x20-\x7e]/g,' ').replace(/\s+/g,' ').trim()
export async function transactionReceipt(db:Database,id:string,kind:'sales'|'orders') {
  const order=kind==='orders'
  const header=await sql(db,order?`SELECT o.created_at,o.delivery_on,o.delivery_method,c.name AS customer,o.delivery_status
    FROM pre_orders o JOIN customers c ON c.id=o.customer_id WHERE o.id=?`:
    `SELECT s.created_at,s.voided_at,c.name AS customer FROM sales s LEFT JOIN pre_orders o ON o.id=s.order_id
      LEFT JOIN customers c ON c.id=COALESCE(s.customer_id,o.customer_id) WHERE s.id=?`,id).first()
  if(!header)throw new HttpError(404,'Transaction not found.')
  const [items,paymentRows]=await Promise.all([
    all<{name:string;quantity:number;price_paise:number;discount:number}>(db,order?
      'SELECT name,quantity,price_paise,discount_paise AS discount FROM pre_order_items WHERE order_id=? ORDER BY rowid':
      'SELECT name,quantity,price_paise,discount_paise AS discount FROM sale_items WHERE sale_id=? ORDER BY rowid',id),
    all<{method:string;amount_paise:number}>(db,order?'SELECT method,amount_paise FROM payments WHERE order_id=? ORDER BY rowid':
      `SELECT method,amount_paise FROM payments WHERE sale_id=? OR order_id=(SELECT order_id FROM sales WHERE id=?) ORDER BY rowid`,
    ...(order?[id]:[id,id])),
  ])
  const refund=Number((await sql(db,order?'SELECT COALESCE(SUM(amount_paise),0) AS total FROM order_advance_refunds WHERE order_id=?':
    'SELECT COALESCE(SUM(amount_paise),0) AS total FROM sale_refunds WHERE sale_id=?',id).first())?.total)
  const total=items.reduce((sum,item)=>sum+item.quantity*item.price_paise-item.discount,0)
  const paid=paymentRows.reduce((sum,payment)=>sum+payment.amount_paise,0)
  const pdf=await PDFDocument.create()
  pdf.setTitle(order?'Cobraa3D Order Confirmation':'Cobraa3D Sales Receipt')
  const regular=await pdf.embedFont(StandardFonts.Helvetica)
  const bold=await pdf.embedFont(StandardFonts.HelveticaBold)
  const ink=rgb(.10,.12,.17)
  const muted=rgb(.30,.34,.40)
  const accent=rgb(.18,.34,.52)
  const heading=order?'Order confirmation':header.voided_at?'Voided sales receipt':'Sales receipt'
  let page=pdf.addPage([595,842])
  let y=0
  let number=0
  function banner() {
    number++
    page.drawRectangle({x:0,y:740,width:595,height:102,color:accent})
    page.drawText('Cobraa3D',{x:42,y:788,size:26,font:bold,color:rgb(1,1,1)})
    page.drawText(heading,{x:42,y:763,size:13,font:regular,color:rgb(1,1,1)})
    page.drawText(String(number),{x:535,y:34,size:9,font:regular,color:muted})
    y=711
  }
  function line(value:unknown,size=11,emphasis=false) {
    const font=emphasis?bold:regular
    const text=plain(value)
    let remaining=text
    while(remaining) {
      if(y<69){page=pdf.addPage([595,842]);banner()}
      let end=remaining.length
      while(end>1&&font.widthOfTextAtSize(remaining.slice(0,end),size)>510)end--
      const boundary=remaining.slice(0,end).lastIndexOf(' ')
      if(end<remaining.length&&boundary>0)end=boundary
      page.drawText(remaining.slice(0,end),{x:42,y,size,font,color:ink})
      remaining=remaining.slice(end).trimStart()
      y-=size+7
    }
  }
  banner()
  line('Reference  '+id,10)
  line('Recorded  '+new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'}).format(new Date(String(header.created_at))),10)
  if(header.customer)line('Customer  '+header.customer)
  if(order)line('Delivery  '+header.delivery_on+' / '+header.delivery_method+' / '+header.delivery_status)
  y-=10
  line('Items',14,true)
  for(const item of items)line(item.quantity+' x '+item.name+' / '+amount(item.quantity*item.price_paise-item.discount))
  y-=12
  line('Total  '+amount(total),15,true)
  for(const payment of paymentRows)line(payment.method.toUpperCase()+' received  '+amount(payment.amount_paise))
  if(order&&header.delivery_status!=='cancelled')line('Balance due  '+amount(total-paid),14,true)
  if(refund){line('Refunded  '+amount(refund));if(!order)line('Net sale  '+amount(total-refund),14,true)}
  const bytes=await pdf.save()
  return new Response(new Uint8Array(bytes),{headers:{'Content-Type':'application/pdf',
    'Content-Disposition':`attachment; filename="cobraa3d-${order?'order':'receipt'}-${id}.pdf"`}})
}
