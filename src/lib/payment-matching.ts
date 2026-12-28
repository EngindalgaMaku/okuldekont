import { educationYearCoversPeriod, pickStajForPeriod, stajCoversPeriod, StajPeriod } from './staj-period'

export function normalizeTurkishText(text: string | null | undefined): string {
  if (!text) return ''
  const map: Record<string, string> = {
    İ: 'i', I: 'i', ı: 'i', Ğ: 'g', ğ: 'g', Ü: 'u', ü: 'u', Ş: 's', ş: 's', Ö: 'o', ö: 'o', Ç: 'c', ç: 'c',
  }
  return text
    .replace(/[İIıĞğÜüŞşÖöÇç]/g, (c) => map[c])
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

const normalizeCompany = (name: string | null | undefined) =>
  normalizeTurkishText(name).replace(/[^a-z0-9]+/g, ' ').trim()

const MIN_PARTIAL_LENGTH = 5

/** İşletme adları aynı mı, ya da biri diğerinin kısaltılmış hali mi? */
export function companyNamesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = normalizeCompany(a)
  const y = normalizeCompany(b)
  if (!x || !y) return false
  if (x === y) return true
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  return short.length >= MIN_PARTIAL_LENGTH && ` ${long} `.includes(` ${short} `)
}

/** Ada göre tek bir işletme bulur; birden çok aday varsa tahmin etmez, null döner. */
export function findCompanyByName<T extends { id: string; name: string }>(
  companies: T[],
  name: string | null | undefined
): T | null {
  const target = normalizeCompany(name)
  if (!target) return null
  const exact = companies.filter((c) => normalizeCompany(c.name) === target)
  if (exact.length > 0) return exact.length === 1 ? exact[0] : null
  const partial = companies.filter((c) => companyNamesMatch(c.name, name))
  return partial.length === 1 ? partial[0] : null
}

export interface PaymentStaj extends StajPeriod {
  id: string
  companyId: string
  company: { name: string }
  educationYear: { year: string }
}

/**
 * Ödemenin ait olduğu staj ve işletmeyi bulur. Önce ödeme ayında süren staja,
 * sonra Excel'deki işletme adına bakar. Emin olunamazsa null döner; rastgele işletme seçilmez.
 */
export function resolvePaymentTarget<S extends PaymentStaj>(input: {
  stajlar: S[]
  companies: { id: string; name: string }[]
  companyName?: string | null
  month: number
  year: number
}): { companyId: string; staj: S | null } | null {
  const { stajlar, companies, companyName, month, year } = input

  const covering = stajlar.filter((s) => stajCoversPeriod(s, month, year))
  const sameName = covering.filter((s) => companyNamesMatch(s.company.name, companyName))
  const staj = pickStajForPeriod(sameName.length > 0 ? sameName : covering, month, year)
  if (staj) return { companyId: staj.companyId, staj }

  // Staj tarihleri eksik/hatalı girilmiş olabilir: aynı eğitim yılındaki stajlara bak
  const sameYear = stajlar.filter((s) => educationYearCoversPeriod(s.educationYear.year, month, year))
  const company = findCompanyByName(companies, companyName)
  if (company) {
    return { companyId: company.id, staj: sameYear.find((s) => s.companyId === company.id) ?? null }
  }
  return sameYear.length === 1 ? { companyId: sameYear[0].companyId, staj: sameYear[0] } : null
}

export interface MatchableStudent {
  id: string
  name: string
  surname: string
  number: string | null
  tcNo: string | null
}

/** Öğrenciyi numara, ad ve TC ile bulur. Birden çok aday kalırsa null döner. */
export function createStudentMatcher<T extends MatchableStudent>(students: T[]) {
  const entries = students.map((student) => ({
    student,
    name: normalizeTurkishText(`${student.name} ${student.surname}`),
  }))
  const only = (list: typeof entries) => (list.length === 1 ? list[0].student : null)
  const clean = (v: string | null | undefined) => (v ?? '').replace(/\s+/g, '')

  return (row: { studentNo?: string; studentName: string; studentSurname: string; studentTcNo?: string }): T | null => {
    const name = normalizeTurkishText(`${row.studentName} ${row.studentSurname}`)
    const compact = name.replace(/ /g, '')
    const number = clean(row.studentNo)
    const tc = clean(row.studentTcNo)

    const byNumber = number ? entries.filter((e) => clean(e.student.number) === number) : []
    if (byNumber.length === 1) return byNumber[0].student

    const byTc = tc ? entries.filter((e) => clean(e.student.tcNo) === tc) : []
    if (byTc.length === 1) return byTc[0].student

    // Aynı numara birden çok öğrencideyse ad yalnızca onların arasında aranır
    const pool = byNumber.length > 1 ? byNumber : entries
    const exact = compact ? pool.filter((e) => e.name.replace(/ /g, '') === compact) : []
    if (exact.length > 0) return only(exact)

    const words = name.split(' ').filter(Boolean)
    if (words.length < 2) return null
    return only(
      pool.filter((e) => {
        const dbWords = e.name.split(' ')
        return words.every((w) => dbWords.some((d) => d.startsWith(w)))
      })
    )
  }
}
