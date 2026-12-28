/**
 * Ödeme listesindeki satırı öğrenci ve işletmeyle eşleştiren saf fonksiyonlar.
 * İlke: emin olunamayan satır kaydedilmez, nedeni yöneticiye gösterilir.
 */
import { stajCoversMonth, type StajPeriod } from "@/lib/staj-period";
import { classKey } from "@/lib/class-name";

const TURKISH: Record<string, string> = {
  ı: "i", ğ: "g", ü: "u", ş: "s", ö: "o", ç: "c", â: "a", î: "i", û: "u",
};

export function normalizeText(text: string | null | undefined): string {
  return (text ?? "")
    .toLocaleLowerCase("tr-TR")
    .replace(/[ığüşöçâîû]/g, (ch) => TURKISH[ch])
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const compact = (text: string) => text.replace(/\s+/g, "");

/** Maskelenmiş ya da eksik TC numaraları eşleştirmede kullanılmaz. */
export function fullTcNo(value: string | null | undefined): string | null {
  const digits = (value ?? "").replace(/\s+/g, "");
  return /^\d{11}$/.test(digits) ? digits : null;
}

/** Adlar aynı mı, ya da biri diğerinin ikinci adı eksik yazılmış hali mi? */
export function personNamesMatch(a: string, b: string): boolean {
  const first = normalizeText(a);
  const second = normalizeText(b);
  if (!first || !second) return false;
  if (compact(first) === compact(second)) return true;

  const wordsA = first.split(" ");
  const wordsB = second.split(" ");
  const [short, long] =
    wordsA.length <= wordsB.length ? [wordsA, wordsB] : [wordsB, wordsA];
  return short.length >= 2 && short.every((word) => long.includes(word));
}

const COMPANY_NOISE = new Set([
  "ltd", "sti", "limited", "sirketi", "sirket", "anonim", "as", "a", "s", "san",
  "sanayi", "sanayii", "tic", "ticaret", "ve", "ins", "insaat", "pazarlama", "paz",
  "hizmetleri", "hizm", "hiz", "ith", "ihr", "ithalat", "ihracat", "sahis", "subesi",
]);

function companyWords(name: string): string[] {
  const words = normalizeText(name).split(" ").filter(Boolean);
  const meaningful = words.filter((word) => !COMPANY_NOISE.has(word));
  return meaningful.length > 0 ? meaningful : words;
}

/** Şirket türü ekleri (Ltd. Şti. vb.) dışında ad aynıysa ya da biri diğerini içeriyorsa true. */
export function companyNamesMatch(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  const wordsA = companyWords(a ?? "");
  const wordsB = companyWords(b ?? "");
  if (wordsA.length === 0 || wordsB.length === 0) return false;
  if (wordsA.join("") === wordsB.join("")) return true;

  const [short, long] =
    wordsA.length <= wordsB.length ? [wordsA, wordsB] : [wordsB, wordsA];
  return short.join("").length >= 4 && short.every((w) => long.includes(w));
}

export interface PaymentRow {
  studentName: string;
  studentSurname: string;
  studentNo?: string;
  studentTcNo?: string;
  className?: string;
  companyName?: string;
}

export interface StudentCandidate {
  id: string;
  name: string;
  surname: string;
  tcNo: string | null;
  number: string | null;
  className: string;
}

export type MatchResult<T> =
  | { match: T; error?: undefined }
  | { match?: undefined; error: string };

/**
 * Sıra: tam TC numarası, okul numarası + ad, ad + soyad.
 * Okul numarası alanlar arasında tekrar edebildiği için tek başına yeterli sayılmaz.
 */
export function matchStudent<T extends StudentCandidate>(
  row: PaymentRow,
  students: T[]
): MatchResult<T> {
  const rowName = `${row.studentName} ${row.studentSurname}`.trim();
  const fullName = (s: T) => `${s.name} ${s.surname}`;
  const rowTc = fullTcNo(row.studentTcNo);

  if (rowTc) {
    const byTc = students.filter((s) => fullTcNo(s.tcNo) === rowTc);
    if (byTc.length === 1) return { match: byTc[0] };
    if (byTc.length > 1) {
      return { error: `Aynı TC numarası birden fazla öğrencide kayıtlı (${rowName})` };
    }
  }

  // TC'si listedekinden farklı olan öğrenci, adı aynı olsa da başka biridir
  const possible = rowTc
    ? students.filter((s) => !fullTcNo(s.tcNo))
    : students;

  const sameName = possible.filter((s) => personNamesMatch(rowName, fullName(s)));
  const rowNo = row.studentNo?.trim();
  if (rowNo) {
    const byNumber = sameName.filter((s) => s.number?.trim() === rowNo);
    if (byNumber.length === 1) return { match: byNumber[0] };
  }

  const exact = sameName.filter(
    (s) => compact(normalizeText(rowName)) === compact(normalizeText(fullName(s)))
  );
  let candidates = exact.length > 0 ? exact : sameName;
  if (candidates.length > 1 && row.className) {
    const sameClass = candidates.filter(
      (s) => classKey(s.className) === classKey(row.className!)
    );
    if (sameClass.length > 0) candidates = sameClass;
  }

  if (candidates.length === 1) return { match: candidates[0] };
  if (candidates.length > 1) {
    return {
      error: `Bu ada uyan ${candidates.length} öğrenci var, hangisi olduğu belirlenemedi (${rowName})`,
    };
  }
  return { error: `Öğrenci bulunamadı (${rowName})` };
}

export interface StajCandidate extends StajPeriod {
  companyId: string;
  company: { name: string };
}

/** Öğrencinin ödeme ayındaki stajını bulur; ayda birden fazla işletme varsa Excel'deki ada bakar. */
export function findStajForPayment<T extends StajCandidate>(
  stajlar: T[],
  month: number,
  year: number,
  excelCompanyName?: string
): { staj?: T; ambiguous?: boolean } {
  const covering = stajlar
    .filter((s) => s.status !== "CANCELLED" && stajCoversMonth(s, month, year))
    .sort(
      (a, b) =>
        Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE") ||
        new Date(b.startDate).getTime() - new Date(a.startDate).getTime()
    );
  if (covering.length === 0) return {};

  const companies = new Set(covering.map((s) => s.companyId));
  if (companies.size === 1) return { staj: covering[0] };

  const named = covering.filter((s) =>
    companyNamesMatch(excelCompanyName, s.company.name)
  );
  if (new Set(named.map((s) => s.companyId)).size === 1) {
    return { staj: named[0] };
  }
  return { ambiguous: true };
}

/** Ada göre işletme: önce birebir, sonra benzer ad. Birden fazla aday varsa eşleşme yok. */
export function findCompanyByName<T extends { name: string }>(
  companies: T[],
  name?: string
): T | undefined {
  if (!name) return undefined;
  const key = companyWords(name).join("");
  const exact = companies.filter((c) => companyWords(c.name).join("") === key);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return undefined;
  const similar = companies.filter((c) => companyNamesMatch(c.name, name));
  return similar.length === 1 ? similar[0] : undefined;
}
