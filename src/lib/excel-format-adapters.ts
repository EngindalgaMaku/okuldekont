import { ExcelFormatType } from "./excel-format-detector";

export interface StudentPaymentData {
  studentName: string;
  studentSurname: string;
  studentNo?: string;
  studentTcNo?: string;
  className?: string;
  fieldName?: string;
  companyName: string;
  coordinatorTeacher?: string;
  amount: number;
  devamsizlikDvli?: number;
  devamsizlikDvsiz?: number;
  companyContribution?: number;
  workDays?: number;
  absenceDays?: number;
  rowNumber: number;
  isIncompleteAmount?: boolean; // Tutar eksik olan kayıtlar için işaret
  notes?: string;
}

export interface AdapterResult {
  success: boolean;
  data: StudentPaymentData[];
  errors: string[];
  totalRows: number;
  validRows: number;
}

export abstract class BaseExcelAdapter {
  protected normalizeTurkishText(text: string): string {
    if (!text) return "";

    return text
      .replace(/İ/g, "I")
      .replace(/ı/g, "i")
      .replace(/Ğ/g, "G")
      .replace(/ğ/g, "g")
      .replace(/Ü/g, "U")
      .replace(/ü/g, "u")
      .replace(/Ş/g, "S")
      .replace(/ş/g, "s")
      .replace(/Ö/g, "O")
      .replace(/ö/g, "o")
      .replace(/Ç/g, "C")
      .replace(/ç/g, "c")
      .toLowerCase()
      .trim()
      .replace(/\s+/g, " ");
  }

  protected parseAmount(value: any): number | null {
    if (!value || value === null || value === undefined) return null;

    // Handle [object Object] cases
    if (String(value).includes("[object Object]")) {
      return null;
    }

    // Handle various formats
    const cleanValue = String(value)
      .replace(/[^0-9.,]/g, "") // Keep only numbers, dots and commas
      .replace(/,/g, "."); // Convert commas to dots

    if (!cleanValue) return null;

    const parsed = parseFloat(cleanValue);
    return isNaN(parsed) ? null : parsed;
  }

  abstract processData(
    rawData: any[][],
    headerRow: number,
    columnIndexes: Record<string, number>
  ): AdapterResult;
}

/**
 * E-Okul formatı için adapter
 */
export class EOkulAdapter extends BaseExcelAdapter {
  processData(
    rawData: any[][],
    headerRow: number,
    columnIndexes: Record<string, number>
  ): AdapterResult {
    const dataRows = rawData.slice(headerRow + 1);
    const results: StudentPaymentData[] = [];
    const errors: string[] = [];

    for (let i = 0; i < dataRows.length; i++) {
      const row = dataRows[i];
      const rowNumber = headerRow + i + 2;

      if (!row || !Array.isArray(row)) continue;

      try {
        const tcNo = row[columnIndexes.tcNo]
          ? String(row[columnIndexes.tcNo]).trim().replace(/\*/g, "")
          : "";
        const fullName = row[columnIndexes.studentName]
          ? String(row[columnIndexes.studentName]).trim()
          : "";
        let amount = this.parseAmount(row[columnIndexes.amount]);
        const companyName = row[columnIndexes.companyName]
          ? String(row[columnIndexes.companyName]).trim()
          : "";

        if (!fullName) {
          errors.push(`Satır ${rowNumber}: İsim bilgisi eksik`);
          continue;
        }

        // If still no amount, set to 0 and mark as incomplete
        let isIncompleteAmount = false;
        if (!amount) {
          amount = 0;
          isIncompleteAmount = true;
        }

        // Ad-soyadı ayır
        const nameParts = fullName.split(" ");
        const studentName = nameParts[0];
        const studentSurname = nameParts.slice(1).join(" ");

        results.push({
          studentName,
          studentSurname,
          studentTcNo: tcNo,
          companyName,
          amount,
          rowNumber,
          isIncompleteAmount,
        });
      } catch (error) {
        errors.push(
          `Satır ${rowNumber}: ${
            error instanceof Error ? error.message : "Bilinmeyen hata"
          }`
        );
      }
    }

    return {
      success: errors.length === 0,
      data: results,
      errors,
      totalRows: dataRows.length,
      validRows: results.length,
    };
  }
}

/**
 * Helper to determine whether a string looks like a company name vs student name
 */
