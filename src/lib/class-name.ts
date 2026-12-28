export type GradeTypeValue = "NORMAL" | "MESEM";

export interface ParsedClassName {
  /** Sınıf adında sayı yoksa null */
  grade: number | null;
  gradeType: GradeTypeValue;
}

/** "12F" → 12 NORMAL, "MESEM 10A" → 10 MESEM */
export function parseClassName(className: string): ParsedClassName {
  const match = className.match(/\d+/);
  return {
    grade: match ? parseInt(match[0], 10) : null,
    gradeType: /mesem/i.test(className) ? "MESEM" : "NORMAL",
  };
}

/** Şubeyi ve yazım biçimini koruyarak sınıfı bir artırır: "MESEM 10A" → "MESEM 11A" */
export function nextClassName(className: string, nextGrade: number): string {
  return /\d+/.test(className)
    ? className.replace(/\d+/, String(nextGrade))
    : `${nextGrade} ${className}`.trim();
}

/** "2025-2026" → "2026-2027"; biçim farklıysa null */
export function nextEducationYear(year: string): string | null {
  const match = year.match(/^(\d{4})\s*[-/]\s*(\d{4})$/);
  if (!match) return null;
  return `${Number(match[1]) + 1}-${Number(match[2]) + 1}`;
}

/** Sınıf adlarını boşluk, tire ve büyük-küçük harf farkı olmadan karşılaştırmak için */
export function classKey(name: string): string {
  return name.toLocaleUpperCase("tr-TR").replace(/[\s\-/.]+/g, "");
}
