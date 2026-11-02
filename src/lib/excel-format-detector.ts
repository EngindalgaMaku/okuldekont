// Excel Format Detector - Otomatik format algılama sistemi
import * as XLSX from "xlsx";

export enum ExcelFormatType {
  EOKUL = "EOKUL",
  MESEM = "MESEM",
  UNKNOWN = "UNKNOWN",
}

export interface FormatDetectionResult {
  type: ExcelFormatType;
  confidence: number;
  reason: string;
  headerRow: number;
  detectedColumns: Record<string, number>;
}

export class ExcelFormatDetector {
  /**
   * Excel dosyasının formatını otomatik olarak algılar
   */
  static detectFormat(
    workbook: XLSX.WorkBook,
    forceFormat?: ExcelFormatType
  ): FormatDetectionResult {
    const worksheet = workbook.Sheets[workbook.SheetNames[0]];
    const rawData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

    // Header satırını bul
    const headerAnalysis = this.findHeaderRow(rawData);

    if (headerAnalysis.headerRow === -1) {
      return {
        type: ExcelFormatType.UNKNOWN,
        confidence: 0,
        reason: "Header satırı bulunamadı",
        headerRow: -1,
        detectedColumns: {},
      };
    }

    const headerRow = rawData[headerAnalysis.headerRow] as any[];

    // If a format is forced, use it directly
    if (forceFormat && forceFormat !== ExcelFormatType.UNKNOWN) {
      const scoreFn =
        forceFormat === ExcelFormatType.EOKUL
          ? this.scoreEOkulFormat
          : this.scoreMESEMFormat;
      const scoreResult = scoreFn.call(
        this,
        headerRow,
        rawData,
        headerAnalysis.headerRow
      );
      return {
        type: forceFormat,
        confidence: 1,
        reason: `Manuel format seçimi: ${forceFormat}`,
        headerRow: headerAnalysis.headerRow,
        detectedColumns: scoreResult.columnIndexes,
      };
    }

    // Format-specific pattern matching
    const eOkulScore = this.scoreEOkulFormat(
      headerRow,
      rawData,
      headerAnalysis.headerRow
    );
    const mesemScore = this.scoreMESEMFormat(
      headerRow,
      rawData,
      headerAnalysis.headerRow
    );

    if (mesemScore.score > eOkulScore.score && mesemScore.score >= 0.7) {
      return {
        type: ExcelFormatType.MESEM,
        confidence: mesemScore.score,
        reason: `MESEM formatı algılandı: ${mesemScore.matchedFields.join(
          ", "
        )}`,
        headerRow: headerAnalysis.headerRow,
        detectedColumns: mesemScore.columnIndexes,
      };
    } else if (eOkulScore.score >= 0.7) {
      return {
        type: ExcelFormatType.EOKUL,
        confidence: eOkulScore.score,
        reason: `E-Okul formatı algılandı: ${eOkulScore.matchedFields.join(
          ", "
        )}`,
        headerRow: headerAnalysis.headerRow,
        detectedColumns: eOkulScore.columnIndexes,
      };
    } else {
      return {
        type: ExcelFormatType.UNKNOWN,
        confidence: Math.max(eOkulScore.score, mesemScore.score),
        reason: `Bilinmeyen format (E-Okul: ${eOkulScore.score.toFixed(
          2
        )}, MESEM: ${mesemScore.score.toFixed(2)})`,
        headerRow: headerAnalysis.headerRow,
        detectedColumns: {},
      };
    }
  }