export function isLikelyCompanyName(text: string): boolean {
  if (!text) return false;
  const s = text.toLowerCase().trim();
  if (s.length < 3) return false;

  const corporateTerms = [
    "ltd",
    "şti",
    "sti",
    "a.ş",
    "a.s",
    "aş",
    "as.",
    "anonim",
    "şirket",
    "sirket",
    "san.",
    "sanayi",
    "tic.",
    "ticaret",
    "inş.",
    "insaat",
    "inşaat",
    "oto",
    "otomotiv",
    "motor",
    "servis",
    "turizm",
    "otel",
    "hotel",
    "müh.",
    "muhendislik",
    "mühendislik",
    "mimarlık",
    "mimarlik",
    "eczane",
    "hastane",
    "sağlık",
    "saglik",
    "özel eğitim",
    "rehab",
    "gıda",
    "gida",
    "tekstil",
    "kuaför",
    "kuafor",
    "güzellik",
    "guzellik",
    "berber",
    "market",
    "mağaza",
    "magaza",
    "avm",
    "lokanta",
    "restoran",
    "restaurant",
    "cafe",
    "kafe",
    "fırın",
    "firin",
    "pastane",
    "matbaa",
    "reklam",
    "ajans",
    "medya",
    "yazılım",
    "yazilim",
    "lojistik",
    "nakliyat",
    "taşımacılık",
    "tasimacilik",
    "mobilya",
    "dekorasyon",
    "metal",
    "alüminyum",
    "aluminyum",
    "demir",
    "çelik",
    "smmm",
    "ymm",
    "muhasebe",
    "müşavirlik",
    "musavirlik",
    "hukuk",
    "avukat",
    "ortaklığı",
    "ortakligi",
    "koop",
    "kooperatif",
    "belediye",
    "müdürlüğü",
    "mudurlugu",
    "bşb",
    "asb",
    "şb",
    "şube",
  ];

  if (corporateTerms.some((term) => s.includes(term))) {
    return true;
  }

  // Check for company separator characters
  if (s.includes("/") || s.includes("&") || s.includes(" ve ")) {
    return true;
  }

  return false;
}

/**
 * MESEM formatı için adapter
 */
