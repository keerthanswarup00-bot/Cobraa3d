export const businessContact = {
  phone: '+91 70194 33035',
  whatsappNumber: '917019433035',
  generalEmail: 'hello@cobraa3d.com',
  supportEmail: 'support@cobraa3d.com',
} as const

export function businessTelephone(phone?: string | null): string | undefined {
  const digits = phone?.replace(/\D/g, '')
  return digits ? `+${digits}` : undefined
}
