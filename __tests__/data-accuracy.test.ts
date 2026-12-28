/**
 * @jest-environment node
 */
import { classKey, nextClassName, nextEducationYear, parseClassName } from '@/lib/class-name'
import {
  companyNamesMatch,
  findCompanyByName,
  findStajForPayment,
  matchStudent,
  personNamesMatch,
} from '@/lib/payment-matching'
import { educationYearOfMonth, pickStajForMonth, stajCoversMonth } from '@/lib/staj-period'
import { generateDekontFileName, parseDekontFileName } from '@/utils/dekontNaming'

const oldStaj = { id: 'old', startDate: '2024-09-09', endDate: '2025-06-20', status: 'COMPLETED' }
const newStaj = { id: 'new', startDate: '2025-09-08', endDate: '2026-06-19', status: 'ACTIVE' }

describe('dekontun ait olduğu staj', () => {
  it('staj ayı kapsıyorsa seçilen staj değişmez', () => {
    expect(pickStajForMonth(oldStaj, [newStaj], 3, 2025).id).toBe('old')
  })
  it('seçilen staj ayı kapsamıyorsa kapsayan staj seçilir', () => {
    expect(pickStajForMonth(oldStaj, [newStaj], 10, 2025).id).toBe('new')
  })
  it('hiçbiri kapsamıyorsa seçilen staj kalır', () => {
    expect(pickStajForMonth(oldStaj, [newStaj], 8, 2025).id).toBe('old')
  })
  it('fesihten sonraki ay kapsam dışıdır', () => {
    const fesih = { ...newStaj, status: 'TERMINATED', terminationDate: '2025-11-10' }
    expect(stajCoversMonth(fesih, 11, 2025)).toBe(true)
    expect(stajCoversMonth(fesih, 12, 2025)).toBe(false)
  })
  it('ayın eğitim yılını bulur', () => {
    expect(educationYearOfMonth(9, 2025)).toBe('2025-2026')
    expect(educationYearOfMonth(6, 2026)).toBe('2025-2026')
  })
})

describe('ödeme satırı eşleştirme', () => {
  const s = (id: string, name: string, surname: string, extra = {}) => ({
    id, name, surname, tcNo: null, number: null, className: '12A', ...extra,
  })
  const row = (studentName: string, studentSurname: string, extra = {}) => ({
    studentName, studentSurname, ...extra,
  })

  it('TC numarası ad ve numaradan önce gelir', () => {
    const list = [
      s('1', 'Ali', 'Kaya', { number: '10', tcNo: '11111111111' }),
      s('2', 'Ali', 'Kaya', { number: '20', tcNo: '22222222222' }),
    ]
    expect(matchStudent(row('ALİ', 'KAYA', { studentNo: '10', studentTcNo: '22222222222' }), list).match?.id).toBe('2')
  })
  it('okul numarası tek başına eşleştirmez', () => {
    const list = [s('1', 'Veli', 'Demir', { number: '10' })]
    expect(matchStudent(row('Ayşe', 'Çelik', { studentNo: '10' }), list).error).toContain('bulunamadı')
  })
  it('aynı numaralı iki öğrenciden adı uyanı seçer', () => {
    const list = [s('1', 'Veli', 'Demir', { number: '10' }), s('2', 'Ayşe', 'Çelik', { number: '10' })]
    expect(matchStudent(row('AYŞE', 'ÇELİK', { studentNo: '10' }), list).match?.id).toBe('2')
  })
  it('adaş öğrencilerde karar vermez, sınıf ayırt ediyorsa seçer', () => {
    const list = [s('1', 'Ali', 'Kaya'), s('2', 'Ali', 'Kaya', { className: '11B' })]
    expect(matchStudent(row('Ali', 'Kaya'), list).error).toContain('2 öğrenci')
    expect(matchStudent(row('Ali', 'Kaya', { className: '11-B' }), list).match?.id).toBe('2')
  })
  it('TC numarası farklı olan adaşı seçmez', () => {
    const list = [s('1', 'Ali', 'Kaya', { tcNo: '11111111111' })]
    expect(matchStudent(row('Ali', 'Kaya', { studentTcNo: '33333333333' }), list).error).toBeDefined()
  })
  it('ad kısaltması başka öğrenciye bağlanmaz', () => {
    expect(personNamesMatch('Can Kaya', 'Canan Kaya')).toBe(false)
    expect(personNamesMatch('Mehmet Kaya', 'Mehmet Ali Kaya')).toBe(true)
  })

  const staj = (id: string, companyId: string, name: string, startDate: string, endDate: string, extra = {}) => ({
    id, companyId, company: { name }, startDate, endDate, status: 'ACTIVE', ...extra,
  })
  it('güncel stajı değil ödeme ayındaki stajı bulur', () => {
    const list = [
      staj('eski', 'A', 'Yıldız Oto', '2025-09-08', '2026-06-19', { status: 'TERMINATED', terminationDate: '2025-10-15' }),
      staj('yeni', 'B', 'Demir Metal', '2025-11-03', '2026-06-19'),
    ]
    expect(findStajForPayment(list, 9, 2025).staj?.id).toBe('eski')
    expect(findStajForPayment(list, 12, 2025).staj?.id).toBe('yeni')
    expect(findStajForPayment(list, 8, 2025)).toEqual({})
  })
  it('ay içinde işletme değiştiyse Excel adına bakar', () => {
    const list = [
      staj('eski', 'A', 'Yıldız Oto', '2025-09-08', '2026-06-19', { status: 'TERMINATED', terminationDate: '2025-11-05' }),
      staj('yeni', 'B', 'Demir Metal', '2025-11-10', '2026-06-19'),
    ]
    expect(findStajForPayment(list, 11, 2025, 'YILDIZ OTO LTD. ŞTİ.').staj?.id).toBe('eski')
    expect(findStajForPayment(list, 11, 2025, 'Başka Firma').ambiguous).toBe(true)
  })
  it('işletme adı bulunamazsa ilk işletmeye düşmez', () => {
    const list = [{ id: 'A', name: 'Yıldız Oto' }, { id: 'B', name: 'Demir Metal San. Tic. Ltd. Şti.' }]
    expect(findCompanyByName(list, 'Bilinmeyen Firma')).toBeUndefined()
    expect(findCompanyByName(list, '')).toBeUndefined()
    expect(findCompanyByName(list, 'DEMİR METAL LİMİTED ŞİRKETİ')?.id).toBe('B')
    expect(companyNamesMatch('Yıldız Oto', 'Yıldız Tekstil')).toBe(false)
  })
})

