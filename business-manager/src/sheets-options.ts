export const sheetModules = [
  'Dashboard','Products','Sales','Expenses','Filament Inventory','Filament Purchases',
  'Production Log','Pre-orders','Stall Events','Assets','Monthly Profit and Loss',
] as const
export type SheetModule = typeof sheetModules[number]
