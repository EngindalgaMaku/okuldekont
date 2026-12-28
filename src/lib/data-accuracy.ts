import { companyNamesMatch, resolvePaymentTarget, PaymentStaj } from './payment-matching'
import { educationYearCoversPeriod, pickStajForPeriod, stajCoversPeriod } from './staj-period'

export interface ReportStaj extends PaymentStaj {
  studentId: string
}

export interface ReportDekont {
  stajId: string
  studentId: string
  companyId: string
  month: number
  year: number
}

export interface ReportPayment {
  studentId: string
  companyId: string
  stajId: string | null
  month: number
  year: number
  companyName: string | null
}

/**
 * Dekont başka bir yılın stajına mı bağlı?
 * 'tasinmis': o ayı kapsayan başka bir staj var; 'supheli': yıl uymuyor ama doğru staj bulunamadı.
 */
export function checkDekont(dekont: ReportDekont, stajlar: ReportStaj[]) {
  const current = stajlar.find((s) => s.id === dekont.stajId)
  if (!current || stajCoversPeriod(current, dekont.month, dekont.year)) return null

  const candidates = stajlar.filter((s) => s.id !== current.id && s.companyId === dekont.companyId)
  const expected = pickStajForPeriod(candidates, dekont.month, dekont.year)
  if (expected) return { type: 'tasinmis' as const, current, expected }

  const wrongYear = educationYearCoversPeriod(current.educationYear.year, dekont.month, dekont.year) === false
  return wrongYear ? { type: 'supheli' as const, current, expected: null } : null
}

/** Ödeme yanlış işletmeye mi yazılmış? expectedCompanyId bilinmiyorsa null'dır. */
export function checkPayment(
  payment: ReportPayment,
  stajlar: ReportStaj[],
  companies: { id: string; name: string }[]
) {
  const target = resolvePaymentTarget({
    stajlar,
    companies,
    companyName: payment.companyName,
    month: payment.month,
    year: payment.year,
  })
  if (target) {
    return target.companyId === payment.companyId
      ? null
      : { type: 'yanlis' as const, expectedCompanyId: target.companyId }
  }
  // Staja bağlanmamış ve Excel'deki adla uyuşmayan kayıtlar eski "ilk işletme" kuralıyla yazılmış olabilir
  const recorded = companies.find((c) => c.id === payment.companyId)
  if (!payment.stajId && !companyNamesMatch(recorded?.name, payment.companyName)) {
    return { type: 'supheli' as const, expectedCompanyId: null }
  }
  return null
}