export class MESEMAdapter extends BaseExcelAdapter {
  processData(
    rawData: any[][],
    headerRow: number,
    columnIndexes: Record<string, number>
  ): AdapterResult {
    const dataRows = rawData.slice(headerRow + 1);
    const results: StudentPaymentData[] = [];
    const errors: string[] = [];

    // Determine student and company columns
    let studentCol = columnIndexes.studentName;
    let companyCol = columnIndexes.companyName;

    // Disambiguation for swapped unvanCol vs nameCol (Devlet Katkısı / Bordro listesi)
    if (
      columnIndexes.unvanCol !== undefined &&
      columnIndexes.nameCol !== undefined
    ) {
      let unvanScore = 0;
      let nameScore = 0;
      const sampleSize = Math.min(dataRows.length, 25);

      for (let i = 0; i < sampleSize; i++) {
        const row = dataRows[i];
        if (!row) continue;
        const unvanVal = String(row[columnIndexes.unvanCol] || "").trim();
        const nameVal = String(row[columnIndexes.nameCol] || "").trim();

        if (isLikelyCompanyName(unvanVal)) unvanScore++;
        if (isLikelyCompanyName(nameVal)) nameScore++;
      }

      // If nameCol looks more like company names, swap them!
      if (nameScore > unvanScore) {
        studentCol = columnIndexes.unvanCol;
        companyCol = columnIndexes.nameCol;
      } else {
        studentCol = columnIndexes.nameCol;
        companyCol = columnIndexes.unvanCol;
      }
    } else {
      if (studentCol === undefined && columnIndexes.nameCol !== undefined) {
        studentCol = columnIndexes.nameCol;
      }
      if (studentCol === undefined && columnIndexes.unvanCol !== undefined) {
        studentCol = columnIndexes.unvanCol;
      }
    }

    for (let i = 0; i < dataRows.length; i++) {
      const row = dataRows[i];
      const rowNumber = headerRow + i + 2;

      if (!row || !Array.isArray(row)) continue;

      // Skip summary / total / page info rows
      const rowText = row
        .map((c) => String(c || "").toLowerCase().trim())
        .join(" ");
      if (
        rowText.startsWith("toplam") ||
        rowText.includes(" genel toplam") ||
        rowText.startsWith("sayfa ") ||
        rowText.startsWith("not:")
      ) {
        continue;
      }

      try {
        const studentRaw =
          studentCol !== undefined && row[studentCol]
            ? String(row[studentCol]).trim()
            : "";
        const companyRaw =
          companyCol !== undefined && row[companyCol]
            ? String(row[companyCol]).trim()
            : "";

        // Skip row if both are empty
        if (!studentRaw && !companyRaw) {
          continue;
        }

        // Skip if student name itself is "TOPLAM"
        if (studentRaw.toLowerCase().startsWith("toplam")) {
          continue;
        }

        // Sınıf, No, Alan, Koordinatör Öğretmen
        const className =
          columnIndexes.class !== undefined && row[columnIndexes.class]
            ? String(row[columnIndexes.class]).trim()
            : "";
        const studentNo =
          columnIndexes.studentNo !== undefined && row[columnIndexes.studentNo]
            ? String(row[columnIndexes.studentNo]).trim()
            : "";
        const coordinatorTeacher =
          columnIndexes.coordinatorTeacher !== undefined &&
          row[columnIndexes.coordinatorTeacher]
            ? String(row[columnIndexes.coordinatorTeacher]).trim()
            : "";
        const fieldName =
          columnIndexes.department !== undefined &&
          row[columnIndexes.department]
            ? String(row[columnIndexes.department]).trim()
            : "";

        // TC Kimlik No
        let studentTcNo = "";
        if (columnIndexes.tcNo !== undefined && row[columnIndexes.tcNo]) {
          const rawTc = String(row[columnIndexes.tcNo])
            .trim()
            .replace(/\*/g, "");
          if (rawTc.length === 11) {
            studentTcNo = rawTc;
          }
        }

        // Gün ve Devamsızlık
        const workDays =
          columnIndexes.workDays !== undefined && row[columnIndexes.workDays]
            ? parseInt(
                String(row[columnIndexes.workDays]).replace(/[^0-9]/g, ""),
                10
              ) || undefined
            : undefined;

        const absenceDays =
          columnIndexes.absenceDays !== undefined &&
          row[columnIndexes.absenceDays]
            ? parseInt(
                String(row[columnIndexes.absenceDays]).replace(/[^0-9]/g, ""),
                10
              ) || 0
            : 0;

        const devamsizlikDvli =
          columnIndexes.devamsizlikDvli !== undefined &&
          row[columnIndexes.devamsizlikDvli]
            ? parseInt(
                String(row[columnIndexes.devamsizlikDvli]).replace(/[^0-9]/g, ""),
                10
              ) || 0
            : 0;

        const devamsizlikDvsiz =
          columnIndexes.devamsizlikDvsiz !== undefined &&
          row[columnIndexes.devamsizlikDvsiz]
            ? parseInt(
                String(row[columnIndexes.devamsizlikDvsiz]).replace(
                  /[^0-9]/g,
                  ""
                ),
                10
              ) || absenceDays
            : absenceDays;

        // Tutarlar
        let amount = 0;
        let companyContribution = 0;

        if (columnIndexes.studentSalary !== undefined) {
          const studentSalary = this.parseAmount(
            row[columnIndexes.studentSalary]
          );
          if (studentSalary) amount = studentSalary;
        }

        if (columnIndexes.companyContribution !== undefined) {
          const contribution = this.parseAmount(
            row[columnIndexes.companyContribution]
          );
          if (contribution) companyContribution = contribution;
        }

        // Eğer öğrenci maaşı yoksa devlet katkısını kullan
        if (!amount && companyContribution) {
          amount = companyContribution;
        }

        let isIncompleteAmount = false;
        if (!amount) {
          amount = 0;
          isIncompleteAmount = true;
        }

        if (!studentRaw) {
          errors.push(`Satır ${rowNumber}: Öğrenci adı eksik`);
          continue;
        }

        // Ad-soyadı ayır
        const nameParts = studentRaw.split(/\s+/);
        const studentSurname =
          nameParts.length > 1 ? nameParts.pop() || "" : "";
        const studentName = nameParts.join(" ") || studentSurname;

        results.push({
          studentName,
          studentSurname,
          studentNo,
          studentTcNo,
          className,
          fieldName,
          companyName: companyRaw,
          coordinatorTeacher,
          amount,
          devamsizlikDvli,
          devamsizlikDvsiz,
          companyContribution,
          workDays,
          absenceDays,
          rowNumber,
          isIncompleteAmount,
        });
      } catch (error) {
        errors.push(
          `Satır ${rowNumber}: ${
            error instanceof Error ? error.message : "Bilinmeyen hata"
          }`
        );
      }
    }

    return {
      success: errors.length < results.length,
      data: results,
      errors,
      totalRows: dataRows.length,
      validRows: results.length,
    };
  }
}

/**
 * Format adapter factory
 */
export class ExcelAdapterFactory {
  static createAdapter(formatType: ExcelFormatType): BaseExcelAdapter {
    switch (formatType) {
      case ExcelFormatType.EOKUL:
        return new EOkulAdapter();
      case ExcelFormatType.MESEM:
        return new MESEMAdapter();
      default:
        throw new Error(`Desteklenmeyen format tipi: ${formatType}`);
    }
  }
}

