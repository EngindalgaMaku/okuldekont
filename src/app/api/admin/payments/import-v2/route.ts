import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import * as XLSX from "xlsx";
import { v4 as uuidv4 } from "uuid";
import { getCurrentUserId } from "@/lib/current-user";
import {
  createStudentMatcher,
  resolvePaymentTarget,
} from "@/lib/payment-matching";
import { educationYearCoversPeriod } from "@/lib/staj-period";
import {
  ExcelFormatDetector,
  ExcelFormatType,
} from "@/lib/excel-format-detector";
import {
  ExcelAdapterFactory,
  enhanceMESEMColumnDetection,
} from "@/lib/excel-format-adapters";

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

    // Ödeme ayı geçmiş bir döneme ait olabilir; bu yüzden tüm yılların stajları alınır
    const [allStajlar, allCompanies, educationYears, importedBy] =
      await Promise.all([
        prisma.staj.findMany({
          select: {
            id: true,
            studentId: true,
            companyId: true,
            teacherId: true,
            educationYearId: true,
            startDate: true,
            endDate: true,
            terminationDate: true,
            status: true,
            company: { select: { name: true } },
            teacher: { select: { name: true, surname: true } },
            educationYear: { select: { year: true } },
          },
        }),
        prisma.companyProfile.findMany({ select: { id: true, name: true } }),
        prisma.egitimYili.findMany({ select: { id: true, year: true } }),
        getCurrentUserId(),
      ]);

    const stajlarByStudent = new Map<string, typeof allStajlar>();
    for (const staj of allStajlar) {
      const list = stajlarByStudent.get(staj.studentId);
      if (list) list.push(staj);
      else stajlarByStudent.set(staj.studentId, [staj]);
    }

    const periodYearId =
      educationYears.find((y) =>
        educationYearCoversPeriod(y.year, monthOverride, yearOverride)
      )?.id ?? activeEducationYear.id;

    const findStudent = createStudentMatcher(allStudents);

    // Process each student from the Excel file
    for (const studentData of adapterResult.data) {
      try {
        const student = findStudent(studentData);

        if (!student) {
          const fullName = `${studentData.studentName} ${studentData.studentSurname}`;
          errors.push(
            `Satır ${studentData.rowNumber}: Öğrenci bulunamadı veya aynı adda birden fazla öğrenci var (${fullName})`
          );
          continue;
        }

        const target = resolvePaymentTarget({
          stajlar: stajlarByStudent.get(student.id) ?? [],
          companies: allCompanies,
          companyName: studentData.companyName,
          month: monthOverride,
          year: yearOverride,
        });

        if (!target) {
          errors.push(
            `Satır ${studentData.rowNumber}: ${student.name} ${
              student.surname
            } için bu aya ait staj veya işletme bulunamadı${
              studentData.companyName ? ` (${studentData.companyName})` : ""
            }, ödeme aktarılmadı`
          );
          continue;
        }

        const { companyId, staj } = target;
        const stajId = staj?.id ?? null;
        const teacherId = staj?.teacherId ?? null;
        const teacherName = staj?.teacher
          ? `${staj.teacher.name} ${staj.teacher.surname}`
          : studentData.coordinatorTeacher || undefined;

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
              companyId,
              stajId,
              teacherId,
              educationYearId: staj?.educationYearId ?? periodYearId,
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
            educationYearId: staj?.educationYearId ?? periodYearId,
            month: monthOverride,
            year: yearOverride,
            amount: studentData.amount,
            paymentType: "GOVERNMENT_CONTRIBUTION",
            status: "IMPORTED",
            importSource: file.name,
            importBatch,
            importedBy,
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
        errors: errors.map((error, index) => ({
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
