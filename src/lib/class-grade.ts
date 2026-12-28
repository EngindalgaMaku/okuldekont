export const LAST_GRADE = 12

/** "12A" -> 12, "MESEM 10B" -> 10, sayı yoksa null */
export function parseGrade(className: string | null | undefined): number | null {
  const match = /\d+/.exec(className ?? '')
  return match ? parseInt(match[0], 10) : null
}

export function gradeTypeOf(className: string): 'NORMAL' | 'MESEM' {
  return className.toLowerCase().includes('mesem') ? 'MESEM' : 'NORMAL'
}

/** Şubeyi ve yazım biçimini koruyarak sınıfı bir artırır: "9A" -> "10A", "MESEM 11B" -> "MESEM 12B" */
export function nextClassName(className: string): string {
  return className.replace(/\d+/, (n) => String(parseInt(n, 10) + 1))
}

/** "2025-2026" -> "2026-2027"; biçim farklıysa null */
export function nextEducationYearName(year: string): string | null {
  const match = /^\s*(\d{4})(\D+)(\d{4})\s*$/.exec(year)
  return match ? `${Number(match[1]) + 1}${match[2]}${Number(match[3]) + 1}` : null
}

/** Öğrencinin yeni yıldaki sınıfı; mezun olacaksa null */
export function promotedClass(enrollment: { className: string; grade: number }, studentClassName: string) {
  if (enrollment.grade >= LAST_GRADE) return null
  const grade = enrollment.grade + 1
  const current = parseGrade(studentClassName)
  // Öğrenci kartı elle yükseltilmişse o sınıf korunur
  if (current === grade) return { grade, className: studentClassName }
  const source = current === enrollment.grade ? studentClassName : enrollment.className
  return { grade, className: parseGrade(source) === enrollment.grade ? nextClassName(source) : String(grade) }
}
