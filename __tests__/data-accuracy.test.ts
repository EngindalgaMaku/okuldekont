import { educationYearCoversPeriod, pickStajForPeriod, stajCoversPeriod } from '@/lib/staj-period'
import { companyNamesMatch, createStudentMatcher, findCompanyByName, resolvePaymentTarget } from '@/lib/payment-matching'
import { checkDekont, checkPayment } from '@/lib/data-accuracy'
import { nextClassName, nextEducationYearName, promotedClass } from '@/lib/class-grade'
import { generateDekontFileName, parseDekontFileName } from '@/utils/dekontNaming'

const staj = (id: string, companyId: string, start: string, end: string, extra = {}) => ({
  id,
  companyId,
  company: { name: companyId },
  startDate: new Date(start),
  endDate: new Date(end),
  status: 'ACTIVE',
  terminationDate: null as Date | null,
  educationYear: { year: '2025-2026' },
  ...extra,
})

describe('staj dönemi', () => {
  it('başlangıç, bitiş ve fesih ayını dahil eder', () => {
    const s = staj('1', 'a', '2025-09-15', '2026-06-10')
    expect(stajCoversPeriod(s, 9, 2025)).toBe(true)
    expect(stajCoversPeriod(s, 6, 2026)).toBe(true)
    expect(stajCoversPeriod(s, 7, 2026)).toBe(false)
    const fesihli = { ...s, status: 'TERMINATED', terminationDate: new Date('2025-12-05') }
    expect(stajCoversPeriod(fesihli, 12, 2025)).toBe(true)
    expect(stajCoversPeriod(fesihli, 1, 2026)).toBe(false)
  })

  it('eski ayın dekontu için yeni yılın aktif stajını seçmez', () => {
    const eski = staj('eski', 'a', '2024-09-10', '2025-06-10', { status: 'COMPLETED' })
    const yeni = staj('yeni', 'a', '2025-09-10', '2026-06-10')
    expect(pickStajForPeriod([yeni, eski], 5, 2025)?.id).toBe('eski')
    expect(pickStajForPeriod([yeni, eski], 10, 2025)?.id).toBe('yeni')
    expect(pickStajForPeriod([yeni, eski], 8, 2025)).toBeNull()
  })

  it('eğitim yılını Eylül-Ağustos sayar', () => {
    expect(educationYearCoversPeriod('2025-2026', 9, 2025)).toBe(true)
    expect(educationYearCoversPeriod('2025-2026', 8, 2026)).toBe(true)
    expect(educationYearCoversPeriod('2025-2026', 8, 2025)).toBe(false)
    expect(educationYearCoversPeriod('yaz dönemi', 8, 2025)).toBeNull()
  })
})

describe('ödeme aktarımı eşleşmesi', () => {
  const companies = [
    { id: 'x', name: 'Alfa Otomotiv' },
    { id: 'y', name: 'Işık Elektrik Ltd. Şti.' },
    { id: 'z', name: 'Işık Elektronik' },
  ]

  it('işletme bulunamazsa ilk işletmeye yazmaz', () => {
    expect(resolvePaymentTarget({ stajlar: [], companies, companyName: 'Bilinmeyen AŞ', month: 10, year: 2025 })).toBeNull()
    expect(resolvePaymentTarget({ stajlar: [], companies, month: 10, year: 2025 })).toBeNull()
  })

  it('ödeme ayındaki stajı kullanır', () => {
    const ilk = staj('1', 'x', '2025-09-10', '2026-06-10', { status: 'TERMINATED', terminationDate: new Date('2025-11-20') })
    const ikinci = staj('2', 'y', '2025-12-01', '2026-06-10')
    const hedef = (month: number, year: number) => resolvePaymentTarget({ stajlar: [ikinci, ilk], companies, month, year })
    expect(hedef(10, 2025)?.companyId).toBe('x')
    expect(hedef(1, 2026)?.companyId).toBe('y')
  })

  it('kısaltılmış adı eşler, belirsiz adı eşlemez', () => {
    expect(findCompanyByName(companies, 'IŞIK ELEKTRİK')?.id).toBe('y')
    expect(findCompanyByName([...companies, { id: 'w', name: 'Işık Elektrik Sanayi' }], 'ışık elektrik')).toBeNull()
    expect(companyNamesMatch('Oto', 'Oto Yıkama')).toBe(false)
  })

  it('aynı adlı öğrencilerde tahmin yapmaz', () => {
    const base = { surname: 'Yılmaz', tcNo: null }
    const bul = createStudentMatcher([
      { id: '1', name: 'Ali', number: '10', ...base },
      { id: '2', name: 'Ali', number: '11', ...base },
      { id: '3', name: 'Ayşe Nur', number: '12', ...base },
    ])
    expect(bul({ studentName: 'ALİ', studentSurname: 'YILMAZ' })).toBeNull()
    expect(bul({ studentNo: '11', studentName: 'ALİ', studentSurname: 'YILMAZ' })?.id).toBe('2')
    expect(bul({ studentName: 'AYŞE', studentSurname: 'YILMAZ' })?.id).toBe('3')
  })
})

