export type CustomRequestSelection = {
  item: string
  text: string
  font: string
  colour: string
  quantity: number
  note: string
}

export const customRequestStorageKey = 'cobraa-nameplate-request'
export const customRequestEvent = 'cobraa:nameplate'

export function customRequestFields(selection: CustomRequestSelection) {
  const { item, text, font, colour, quantity, note } = selection
  return {
    message: [
      `Item: ${item}`,
      text && `Text: ${text}`,
      font && `Font: ${font}`,
      note && `Notes: ${note}`,
    ].filter(Boolean).join('\n'),
    colour,
    quantity: String(quantity),
  }
}
