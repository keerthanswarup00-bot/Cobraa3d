import { useState } from 'react'
import { Download, Wallet } from 'lucide-react'
import { NetProfitLabel } from './profit-label.tsx'
import { inr } from './costing.ts'
import { Empty, Field, indiaDate, Panel, Problem, Table, useResource } from './ui.tsx'

type Finance={month:string;revenue:number;cogs:number;gross:number|null;expenses:number;depreciation:number;filament_losses:number;net:number|null;capital:number;inventory_purchases:number;unknown_cost:number;cash_in:number;
  order_receipts:number;cash_out:number;cash_flow:number;outstanding:number;open_advances:number;filament_value:number;finished_value:number;
  previous:{month:string;revenue:number;net:number|null;cash_flow:number};break_even_revenue:number|null;investment_to_date:number;recorded_cash_flow_to_date:number;capital_paid_to_date:number;capital_recovered_to_date:number;
  categories:{category:string;classification:string;count:number;net_paise:number}[]}
const metricGroups=[
  {title:'Profit and loss',values:[['Revenue','revenue'],['Known cost of goods sold','cogs'],['Gross profit','gross'],['Recorded depreciation within COGS','depreciation'],['Operating expenses','expenses'],
    ['Filament losses and corrections','filament_losses'],['Net operating profit','net']]},
  {title:'Cash flow',values:[['Cash received','cash_in'],['Pre-order receipts included above','order_receipts'],['Cash paid','cash_out'],['Net cash flow','cash_flow'],['Capital investment','capital'],['Inventory purchases','inventory_purchases']]},
  {title:'Month-end balances and inventory value',values:[['Customer balances outstanding','outstanding'],['Open pre-order advances','open_advances'],
    ['Filament on hand','filament_value'],['Finished goods','finished_value']]},
] as const
export function Finance({revision,admin}:{revision:number;admin:boolean}) {
  const [month,setMonth]=useState(indiaDate().slice(0,7))
  const {data,error,retry}=useResource<Finance>('finance?'+new URLSearchParams({month}),revision)
  return <div className="stack">
    <Panel title="Monthly financial report" icon={<Wallet size={19}/>} action={admin?<a className="button secondary compact" href="/api/export/finance/xlsx"><Download size={16}/> Export Excel</a>:null}>
      <Field label="Reporting month" type="month" value={month} onChange={value=>{if(value)setMonth(value)}} required/>
    </Panel>
    {error?<Problem message={error} retry={retry}/>:data?<>
      {data.unknown_cost?<p className="notice">{data.unknown_cost} historical sales lack costs. Gross and net profit are unavailable.</p>:null}
      {metricGroups.map(group=><Panel key={group.title} title={group.title}><div className="metric-grid">
        {group.values.map(([label,key])=><article className={'metric '+(key==='net'?'highlight':'')} key={key}><span>{key==='net'?<NetProfitLabel/>:label}</span><strong>{data[key]===null?'Unavailable':inr(data[key])}</strong></article>)}
      </div></Panel>)}
      <Panel title="Monthly comparison and investment">
        <Table headers={['Measure',data.month,data.previous.month]}>
          <tr><td>Revenue</td><td>{inr(data.revenue)}</td><td>{inr(data.previous.revenue)}</td></tr>
          <tr><td>Net operating profit</td><td>{data.net===null?'Unavailable':inr(data.net)}</td><td>{data.previous.net===null?'Unavailable':inr(data.previous.net)}</td></tr>
          <tr><td>Recorded cash flow</td><td>{inr(data.cash_flow)}</td><td>{inr(data.previous.cash_flow)}</td></tr>
        </Table>
        <div className="facts"><span>Break-even revenue at observed margin <strong>{data.break_even_revenue===null?'Unavailable':inr(data.break_even_revenue)}</strong></span>
          <span>Capital investment to date <strong>{inr(data.investment_to_date)}</strong></span>
          <span>Recorded net cash flow to date <strong>{inr(data.recorded_cash_flow_to_date)}</strong></span>
          <span>Investment recovered from recorded cash <strong>{data.capital_paid_to_date>0?
            inr(data.capital_recovered_to_date)+' of '+inr(data.capital_paid_to_date):'No capital payouts recorded'}</strong></span></div>
        <p className="muted">Break-even uses this month’s gross margin and operating costs. Workbook entries without verified payment records do not enter recorded cash flow.</p>
      </Panel>
      <Panel title="Expenses by category">
        {data.categories.length?<Table headers={['Category','Classification','Entries','Net of recoverable GST']}>{data.categories.map(metric=>
          <tr key={metric.category+':'+metric.classification}><td>{metric.category}</td><td className="capitalize">{metric.classification}</td><td>{metric.count}</td><td>{inr(metric.net_paise)}</td></tr>)
        }</Table>:<Empty>No expenses recorded for this month.</Empty>}
      </Panel>
    </>:<Empty>Loading financial report…</Empty>}
  </div>
}