describe('sınıf adı', () => {
  it('sınıf ve türü okur', () => {
    expect(parseClassName('MESEM 10A')).toEqual({ grade: 10, gradeType: 'MESEM' })
    expect(parseClassName('Hazırlık')).toEqual({ grade: null, gradeType: 'NORMAL' })
  })
  it('şubeyi koruyarak yükseltir', () => {
    expect(nextClassName('11-A', 12)).toBe('12-A')
    expect(nextClassName('MESEM 10A', 11)).toBe('MESEM 11A')
    expect(nextEducationYear('2025-2026')).toBe('2026-2027')
    expect(nextEducationYear('Yaz')).toBeNull()
    expect(classKey('11 - a')).toBe(classKey('11A'))
  })
})

describe('dekont dosya adı', () => {
  const data = {
    studentName: 'Ali', studentSurname: 'Kaya', studentClass: '12A', studentNumber: '10',
    fieldName: 'Bilişim', companyName: 'Yıldız', month: 3, year: 2025, originalFileName: 'x.PDF',
  }
  it('aynı bilgilerle iki farklı ad üretir', () => {
    const a = generateDekontFileName(data)
    expect(a).toMatch(/^ali_kaya_12a_10_bilisim_yildiz_mart_2025_[0-9a-f]{8}\.pdf$/)
    expect(generateDekontFileName(data)).not.toBe(a)
  })
  it('ek dekont numarası yeni ve eski adlardan okunur', () => {
    const name = generateDekontFileName({ ...data, isAdditional: true, additionalIndex: 2 })
    expect(parseDekontFileName(name)?.additionalIndex).toBe(2)
    expect(parseDekontFileName('ali_kaya_12a_10_bilisim_yildiz_mart_2025_ek1.pdf')?.additionalIndex).toBe(1)
    expect(parseDekontFileName(generateDekontFileName(data))?.isAdditional).toBe(false)
  })
  it('uzun işletme adı dosya adı sınırını aşmaz', () => {
    expect(generateDekontFileName({ ...data, companyName: 'x'.repeat(400) }).length).toBeLessThan(255)
  })
})
