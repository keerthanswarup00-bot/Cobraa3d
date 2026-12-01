import { z } from 'zod'

export const money = z.number().int().min(0).max(100_000_000)
export const units = z.number().int().min(1).max(100_000)
const decimal = z.number().min(0).max(100_000)

export const settingsSchema = z.object({
  printer: z.string().trim().min(1).max(100),
  purchase: money,
  lifespan: decimal.min(1),
  material: z.string().trim().min(1).max(100),
  filamentRate: money,
  powerWatts: decimal,
  electricityRate: money,
  maintenance: money,
  packaging: money,
  labourHours: decimal,
  margin: z.number().min(0).max(99),
  rounding: money.positive(),
})

export const defaults = {
  printer: 'Bambu Lab P2S', purchase: 9_000_000, lifespan: 5000, material: 'PLA Basic',
  filamentRate: 130, powerWatts: 120, electricityRate: 585, maintenance: 500,
  packaging: 4000, labourHours: 3, margin: 40, rounding: 5000,
}

const plateSchema=z.object({name:z.string().trim().max(100).optional(),minutes:z.number().int().positive().max(6_000_000),grams:decimal.positive()})
export const plateTotals=(plates:{minutes:number;grams:number}[])=>plates.reduce((total,plate)=>({
  minutes:total.minutes+plate.minutes,grams:total.grams+plate.grams,
}),{minutes:0,grams:0})

const accessorySchema = z.object({
  name: z.string().trim().min(1).max(100),
  quantity: units,
  unitPrice: money,
  perUnit: z.boolean(),
})
export type Accessory = z.infer<typeof accessorySchema>
export const accessoryTotal = (items: Accessory[], finishedUnits: number) =>
  items.reduce((total, item) => total + item.quantity * item.unitPrice * (item.perUnit ? finishedUnits : 1), 0)

export const costSchema = z.object({
  filamentRate: money, grams: decimal, hours: z.number().int().min(0).max(100_000),
  minutes: z.number().int().min(0).max(59), quantity: units,
  packaging: money, magnets: money, rods: money, lighting: money, accessories: money,
  labourApplies: z.boolean(), labourHours: decimal, labourRate: money.positive().nullable(),
  accessoryItems: z.array(accessorySchema).max(24).optional(),
  plates:z.array(plateSchema).min(1).max(24).optional(),
  materials: z.array(z.object({spool:z.uuid(),grams:decimal.positive()})).max(24).optional(),
}).superRefine((input, ctx) => {
  if (!money.safeParse(input.accessories + accessoryTotal(input.accessoryItems ?? [], input.quantity)).success)
    ctx.addIssue({code:'custom',path:['accessoryItems'],message:'Accessory subtotal exceeds the supported amount.'})
  if(input.plates){
    const totals=plateTotals(input.plates)
    const materialGrams=input.materials?.length?input.materials.reduce((sum,line)=>sum+line.grams,0):input.grams
    if(totals.minutes!==input.hours*60+input.minutes||Math.abs(totals.grams-materialGrams)>.01)
      ctx.addIssue({code:'custom',path:['plates'],message:'Plate time and filament totals must match the batch and selected materials.'})
  }
  if (!input.materials?.length && !input.grams) ctx.addIssue({code:'custom',path:['grams'],message:'Enter the batch filament weight.'})
  if (input.hours + input.minutes === 0) ctx.addIssue({code: 'custom', path: ['hours'], message: 'Enter the slicer print time.'})
  if (input.labourApplies && (!input.labourHours || input.labourRate === null)) {
    ctx.addIssue({code: 'custom', path: ['labourRate'], message: 'Enter a labour duration and hourly rate, or disable labour.'})
  }
})

export type Cost = z.input<typeof costSchema>
export type Settings = z.infer<typeof settingsSchema>
const integer = new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0})
export const inr = (paise: number) => integer.format(paise / 100)
export const sellingPrice = (cost: number, margin: number) => Math.ceil(cost * 100 / (100 - margin))

export function calculate(input: Cost, settings: Settings, filament?: {grams:number;rate:number}[]) {
  const hours = input.hours + input.minutes / 60
  const rates = {
    depreciation: settings.purchase / settings.lifespan,
    electricity: settings.electricityRate * settings.powerWatts / 1000,
    maintenance: settings.maintenance,
  }
  const expenses = {
    filament: filament?.length ? filament.reduce((sum,line)=>sum+Math.round(line.grams*line.rate),0) : Math.round(input.grams * input.filamentRate),
    depreciation: Math.round(hours * rates.depreciation),
    electricity: Math.round(hours * rates.electricity),
    maintenance: Math.round(hours * rates.maintenance),
    packaging: input.packaging * input.quantity,
    magnets: input.magnets,
    rods: input.rods,
    lighting: input.lighting,
    accessories: input.accessories + accessoryTotal(input.accessoryItems ?? [], input.quantity),
    labour: input.labourApplies ? Math.round(input.labourHours * input.labourRate!) : 0,
  }
  const batch = Object.values(expenses).reduce((total, amount) => total + amount, 0)
  const unit = Math.ceil(batch / input.quantity)
  const recommended = Math.ceil(sellingPrice(unit, settings.margin) / settings.rounding) * settings.rounding
  return {
    rates, expenses, batch, unit, recommended, profit: recommended - unit,
    margins: [30, 40, 50].map(margin => {
      const price = sellingPrice(unit, margin)
      return {margin, price, profit: price - unit}
    }),
  }
}
