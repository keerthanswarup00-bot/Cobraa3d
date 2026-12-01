import { z } from 'zod'
import { all,sql,type Database } from './db.ts'
import { latestBatchCost } from './filament.ts'
import { accountingEntries,accountingRange,indiaDay as localDate,totalsSQL } from './accounting.ts'
import { todayIndia } from './ledger.ts'

export function monthBounds(value:string) {
  const month=z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/).parse(value)
  const next=new Date(month+'-01T00:00:00Z')
  next.setUTCMonth(next.getUTCMonth()+1)
  return [month+'-01',next.toISOString().slice(0,10)] as const
}
const cashEntries=`cash_in AS (
  SELECT month,SUM(amount) AS receipts,SUM(order_receipts) AS order_receipts FROM (
    SELECT substr(${localDate('created_at')},1,7) AS month,amount_paise AS amount,
      CASE WHEN order_id IS NOT NULL THEN amount_paise ELSE 0 END AS order_receipts
    FROM payments WHERE sale_id IS NULL OR EXISTS(SELECT 1 FROM sales WHERE id=payments.sale_id AND voided_at IS NULL)
    UNION ALL SELECT substr(received_on,1,7),amount_paise,0 FROM opening_collections
  ) GROUP BY month
), cash_out AS (
  SELECT month,SUM(amount) AS outflow,SUM(inventory) AS inventory_purchases,SUM(capital_paid) AS capital_paid FROM (
    SELECT substr(paid_on,1,7) AS month,amount_paise AS amount,0 AS inventory,CASE WHEN classification='capital' THEN amount_paise ELSE 0 END AS capital_paid FROM expenses
      WHERE paid_on IS NOT NULL AND classification<>'inventory'
    UNION ALL SELECT substr(purchased_on,1,7),cost_paise,cost_paise,0 FROM filament_spools WHERE opening=0
    UNION ALL SELECT substr(${localDate('created_at')},1,7),amount_paise,0,0 FROM sale_refunds
    UNION ALL SELECT substr(${localDate('created_at')},1,7),amount_paise,0,0 FROM order_advance_refunds
  ) GROUP BY month
)`
export const financialMonthsSQL=`${accountingEntries}, monthly AS (
  SELECT substr(day,1,7) AS month,${totalsSQL} FROM activity GROUP BY month
), ${cashEntries}, months AS (
  SELECT month FROM monthly UNION SELECT month FROM cash_in UNION SELECT month FROM cash_out UNION SELECT ?
)
SELECT months.month,COALESCE(m.revenue,0) AS revenue,COALESCE(m.cogs,0) AS cogs,
  CASE WHEN COALESCE(m.unknown_cost,0)=0 THEN COALESCE(m.gross,0) END AS gross,
  COALESCE(m.expenses,0) AS expenses,COALESCE(m.depreciation,0) AS depreciation,COALESCE(m.filament_losses,0) AS filament_losses,
  CASE WHEN COALESCE(m.unknown_cost,0)=0 THEN COALESCE(m.net,0) END AS net,
  COALESCE(m.unknown_cost,0) AS unknown_cost,COALESCE(m.capital,0) AS capital,
  COALESCE(c.inventory_purchases,0) AS inventory_purchases,COALESCE(c.capital_paid,0) AS capital_paid,
  COALESCE(i.receipts,0) AS cash_in,COALESCE(i.order_receipts,0) AS order_receipts,
  COALESCE(c.outflow,0) AS cash_out,COALESCE(i.receipts,0)-COALESCE(c.outflow,0) AS cash_flow
FROM months LEFT JOIN monthly m USING(month) LEFT JOIN cash_in i USING(month) LEFT JOIN cash_out c USING(month)`

export const financePositionSQL=`SELECT
  (SELECT COALESCE(SUM(ROUND(remaining_mg*1.0*cost_paise/net_mg)),0) FROM spool_stock) AS filament_value,
  (SELECT COALESCE(SUM(s.physical*COALESCE(${latestBatchCost('v.id')},
    (SELECT c.unit_paise FROM product_costing_versions c WHERE c.product_id=v.product_id ORDER BY c.version DESC LIMIT 1),0)),0)
    FROM stock s JOIN product_variants v ON v.id=s.variant_id) AS finished_value,
  (SELECT COALESCE(SUM((SELECT SUM(i.quantity*i.price_paise-i.discount_paise) FROM pre_order_items i WHERE i.order_id=o.id)-
    (SELECT COALESCE(SUM(p.amount_paise),0) FROM payments p WHERE p.order_id=o.id)),0)
    FROM pre_orders o WHERE o.delivery_status<>'cancelled' AND NOT EXISTS(SELECT 1 FROM sales WHERE order_id=o.id)) AS outstanding,
  (SELECT COALESCE(SUM(p.amount_paise),0) FROM payments p WHERE p.order_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM sales WHERE order_id=p.order_id)
    AND NOT EXISTS(SELECT 1 FROM order_advance_refunds WHERE order_id=p.order_id)) AS open_advances`

