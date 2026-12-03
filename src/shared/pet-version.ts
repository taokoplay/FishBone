/** The pet receives only a fresh operation UUID and the committed, printable version. */
export interface PetVersionCreated {
  id: string
  version: string
}

export function petVersionLabel(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 48 || !/^\d+\.\d+\.\d+$/.test(value) || /\D$/.test(value)) return null
  return `v${value}`
}
