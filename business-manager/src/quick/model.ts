import type { Product } from '../catalogue.tsx'

export type QuickProduct = Pick<Product,'id'|'name'|'sku'|'category'|'image_url'|'archived'|'lifecycle'|'fulfilment'|'variants'>

export const canOrder = (product:QuickProduct) => !product.archived && product.fulfilment!=='display_sample' &&
  ['costing_pending','ready_for_sale','active'].includes(product.lifecycle??'')

export function orderPhone(value:string) {
  const normalized=value.trim().replace(/[\s()-]/g,'')
  return /^\d{10}$/.test(normalized)?'+91'+normalized:normalized
}

export const methods = ['upi','cash','card'] as const
export type Method = typeof methods[number]
export type OrderDraft = {variant:string;custom:string;quantity:string;total:string;customCost?:number}
export type QuickOrder = {
  id:string;created_at:string;customer:string;phone:string;items:string;
  total:number;paid:number;refunded:number;costing_pending:number;custom_cost_pending:number;
  sale_id:string|null;production_status:string;delivery_status:string;customization:string;notes:string;delivery_on:string;
}
export const labels = {pending:'Pending',in_progress:'In production',ready:'Ready',delivered:'Delivered',cancelled:'Cancelled'} as const
export type Status = keyof typeof labels
export function orderStatus(order:QuickOrder):Status {
  if(order.delivery_status==='delivered'||order.delivery_status==='cancelled') return order.delivery_status
  if(order.delivery_status==='dispatched') return 'ready'
  return order.production_status==='in_progress'||order.production_status==='ready'?order.production_status:'pending'
}
export const balance = (order:Pick<QuickOrder,'total'|'paid'|'delivery_status'>) =>
  order.delivery_status==='cancelled'?0:order.total-order.paid