describe('sınıf ve yıl geçişi', () => {
  it('şubeyi koruyarak yükseltir', () => {
    expect(nextClassName('9A')).toBe('10A')
    expect(nextClassName('MESEM 11B')).toBe('MESEM 12B')
    expect(nextEducationYearName('2025-2026')).toBe('2026-2027')
  })

  it('12. sınıfı mezun eder, güncel şubeyi esas alır', () => {
    expect(promotedClass({ className: '12A', grade: 12 }, '12A')).toBeNull()
    expect(promotedClass({ className: '11A', grade: 11 }, '11B')).toEqual({ grade: 12, className: '12B' })
    expect(promotedClass({ className: '11A', grade: 11 }, '12C')).toEqual({ grade: 12, className: '12C' })
  })
})

describe('dekont dosya adı', () => {
  const data = {
    studentName: 'Ali', studentSurname: 'Can', studentClass: '12A', studentNumber: '5', fieldName: 'Bilişim',
    companyName: 'Alfa', month: 10, year: 2025, originalFileName: 'x.PDF', isAdditional: true, additionalIndex: 1,
  }
  it('aynı bilgilerle bile farklı ad üretir ve ek numarası okunur', () => {
    const adlar = new Set(Array.from({ length: 50 }, () => generateDekontFileName(data)))
    expect(adlar.size).toBe(50)
    const ad = Array.from(adlar)[0]
    expect(ad).toMatch(/^ali_can_12a_5_bilisim_alfa_ekim_2025_ek1_[0-9a-f]{12}\.pdf$/)
    expect(parseDekontFileName(ad)).toMatchObject({ isAdditional: true, additionalIndex: 1, year: 2025 })
  })
})

describe('eski kayıt raporu', () => {
  const eski = { ...staj('eski', 'x', '2024-09-10', '2025-06-10', { status: 'COMPLETED', educationYear: { year: '2024-2025' } }), studentId: 's' }
  const yeni = { ...staj('yeni', 'x', '2025-09-10', '2026-06-10'), studentId: 's' }
  const dekont = { stajId: 'yeni', studentId: 's', companyId: 'x', month: 5, year: 2025 }
  const companies = [{ id: 'ilk', name: 'Alfa Otomotiv' }, { id: 'x', name: 'Beta Yazılım' }]
  const odeme = { studentId: 's', companyId: 'ilk', stajId: null, month: 5, year: 2025, companyName: null }

  it('yeni yıla taşınmış dekontu bulur, doğru olanı listelemez', () => {
    expect(checkDekont(dekont, [eski, yeni])).toMatchObject({ type: 'tasinmis', expected: { id: 'eski' } })
    expect(checkDekont(dekont, [yeni])).toMatchObject({ type: 'supheli' })
    expect(checkDekont({ ...dekont, month: 10 }, [eski, yeni])).toBeNull()
  })

  it('ilk işletmeye yazılmış ödemeyi bulur', () => {
    expect(checkPayment(odeme, [eski], companies)).toEqual({ type: 'yanlis', expectedCompanyId: 'x' })
    expect(checkPayment(odeme, [], companies)).toMatchObject({ type: 'supheli' })
    expect(checkPayment({ ...odeme, companyId: 'x' }, [eski], companies)).toBeNull()
  })
})
