export interface StajPeriod {
  startDate: Date
  endDate: Date
  status: string
  terminationDate?: Date | null
}

const monthIndex = (year: number, month: number) => year * 12 + (month - 1)
const dateIndex = (date: Date) => date.getUTCFullYear() * 12 + date.getUTCMonth()

/** Staj verilen ayda sürüyor muydu? Fesihli stajlarda fesih ayı son aydır. */
export function stajCoversPeriod(staj: StajPeriod, month: number, year: number): boolean {
  const end = staj.status === 'TERMINATED' && staj.terminationDate ? staj.terminationDate : staj.endDate
  const target = monthIndex(year, month)
  return dateIndex(staj.startDate) <= target && target <= dateIndex(end)
}

/** Verilen ayı kapsayan stajlardan aktif olanı, yoksa en yeni başlayanı seçer. */
export function pickStajForPeriod<T extends StajPeriod>(stajlar: T[], month: number, year: number): T | null {
  const covering = stajlar.filter((s) => stajCoversPeriod(s, month, year))
  covering.sort(
    (a, b) =>
      Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE') ||
      b.startDate.getTime() - a.startDate.getTime()
  )
  return covering[0] ?? null
}

/** "2025-2026" dönemi Eylül 2025 - Ağustos 2026 aylarını kapsar. Ad çözülemezse null döner. */
export function educationYearCoversPeriod(yearName: string, month: number, year: number): boolean | null {
  const match = /(\d{4})\D+(\d{4})/.exec(yearName)
  if (!match) return null
  const target = monthIndex(year, month)
  return monthIndex(Number(match[1]), 9) <= target && target <= monthIndex(Number(match[2]), 8)
}
