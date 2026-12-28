import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import * as XLSX from "xlsx";
import { v4 as uuidv4 } from "uuid";
import { getActingUserId } from "@/lib/acting-user";
import { educationYearOfMonth } from "@/lib/staj-period";
import {
  companyNamesMatch,
  findCompanyByName,
  findStajForPayment,
  matchStudent,
} from "@/lib/payment-matching";
import {
  ExcelFormatDetector,
  ExcelFormatType,
} from "@/lib/excel-format-detector";
import {
  ExcelAdapterFactory,
  enhanceMESEMColumnDetection,
} from "@/lib/excel-format-adapters";

/** "Satır 12: ..." metnini ekranın beklediği satır + mesaj biçimine ayırır. */
function toRowMessage(text: string) {
  const match = text.match(/^Satır (\d+): ([\s\S]*)$/);
  return {
    row: match ? Number(match[1]) : null,
    field: "general",
    message: match ? match[2] : text,
  };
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

    const warnings: string[] = [];
    const importedBy = await getActingUserId(request);

    const [allStudents, allStajlar, allCompanies, educationYears] =
      await Promise.all([
        prisma.student.findMany({
          select: {
            id: true,
            name: true,
            surname: true,
            tcNo: true,
            number: true,
            className: true,
            alan: { select: { name: true } },
          },
        }),
        prisma.staj.findMany({ include: { company: true, teacher: true } }),
        prisma.companyProfile.findMany({ select: { id: true, name: true } }),
        prisma.egitimYili.findMany({ select: { id: true, year: true } }),
      ]);

    const stajlarByStudentId = new Map<string, typeof allStajlar>();
    for (const staj of allStajlar) {
      const list = stajlarByStudentId.get(staj.studentId);
      if (list) list.push(staj);
      else stajlarByStudentId.set(staj.studentId, [staj]);
    }

    // Ödeme, aktarımın yapıldığı yıla değil ait olduğu aya göre eğitim yılına yazılır
    const monthEducationYearId =
      educationYears.find(
        (y) => y.year === educationYearOfMonth(monthOverride, yearOverride)
      )?.id ?? activeEducationYear.id;

    const processedStudentIds = new Set<string>();

    // Process each student from the Excel file
    for (const studentData of adapterResult.data) {
      try {
        const studentMatch = matchStudent(studentData, allStudents);
        if (!studentMatch.match) {
          errors.push(`Satır ${studentData.rowNumber}: ${studentMatch.error}`);
          continue;
        }
        const student = studentMatch.match;
        const studentLabel = `${student.name} ${student.surname}`;

        if (processedStudentIds.has(student.id)) {
          errors.push(
            `Satır ${studentData.rowNumber}: ${studentLabel} dosyada birden fazla kez geçiyor, yalnızca ilk satır kaydedildi`
          );
          continue;
        }

        const { staj, ambiguous } = findStajForPayment(
          stajlarByStudentId.get(student.id) ?? [],
          monthOverride,
          yearOverride,
          studentData.companyName
        );
        if (ambiguous) {
          errors.push(
            `Satır ${studentData.rowNumber}: ${studentLabel} bu ay birden fazla işletmede staj yapmış, Excel'deki işletme adı (${
              studentData.companyName || "boş"
            }) hiçbiriyle eşleşmedi`
          );
          continue;
        }

        const companyId =
          staj?.companyId ??
          findCompanyByName(allCompanies, studentData.companyName)?.id;
        if (!companyId) {
          errors.push(
            `Satır ${studentData.rowNumber}: ${studentLabel} için bu ayı kapsayan staj yok ve işletme (${
              studentData.companyName || "boş"
            }) sistemde bulunamadı`
          );
          continue;
        }

        if (
          staj &&
          studentData.companyName &&
          !companyNamesMatch(studentData.companyName, staj.company.name)
        ) {
          warnings.push(
            `Satır ${studentData.rowNumber}: ${studentLabel} için Excel'de "${studentData.companyName}" yazıyor, kayıtlı stajı olan "${staj.company.name}" kullanıldı`
          );
        }

        const stajId: string | null = staj?.id ?? null;
        const teacherId: string | null = staj?.teacherId ?? null;
        const teacherName = staj?.teacher
          ? `${staj.teacher.name} ${staj.teacher.surname}`
          : studentData.coordinatorTeacher || undefined;
        const educationYearId = staj?.educationYearId ?? monthEducationYearId;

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
              importedBy,
              importedAt: new Date(),
              companyId,
              stajId,
              teacherId,
              educationYearId,
              studentName: studentData.studentName,
              studentSurname: studentData.studentSurname,
              studentTcNo: studentData.studentTcNo || student.tcNo,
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
          processedStudentIds.add(student.id);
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
            educationYearId,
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

        processedStudentIds.add(student.id);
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
      } ${yearOverride} dönemi için ${successCount} ödeme kaydı içe aktarıldı${
        errors.length > 0 ? `, ${errors.length} satır kaydedilmedi` : ""
      } (${
        formatDetection.type
      } formatı)`,
      details: {
        importId: importBatch,
        formatType: formatDetection.type,
        confidence: formatDetection.confidence,
        totalRecords: adapterResult.totalRows,
        successCount,
        errorCount: errors.length,
        errors: errors.map(toRowMessage),
        warnings: warnings.map(toRowMessage),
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
