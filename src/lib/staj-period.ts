/** Bir dekont ya da ödeme ayının hangi staja ait olduğunu belirleyen saf fonksiyonlar. */

export interface StajPeriod {
  id: string;
  startDate: Date | string;
  endDate: Date | string;
  terminationDate?: Date | string | null;
  status?: string;
}

const monthIndex = (month: number, year: number) => year * 12 + (month - 1);

function dateMonthIndex(value: Date | string): number {
  const date = new Date(value);
  return monthIndex(date.getMonth() + 1, date.getFullYear());
}

/** Staj, verilen ayın en az bir gününü kapsıyor mu? (gün ayrıntısı önemsenmez) */
export function stajCoversMonth(
  staj: StajPeriod,
  month: number,
  year: number
): boolean {
  const target = monthIndex(month, year);
  const end =
    staj.status === "TERMINATED" && staj.terminationDate
      ? staj.terminationDate
      : staj.endDate;
  return (
    target >= dateMonthIndex(staj.startDate) && target <= dateMonthIndex(end)
  );
}

/** Ayın ait olduğu eğitim yılı: Eylül-Ağustos arası, "2025-2026" biçiminde. */
export function educationYearOfMonth(month: number, year: number): string {
  return month >= 9 ? `${year}-${year + 1}` : `${year - 1}-${year}`;
}

/**
 * Seçilen staj ayı kapsıyorsa onu, kapsamıyorsa ayı kapsayan başka bir stajı döndürür.
 * Hiçbiri kapsamıyorsa seçilen staj değişmez; tarih kuralları onu zaten reddeder.
 */
export function pickStajForMonth<T extends StajPeriod>(
  selected: T,
  others: T[],
  month: number,
  year: number
): T {
  if (stajCoversMonth(selected, month, year)) return selected;
  return others.find((s) => stajCoversMonth(s, month, year)) ?? selected;
}
