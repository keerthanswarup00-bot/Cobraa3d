import { sql,type Database } from './db.ts'

export const indiaDay=(column:string)=>`date(${column},'+330 minutes')`
const historicalDay=`COALESCE(h.occurred_on,h.month||'-01')`
export const accountingEntries=`WITH trade AS (
  SELECT ${indiaDay('s.created_at')} AS day,0 AS month_only,s.total_paise AS revenue,
    COALESCE((SELECT SUM(i.quantity*i.cost_paise) FROM sale_items i WHERE i.sale_id=s.id),0) AS cogs,
    COALESCE((SELECT SUM(i.quantity) FROM sale_items i WHERE i.sale_id=s.id),0) AS units,0 AS unknown_cost,1 AS transactions,
    COALESCE((SELECT SUM(i.quantity*i.depreciation_paise) FROM sale_items i WHERE i.sale_id=s.id),0) AS depreciation
  FROM sales s WHERE s.voided_at IS NULL UNION ALL
  SELECT ${historicalDay},h.occurred_on IS NULL,h.amount_paise,COALESCE(h.cogs_paise,0),h.quantity,h.cogs_paise IS NULL,1,0
  FROM historical_records h WHERE h.status='approved' AND h.kind='sale'
  UNION ALL SELECT ${indiaDay('r.created_at')},0,-r.amount_paise,-(r.return_quantity*COALESCE(i.cost_paise,0)),
    -r.return_quantity,0,0,-r.return_quantity*COALESCE(i.depreciation_paise,0) FROM sale_refunds r LEFT JOIN sale_items i ON i.id=r.sale_item_id
), spending AS (
  SELECT incurred_on AS day,0 AS month_only,amount_paise-gst_paise*gst_recoverable AS amount,classification FROM expenses
  UNION ALL SELECT ${historicalDay},h.occurred_on IS NULL,h.amount_paise,h.classification
  FROM historical_records h WHERE h.status='approved' AND h.kind IN ('expense','investment')
), loss AS (
  SELECT ${indiaDay('m.created_at')} AS day,
    CASE WHEN m.adjustment_mg>0 THEN -m.cost_paise
      WHEN m.adjustment_mg<0 OR b.kind='failed' THEN m.cost_paise ELSE 0 END AS amount
  FROM filament_movements m LEFT JOIN production_batches b ON b.id=m.batch_id
), activity AS (
  SELECT day,month_only,revenue,cogs,units,unknown_cost,transactions,0 AS expenses,0 AS capital,0 AS filament_losses,depreciation FROM trade
  UNION ALL SELECT day,month_only,0,0,0,0,0,CASE WHEN classification='operating' THEN amount ELSE 0 END,
    CASE WHEN classification='capital' THEN amount ELSE 0 END,0,0 FROM spending
  UNION ALL SELECT day,0,0,0,0,0,0,0,0,amount,0 FROM loss
)`
export const totalsSQL=`COALESCE(SUM(revenue),0) AS revenue,COALESCE(SUM(cogs),0) AS cogs,
  COALESCE(SUM(units),0) AS units,COALESCE(SUM(transactions),0) AS sales,
  COALESCE(SUM(unknown_cost),0) AS unknown_cost,COALESCE(SUM(expenses),0) AS expenses,
  COALESCE(SUM(capital),0) AS capital,COALESCE(SUM(depreciation),0) AS depreciation,COALESCE(SUM(filament_losses),0) AS filament_losses,
  CASE WHEN COALESCE(SUM(unknown_cost),0)=0 THEN COALESCE(SUM(revenue-cogs),0) END AS gross,
  CASE WHEN COALESCE(SUM(unknown_cost),0)=0 THEN COALESCE(SUM(revenue-cogs-expenses-filament_losses),0) END AS net`
export function accountingRange(db:Database,from:string,to:string) {
  return sql(db,`${accountingEntries} SELECT ${totalsSQL} FROM activity
    WHERE day BETWEEN ? AND ? AND (month_only=0 OR date(day,'+1 month','-1 day')<=?)`,from,to,to)
}