/**
 * MESEM formatı için gelişmiş sütun algılama
 * Çok satırlı başlıkları (parentRow + headerRow) ve alternatif başlık isimlerini destekler
 */
export function enhanceMESEMColumnDetection(
  headerRow: any[],
  parentRow?: any[]
): Record<string, number> {
  const columnIndexes: Record<string, number> = {};
  const maxLen = Math.max(headerRow?.length || 0, parentRow?.length || 0);

  for (let index = 0; index < maxLen; index++) {
    const parent =
      parentRow && parentRow[index] ? String(parentRow[index]).trim() : "";
    const child =
      headerRow && headerRow[index] ? String(headerRow[index]).trim() : "";
    const combined = `${parent} ${child}`
      .toLowerCase()
      .replace(/\n/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (!combined) continue;

    // Sınıf
    if (combined === "sınıf" || combined.includes("sınıf")) {
      columnIndexes.class = index;
    }

    // Öğrenci No
    if (
      combined === "no" ||
      combined.includes("öğrenci no") ||
      combined.includes("ogrenci no")
    ) {
      columnIndexes.studentNo = index;
    }

    // Bölüm/Alan
    if (combined.includes("bölüm") || combined.includes("alan")) {
      columnIndexes.department = index;
    }

    // Koordinatör Öğretmen
    if (combined.includes("koordinatör") && combined.includes("öğretmen")) {
      columnIndexes.coordinatorTeacher = index;
    }

    // TC Kimlik No
    if (
      combined.includes("tc") ||
      combined.includes("t.c.") ||
      combined.includes("kimlik no")
    ) {
      columnIndexes.tcNo = index;
    }

    // Çalışan Sayısı
    if (
      combined.includes("çalışan sayısı") ||
      combined.includes("calisan sayisi")
    ) {
      columnIndexes.employeeCount = index;
    }

    // Ödeme Yapılan Gün Sayısı / Gün Sayısı / İş Günü
    if (
      combined.includes("gün sayısı") ||
      combined.includes("gun sayisi") ||
      combined.includes("ödeme yapılan gün")
    ) {
      columnIndexes.workDays = index;
    }

    // Devamsızlık - Dvlı / Dvsız
    if (combined === "dvlı" || combined.includes("dvlı")) {
      columnIndexes.devamsizlikDvli = index;
    }
    if (combined === "dvsız" || combined.includes("dvsız")) {
      columnIndexes.devamsizlikDvsiz = index;
    }
    if (
      combined.includes("devamsızlık sayısı") ||
      combined.includes("devamsizlik sayisi")
    ) {
      columnIndexes.absenceDays = index;
    }

    // Öğrenci Maaş Tutarı
    if (
      (combined.includes("maaş") &&
        (combined.includes("tutar") ||
          combined.includes("öğrenci") ||
          combined.includes("ogrenci"))) ||
      combined.includes("öğrencinin alacağı maaş")
    ) {
      columnIndexes.studentSalary = index;
    }

    // Devlet Katkısı Tutarı
    if (
      (combined.includes("devlet") && combined.includes("katkı")) ||
      combined.includes("işletmeye ödenecek devlet katkısı") ||
      combined.includes("devlet katkısı tutarı")
    ) {
      columnIndexes.companyContribution = index;
    }

    // Adı / Unvanı ve Adı Soyadı (Devlet Katkısı şablonu)
    if (combined.includes("unvan") || combined.includes("ünvan")) {
      columnIndexes.unvanCol = index;
    }
    if (combined.includes("adı soyadı") || combined.includes("ad soyad")) {
      columnIndexes.nameCol = index;
    }

    // Geleneksel format başlıkları
    if (
      combined.includes("işletmenin adı") ||
      combined.includes("işletme adı")
    ) {
      columnIndexes.companyName = index;
    }
    if (
      (combined.includes("öğrencinin adı") ||
        combined.includes("öğrenci adı soyadı")) &&
      !combined.includes("maaş")
    ) {
      columnIndexes.studentName = index;
    }
  }

  // Fallback eşleştirmeler
  if (
    columnIndexes.studentName === undefined &&
    columnIndexes.nameCol !== undefined &&
    columnIndexes.unvanCol === undefined
  ) {
    columnIndexes.studentName = columnIndexes.nameCol;
  }
  if (
    columnIndexes.companyName === undefined &&
    columnIndexes.unvanCol !== undefined &&
    columnIndexes.nameCol === undefined
  ) {
    columnIndexes.companyName = columnIndexes.unvanCol;
  }

  return columnIndexes;
}
