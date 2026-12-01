import { z } from 'zod'
export const idSchema=z.uuid()
export const label=z.string().trim().min(1).max(150)