const historicalPositionSQL=`WITH cutoff(day) AS (SELECT ?),
  material AS (
    SELECT s.id,s.net_mg,s.cost_paise,
      s.net_mg+COALESCE((SELECT SUM(m.adjustment_mg-m.model_mg-m.supports_mg-m.purge_mg-m.failed_mg)
        FROM filament_movements m WHERE m.spool_id=s.id AND ${localDate('m.created_at')}<(SELECT day FROM cutoff)),0) AS balance
    FROM filament_spools s WHERE s.purchased_on<(SELECT day FROM cutoff)
  ), finished AS (
    SELECT v.id,v.product_id,COALESCE((SELECT SUM(m.physical_delta) FROM inventory_movements m
      WHERE m.variant_id=v.id AND ${localDate('m.created_at')}<(SELECT day FROM cutoff)),0) AS balance
    FROM product_variants v
  ), orders AS (
    SELECT o.id,(SELECT COALESCE(SUM(amount_paise),0) FROM payments p WHERE p.order_id=o.id
      AND ${localDate('p.created_at')}<(SELECT day FROM cutoff)) AS paid,
      (SELECT SUM(quantity*price_paise-discount_paise) FROM pre_order_items WHERE order_id=o.id) AS total
    FROM pre_orders o WHERE ${localDate('o.created_at')}<(SELECT day FROM cutoff)
      AND (o.delivery_status<>'cancelled' OR ${localDate('COALESCE(o.cancelled_at,o.created_at)')}>=(SELECT day FROM cutoff))
      AND NOT EXISTS(SELECT 1 FROM sales s WHERE s.order_id=o.id AND ${localDate('s.created_at')}<(SELECT day FROM cutoff))
  )
  SELECT (SELECT COALESCE(SUM(ROUND(m.balance*1.0*m.cost_paise/m.net_mg)),0) FROM material m) AS filament_value,
    (SELECT COALESCE(SUM(f.balance*COALESCE(
      (SELECT b.cost_paise FROM production_batches b WHERE b.variant_id=f.id AND b.kind='finished'
        AND ${localDate('b.created_at')}<(SELECT day FROM cutoff) ORDER BY b.created_at DESC,b.rowid DESC LIMIT 1),
      (SELECT c.unit_paise FROM product_costing_versions c WHERE c.product_id=f.product_id
        AND ${localDate('c.created_at')}<(SELECT day FROM cutoff) ORDER BY c.version DESC LIMIT 1),0)),0) FROM finished f) AS finished_value,
    (SELECT COALESCE(SUM(total-paid),0) FROM orders)+(SELECT COALESCE(SUM(r.amount_paise-
      (SELECT COALESCE(SUM(c.amount_paise),0) FROM opening_collections c WHERE c.receivable_id=r.id
        AND c.received_on<(SELECT day FROM cutoff))),0) FROM opening_receivables r WHERE r.opened_on<(SELECT day FROM cutoff)) AS outstanding,
    (SELECT COALESCE(SUM(paid),0) FROM orders) AS open_advances`

const financialMetrics=['revenue','cogs','expenses','depreciation','filament_losses','unknown_cost','capital','inventory_purchases','cash_in','order_receipts','cash_out','cash_flow',
  'filament_value','finished_value','outstanding','open_advances'] as const
export async function financialReport(db:Database,month:string) {
  const [start,end]=monthBounds(month)
  const through=new Date(Date.parse(end+'T00:00:00Z')-86_400_000).toISOString().slice(0,10)
  const previousMonth=new Date(Date.parse(start+'T00:00:00Z')-86_400_000).toISOString().slice(0,7)
  const [results,cash,position,categories,recovery,previousResults]=await db.batch([
    accountingRange(db,start,through),
    sql(db,`WITH ${cashEntries} SELECT i.receipts AS cash_in,i.order_receipts,
      o.outflow AS cash_out,o.inventory_purchases,COALESCE(i.receipts,0)-COALESCE(o.outflow,0) AS cash_flow
      FROM (SELECT ? AS month) m LEFT JOIN cash_in i USING(month) LEFT JOIN cash_out o USING(month)`,month),
    sql(db,historicalPositionSQL,end),
    sql(db,`SELECT category,classification,count(*) AS count,SUM(amount_paise-gst_paise*gst_recoverable) AS net_paise
      FROM expenses WHERE incurred_on>=? AND incurred_on<? GROUP BY category,classification ORDER BY net_paise DESC`,start,end),
    sql(db,`SELECT COALESCE(SUM(capital),0) AS investment,COALESCE(SUM(cash_flow),0) AS cash_flow,COALESCE(SUM(capital_paid),0) AS capital_paid
      FROM (${financialMonthsSQL}) WHERE month<=?`,month,month),
    sql(db,`SELECT revenue,net,cash_flow FROM (${financialMonthsSQL}) WHERE month=?`,previousMonth,previousMonth),
  ])
  const current=results.results[0]
  const previous=previousResults.results[0]
  const metrics=Object.fromEntries(financialMetrics.map(key=>[
    key,Number(current?.[key]??cash.results[0]?.[key]??position.results[0]?.[key]??0),
  ])) as Record<typeof financialMetrics[number],number>
  const gross=current?.gross as number|null
  const margin=gross!==null&&metrics.revenue>0?gross/metrics.revenue:0
  const investment=Number(recovery.results[0]?.investment??0)
  const cumulativeCash=Number(recovery.results[0]?.cash_flow??0)
  const capitalPaid=Number(recovery.results[0]?.capital_paid??0)
  const capitalRecovered=Math.min(capitalPaid,Math.max(0,cumulativeCash+capitalPaid))
  return {month,...metrics,gross,net:current?.net as number|null,categories:categories.results,
    previous:{month:previousMonth,revenue:Number(previous?.revenue??0),net:previous?previous.net:0,cash_flow:Number(previous?.cash_flow??0)},
    break_even_revenue:margin>0?Math.ceil(Math.max(0,metrics.expenses+metrics.filament_losses)/margin):null,
    investment_to_date:investment,recorded_cash_flow_to_date:cumulativeCash,capital_paid_to_date:capitalPaid,capital_recovered_to_date:capitalRecovered}

}
export const financialHistory=(db:Database)=>all(db,financialMonthsSQL+' ORDER BY month DESC',todayIndia().slice(0,7))