  /**
   * Header satırını bulur
   */
  private static findHeaderRow(rawData: any[]): { headerRow: number } {
    for (let i = 0; i < Math.min(20, rawData.length); i++) {
      const row = rawData[i] as any[];
      if (row && Array.isArray(row)) {
        // Convert row to normalized strings for better matching
        const normalizedRow = row.map((cell) =>
          cell ? String(cell).toLowerCase().replace(/\n/g, " ").trim() : ""
        );
        const rowStr = normalizedRow.join(" ");

        // MESEM Bordro / Devlet Katkısı pattern (Öğrenci Maaş Tutarları ve Devlet Katkısı tablosu)
        const hasMesemBordroKeywords =
          (rowStr.includes("maaş tutarı") ||
            rowStr.includes("alacağı maaş") ||
            rowStr.includes("devlet katkısı")) &&
          (rowStr.includes("unvan") ||
            rowStr.includes("adı soyadı") ||
            rowStr.includes("gün sayısı") ||
            rowStr.includes("devamsızlık"));

        if (hasMesemBordroKeywords) {
          return { headerRow: i };
        }

        // Standart MESEM pattern - more specific matching
        const hasClass = normalizedRow.some((cell) => cell.includes("sınıf"));
        const hasName = normalizedRow.some((cell) =>
          cell.includes("adı soyadı")
        );
        const hasTeacher = normalizedRow.some((cell) =>
          cell.includes("koordinatör öğretmen")
        );
        const hasSalary = normalizedRow.some(
          (cell) => cell.includes("öğrencinin") && cell.includes("maaş")
        );

        if (hasClass && hasName && hasTeacher) {
          return { headerRow: i };
        }

        // Alternative MESEM pattern
        if (
          hasSalary &&
          normalizedRow.some((cell) => cell.includes("işletmenin adı"))
        ) {
          return { headerRow: i };
        }

        // E-Okul pattern
        if (rowStr.includes("tc kimlik") && rowStr.includes("adı soyadı")) {
          return { headerRow: i };
        }
      }
    }

    return { headerRow: -1 };
  }

  /**
   * E-Okul format uyumluluğunu skorlar
   */
  private static scoreEOkulFormat(
    headerRow: any[],
    rawData?: any[],
    headerRowIndex: number = 0
  ): {
    score: number;
    matchedFields: string[];
    columnIndexes: Record<string, number>;
  } {
    // Üst satırlarda veya başlıkta MESEM / Devlet Katkısı / Devamsızlık ibareleri varsa kesinlikle E-Okul değildir
    const topRowsText = rawData
      ? rawData
          .slice(0, Math.min(headerRowIndex + 1, 10))
          .map((r) => (Array.isArray(r) ? r.join(" ") : ""))
          .join(" ")
          .toLowerCase()
      : "";

    const headerStr = headerRow
      .map((c) => (c ? String(c).toLowerCase().replace(/\n/g, " ") : ""))
      .join(" ");

    if (
      topRowsText.includes("mesem") ||
      topRowsText.includes("devlet katkısı") ||
      headerStr.includes("devlet katkısı") ||
      headerStr.includes("devamsızlık sayısı") ||
      headerStr.includes("gün sayısı")
    ) {
      return { score: 0, matchedFields: [], columnIndexes: {} };
    }

    const requiredFields = [
      { key: "tcNo", patterns: ["tc kimlik"], weight: 0.4 },
      { key: "studentName", patterns: ["adı soyadı"], weight: 0.3 },
      { key: "amount", patterns: ["maaş tutarı"], weight: 0.2 },
      { key: "companyName", patterns: ["adı", "unvanı"], weight: 0.1 },
    ];

    return this.scoreFormat(headerRow, requiredFields);
  }

