import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import * as XLSX from "xlsx";
import { v4 as uuidv4 } from "uuid";
import {
  ExcelFormatDetector,
  ExcelFormatType,
} from "@/lib/excel-format-detector";
import {
  ExcelAdapterFactory,
  enhanceMESEMColumnDetection,
} from "@/lib/excel-format-adapters";

// Enhanced Turkish character normalization function
function normalizeTurkishText(text: string): string {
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

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file") as File;
    const monthOverride = formData.get("month")
      ? parseInt(formData.get("month") as string)
      : null;
    const yearOverride = formData.get("year")
      ? parseInt(formData.get("year") as string)
      : null;
    const forceFormat = formData.get("format") as ExcelFormatType | null;

    if (!file) {
      return NextResponse.json(
        { success: false, message: "Dosya yüklenmedi" },
        { status: 400 }
      );
    }

    if (!monthOverride || !yearOverride) {
      return NextResponse.json(
        { success: false, message: "Dönem bilgisi (ay ve yıl) seçilmelidir" },
        { status: 400 }
      );
    }

    const importBatch = uuidv4();

    const buffer = Buffer.from(await file.arrayBuffer());
    const workbook = XLSX.read(buffer, {
      type: "buffer",
      cellNF: true,
      raw: false,
    });
    const rawData = XLSX.utils.sheet_to_json(
      workbook.Sheets[workbook.SheetNames[0]],
      { header: 1 }
    );

    // Format detection
    const formatDetection = ExcelFormatDetector.detectFormat(
      workbook,
      forceFormat ?? undefined
    );

    if (formatDetection.type === ExcelFormatType.UNKNOWN) {
      console.error(
        "❌ Format detection failed. Reason:",
        formatDetection.reason
      );
      return NextResponse.json(
        {
          error: "Excel formatı algılanamadı",
          details: formatDetection.reason,
          supportedFormats: [
            ExcelFormatDetector.getFormatDescription(ExcelFormatType.EOKUL),
            ExcelFormatDetector.getFormatDescription(ExcelFormatType.MESEM),
          ],
        },
        { status: 400 }
      );
    }

    // Get format-specific column detection
    let columnIndexes = formatDetection.detectedColumns;
    let headerRow = formatDetection.headerRow;

    // Enhanced MESEM column detection with parent row support
    if (formatDetection.type === ExcelFormatType.MESEM) {
      if (headerRow >= 0 && rawData[headerRow]) {
        const parentRow =
          headerRow > 0 ? (rawData[headerRow - 1] as any[]) : undefined;
        const enhancedCols = enhanceMESEMColumnDetection(
          rawData[headerRow] as any[],
          parentRow
        );
        columnIndexes = { ...columnIndexes, ...enhancedCols };
      }
    }

    // Create appropriate adapter
    const adapter = ExcelAdapterFactory.createAdapter(formatDetection.type);
    const adapterResult = adapter.processData(
      rawData as any[][],
      headerRow,
      columnIndexes
    );

    if (adapterResult.validRows === 0) {
      return NextResponse.json(
        {
          error: "Geçerli öğrenci verisi bulunamadı",
          details: adapterResult.errors.slice(0, 5),
          formatInfo: ExcelFormatDetector.getFormatDescription(
            formatDetection.type
          ),
        },
        { status: 400 }
      );
    }

    // Aktif eğitim yılını al
    const activeEducationYear = await prisma.egitimYili.findFirst({
      where: { active: true },
    });

    if (!activeEducationYear) {
      return NextResponse.json(
        { error: "Aktif eğitim yılı bulunamadı" },
        { status: 400 }
      );
    }

    const errors: string[] = [...adapterResult.errors];
    let successCount = 0;

    // PERFORMANCE OPTIMIZATION: Fetch all students ONCE
    const allStudents = await prisma.student.findMany({
      select: {
        id: true,
        name: true,
        surname: true,
        tcNo: true,
        number: true,
        className: true,
        alan: {
          select: { name: true },
        },
      },
    });

    // Fetch active internships for current education year
    const activeStajlar = await prisma.staj.findMany({
      where: {
        educationYearId: activeEducationYear.id,
        archived: false,
      },
      include: {
        company: true,
        teacher: true,
      },
      orderBy: {
        status: "asc",
      },
    });

    type ActiveStajItem = (typeof activeStajlar)[0];
    const stajMapByStudentId = new Map<string, ActiveStajItem>();
    for (const staj of activeStajlar) {
      if (!stajMapByStudentId.has(staj.studentId)) {
        stajMapByStudentId.set(staj.studentId, staj);
      }
    }

    // Fetch companies for fallback
    const allCompanies = await prisma.companyProfile.findMany({
      select: { id: true, name: true },
    });

    // Create lookup maps
    type StudentItem = (typeof allStudents)[0];
    const studentMapByTcNo = new Map<string, StudentItem>();
    const studentMapByNumber = new Map<string, StudentItem>();
    const studentMapByNormalizedName = new Map<string, StudentItem>();
    const studentMapByCompressedName = new Map<string, StudentItem>();

    for (const s of allStudents) {
      if (s.tcNo && s.tcNo.trim()) {
        const cleanTc = s.tcNo.replace(/\s+/g, "").trim();
        studentMapByTcNo.set(cleanTc, s);
      }

      if (s.number && s.number.trim()) {
        studentMapByNumber.set(s.number.trim(), s);
      }

      const normalizedFullName = normalizeTurkishText(`${s.name} ${s.surname}`);
      if (!studentMapByNormalizedName.has(normalizedFullName)) {
        studentMapByNormalizedName.set(normalizedFullName, s);
      }
      const compressedName = normalizedFullName.replace(/\s+/g, "");
      if (!studentMapByCompressedName.has(compressedName)) {
        studentMapByCompressedName.set(compressedName, s);
      }
    }

    // Process each student from the Excel file
    for (const studentData of adapterResult.data) {
      try {
        let student: StudentItem | null = null;

        // 1. PRIMARY: Student number match
        if (studentData.studentNo && studentData.studentNo.trim()) {
          const studentNo = studentData.studentNo.trim();
          if (studentMapByNumber.has(studentNo)) {
            student = studentMapByNumber.get(studentNo) || null;
          }
        }

        // 2. SECONDARY: Name-based matching
        if (!student) {
          const rawFullName = `${studentData.studentName} ${studentData.studentSurname}`.trim();
          const normalizedName = normalizeTurkishText(rawFullName);
          const compressedName = normalizedName.replace(/\s+/g, "");

          // 2a. Exact match
          if (studentMapByNormalizedName.has(normalizedName)) {
            student = studentMapByNormalizedName.get(normalizedName) || null;
          }
          // 2b. Compressed match (ignoring whitespace variations)
          else if (studentMapByCompressedName.has(compressedName)) {
            student = studentMapByCompressedName.get(compressedName) || null;
          }
          // 2c. Word-set match (e.g. middle names or flipped word order)
          else {
            const searchWords = normalizedName.split(/\s+/).filter(Boolean);
            if (searchWords.length >= 2) {
              for (const s of allStudents) {
                const dbWords = normalizeTurkishText(
                  `${s.name} ${s.surname}`
                ).split(/\s+/);
                if (
                  searchWords.every((w) =>
                    dbWords.some((dw) => dw === w || dw.startsWith(w))
                  )
                ) {
                  student = s;
                  break;
                }
              }
            }
          }
        }

        // 3. FALLBACK: TC Number matching
        if (
          !student &&
          studentData.studentTcNo &&
          studentData.studentTcNo.trim()
        ) {
          const excelTc = studentData.studentTcNo.replace(/\s+/g, "").trim();
          if (studentMapByTcNo.has(excelTc)) {
            student = studentMapByTcNo.get(excelTc) || null;
          }
        }

        if (!student) {
          const fullName = `${studentData.studentName} ${studentData.studentSurname}`;
          errors.push(
            `Satır ${studentData.rowNumber}: Öğrenci bulunamadı (${fullName})`
          );
          continue;
        }

        // Connect to student's active internship (Staj)
        const staj = stajMapByStudentId.get(student.id);
        let companyId: string | null = staj?.companyId || null;
        const stajId: string | null = staj?.id || null;
        const teacherId: string | null = staj?.teacherId || null;
        const teacherName = staj?.teacher
          ? `${staj.teacher.name} ${staj.teacher.surname}`
          : studentData.coordinatorTeacher || undefined;

        // If no staj, try company matching by name
        if (!companyId && studentData.companyName) {
          const normComp = normalizeTurkishText(studentData.companyName);
          const compMatch = allCompanies.find(
            (c) =>
              normComp.includes(normalizeTurkishText(c.name)) ||
              normalizeTurkishText(c.name).includes(normComp)
          );
          if (compMatch) {
            companyId = compMatch.id;
          }
        }

        // Default company fallback
        if (!companyId && allCompanies.length > 0) {
          companyId = allCompanies[0].id;
        }

        if (!companyId) {
          errors.push(`Satır ${studentData.rowNumber}: İşletme bulunamadı`);
          continue;
        }

        // Notes formatting
        const notes =
          formatDetection.type === ExcelFormatType.MESEM
            ? `MESEM Format - Gün: ${
                studentData.workDays ?? "-"
              }, Devamsızlık: ${studentData.devamsizlikDvli || 0}/${
                studentData.devamsizlikDvsiz || 0
              }${
                studentData.companyContribution
                  ? ` - Devlet Katkısı: ${studentData.companyContribution} TL`
                  : ""
              }${
                studentData.isIncompleteAmount ? " - Tutar Eksik/Sıfır" : ""
              }`
            : studentData.isIncompleteAmount
            ? "Tutar Eksik/Sıfır - Manuel Düzenleme Gerekli"
            : undefined;

        // Check for duplicates
        const existingPayment = await prisma.monthlyPayment.findFirst({
          where: {
            studentId: student.id,
            month: monthOverride,
            year: yearOverride,
            paymentType: "GOVERNMENT_CONTRIBUTION",
          },
        });

        if (existingPayment) {
          // Update existing payment
          await prisma.monthlyPayment.update({
            where: { id: existingPayment.id },
            data: {
              amount: studentData.amount,
              importSource: file.name,
              importBatch,
              companyId: companyId || existingPayment.companyId,
              stajId: stajId || existingPayment.stajId,
              teacherId: teacherId || existingPayment.teacherId,
              studentNumber:
                studentData.studentNo ||
                student.number ||
                existingPayment.studentNumber,
              className:
                studentData.className ||
                student.className ||
                existingPayment.className,
              fieldName:
                studentData.fieldName ||
                student.alan?.name ||
                existingPayment.fieldName,
              companyName:
                studentData.companyName ||
                (staj?.company ? staj.company.name : existingPayment.companyName),
              teacherName: teacherName || existingPayment.teacherName,
              notes,
            },
          });
          successCount++;
          continue;
        }

        // Create new payment record
        await prisma.monthlyPayment.create({
          data: {
            id: uuidv4(),
            studentId: student.id,
            companyId,
            teacherId,
            stajId,
            educationYearId: activeEducationYear.id,
            month: monthOverride,
            year: yearOverride,
            amount: studentData.amount,
            paymentType: "GOVERNMENT_CONTRIBUTION",
            status: "IMPORTED",
            importSource: file.name,
            importBatch,
            importedBy: "admin",
            studentName: studentData.studentName,
            studentSurname: studentData.studentSurname,
            studentNumber: studentData.studentNo || student.number,
            studentTcNo: studentData.studentTcNo || student.tcNo,
            className: studentData.className || student.className,
            fieldName: studentData.fieldName || student.alan?.name,
            companyName:
              studentData.companyName ||
              (staj?.company ? staj.company.name : undefined),
            teacherName,
            verificationStatus: "PENDING",
            archived: false,
            notes,
          },
        });

        successCount++;
      } catch (error) {
        console.error(`❌ Row error:`, error);
        errors.push(
          `Satır ${studentData.rowNumber}: ${
            error instanceof Error ? error.message : "Bilinmeyen hata"
          }`
        );
      }
    }

    const MONTHS = [
      "Ocak",
      "Şubat",
      "Mart",
      "Nisan",
      "Mayıs",
      "Haziran",
      "Temmuz",
      "Ağustos",
      "Eylül",
      "Ekim",
      "Kasım",
      "Aralık",
    ];

    return NextResponse.json({
      success: true,
      message: `${
        MONTHS[monthOverride - 1]
      } ${yearOverride} dönemi için ${successCount} ödeme kaydı başarıyla içe aktarıldı (${
        formatDetection.type
      } formatı)`,
      details: {
        importId: importBatch,
        formatType: formatDetection.type,
        confidence: formatDetection.confidence,
        totalRecords: adapterResult.totalRows,
        successCount,
        errorCount: errors.length,
        errors: errors.slice(0, 10).map((error, index) => ({
          row: index + 2,
          field: "general",
          message: error,
        })),
      },
    });
  } catch (error) {
    console.error("Payment import error:", error);
    return NextResponse.json(
      {
        error: "Excel dosyası işlenirken hata oluştu",
        details: error instanceof Error ? error.message : "Bilinmeyen hata",
      },
      { status: 500 }
    );
  }
}