  /**
   * MESEM format uyumluluğunu skorlar (Hem standart MESEM hem Bordro formatı)
   */
  private static scoreMESEMFormat(
    headerRow: any[],
    rawData?: any[],
    headerRowIndex: number = 0
  ): {
    score: number;
    matchedFields: string[];
    columnIndexes: Record<string, number>;
  } {
    // 1. Standart MESEM formatı kontrolü
    const standardRequiredFields = [
      { key: "class", patterns: ["sınıf"], weight: 0.15 },
      { key: "studentNo", patterns: ["öğrenci no", "okul no"], weight: 0.15 },
      { key: "studentName", patterns: ["adı soyadı"], weight: 0.25 },
      {
        key: "coordinatorTeacher",
        patterns: ["koordinatör öğretmen", "koordinatör"],
        weight: 0.15,
      },
      { key: "companyName", patterns: ["işletmenin adı", "işletme adı"], weight: 0.15 },
      {
        key: "studentSalary",
        patterns: ["öğrencinin maaş tutarı", "öğrenci maaş", "alacağı maaş tutarı"],
        weight: 0.1,
      },
      {
        key: "companyContribution",
        patterns: ["işletmenin devlet katkısı", "devlet katkısı"],
        weight: 0.05,
      },
    ];

    const standardScore = this.scoreFormat(headerRow, standardRequiredFields);
    if (standardScore.score >= 0.7) {
      return standardScore;
    }

    // 2. MESEM Bordro / Devlet Katkısı Listesi Formatı (Müdür yardımcısının hazırladığı şablon)
    const topRowsText = rawData
      ? rawData
          .slice(0, Math.min(headerRowIndex + 1, 10))
          .map((r) => (Array.isArray(r) ? r.join(" ") : ""))
          .join(" ")
          .toLowerCase()
      : "";

    // Üst satır (merged header, örn: Row 4: İŞLETMENİN / ÖĞRENCİNİN / Devlet Katkısı)
    const parentRow =
      headerRowIndex > 0 && rawData
        ? (rawData[headerRowIndex - 1] as any[])
        : [];

    const combinedHeader: string[] = [];
    const maxCols = Math.max(headerRow.length, parentRow?.length || 0);

    for (let c = 0; c < maxCols; c++) {
      const h = headerRow[c]
        ? String(headerRow[c]).replace(/\n/g, " ").trim()
        : "";
      const p =
        parentRow && parentRow[c]
          ? String(parentRow[c]).replace(/\n/g, " ").trim()
          : "";
      combinedHeader.push([p, h].filter(Boolean).join(" "));
    }

    const combinedHeaderStr = combinedHeader.join(" ").toLowerCase();

    const isMesemBordroKeywords =
      topRowsText.includes("mesem") ||
      topRowsText.includes("devlet katkısı") ||
      topRowsText.includes("maaş tutarları") ||
      combinedHeaderStr.includes("gün sayısı") ||
      combinedHeaderStr.includes("devamsızlık sayısı") ||
      combinedHeaderStr.includes("devlet katkısı") ||
      combinedHeaderStr.includes("alacağı maaş");

    if (isMesemBordroKeywords) {
      const bordroColumnIndexes: Record<string, number> = {};
      const bordroMatchedFields: string[] = ["mesem_bordro"];

      combinedHeader.forEach((hdr, idx) => {
        const lower = hdr.toLowerCase();

        // Unvan / Şirket veya Öğrenci sütunu (Adı / Unvanı)
        if (lower.includes("unvan") || lower.includes("adı / unvanı")) {
          bordroColumnIndexes.unvanCol = idx;
          bordroMatchedFields.push("unvanCol");
        }

        // Adı Soyadı sütunu
        if (lower.includes("adı soyadı") || lower.includes("ad soyad")) {
          bordroColumnIndexes.nameCol = idx;
          bordroMatchedFields.push("nameCol");
        }

        // TC Kimlik No
        if (lower.includes("tc kimlik") || lower.includes("t.c.")) {
          bordroColumnIndexes.tcNo = idx;
          bordroMatchedFields.push("tcNo");
        }

        // Maaş Tutarı
        if (
          lower.includes("maaş") &&
          (lower.includes("tutar") || lower.includes("alacağı"))
        ) {
          bordroColumnIndexes.studentSalary = idx;
          bordroMatchedFields.push("studentSalary");
        }

        // Devlet Katkısı Tutarı
        if (lower.includes("devlet") && lower.includes("katkı")) {
          bordroColumnIndexes.companyContribution = idx;
          bordroMatchedFields.push("companyContribution");
        }

        // Ödeme Yapılan Gün Sayısı
        if (lower.includes("gün") && lower.includes("sayı")) {
          bordroColumnIndexes.workDays = idx;
          bordroMatchedFields.push("workDays");
        }

        // Devamsızlık Sayısı
        if (lower.includes("devamsızlık") && lower.includes("sayı")) {
          bordroColumnIndexes.absenceDays = idx;
          bordroMatchedFields.push("absenceDays");
        }

        // Çalışan Sayısı
        if (lower.includes("çalışan") && lower.includes("sayı")) {
          bordroColumnIndexes.employeeCount = idx;
          bordroMatchedFields.push("employeeCount");
        }
      });

      // Bordro şablonunda en azından bir isim sütunu ve bir maaş/katkı sütunu varsa tam puan
      if (
        (bordroColumnIndexes.unvanCol !== undefined ||
          bordroColumnIndexes.nameCol !== undefined) &&
        (bordroColumnIndexes.studentSalary !== undefined ||
          bordroColumnIndexes.companyContribution !== undefined)
      ) {
        return {
          score: 1.0,
          matchedFields: bordroMatchedFields,
          columnIndexes: {
            ...standardScore.columnIndexes,
            ...bordroColumnIndexes,
          },
        };
      }
    }

    return standardScore;
  }

  /**
   * Generic format scoring
   */
  private static scoreFormat(
    headerRow: any[],
    requiredFields: Array<{ key: string; patterns: string[]; weight: number }>
  ): {
    score: number;
    matchedFields: string[];
    columnIndexes: Record<string, number>;
  } {
    let totalScore = 0;
    const matchedFields: string[] = [];
    const columnIndexes: Record<string, number> = {};

    headerRow.forEach((header, index) => {
      if (header) {
        const headerStr = String(header)
          .toLowerCase()
          .replace(/\n/g, " ")
          .trim();

        for (const field of requiredFields) {
          const isMatch = field.patterns.some((pattern) =>
            headerStr.includes(pattern.toLowerCase())
          );

          if (isMatch && !columnIndexes[field.key]) {
            totalScore += field.weight;
            matchedFields.push(field.key);
            columnIndexes[field.key] = index;
          }
        }
      }
    });

    return { score: totalScore, matchedFields, columnIndexes };
  }

  /**
   * Format bilgilerini detaylı açıklama ile döner
   */
  static getFormatDescription(type: ExcelFormatType): {
    name: string;
    description: string;
    requiredColumns: string[];
    example: string;
  } {
    switch (type) {
      case ExcelFormatType.EOKUL:
        return {
          name: "E-Okul Formatı",
          description:
            "Resmi E-Okul sisteminden alınan standart ödeme listesi formatı",
          requiredColumns: ["TC Kimlik No", "Adı Soyadı", "Maaş Tutarı"],
          example: "Geleneksel ödeme listesi Excel dosyaları",
        };

      case ExcelFormatType.MESEM:
        return {
          name: "MESEM Formatı",
          description:
            "MESEM öğrencileri için standart liste veya Aylık Maaş ve Devlet Katkısı Bordrosu",
          requiredColumns: [
            "Öğrenci Adı / Unvanı",
            "İşletme Adı",
            "Maaş Tutarı veya Devlet Katkısı Tutarı",
          ],
          example:
            "Standart MESEM listeleri veya 'Öğrenci Maaş ve Devlet Katkısı Tutarları' bordro şablonları",
        };

      case ExcelFormatType.UNKNOWN:
      default:
        return {
          name: "Bilinmeyen Format",
          description: "Format algılanamadı, manuel format seçimi gerekli",
          requiredColumns: [],
          example: "Desteklenen formatlardan biri değil",
        };
    }
  }
}
