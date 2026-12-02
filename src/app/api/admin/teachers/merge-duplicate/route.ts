import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateAuthAndRole } from "@/middleware/auth";

const DEFAULT_PRIMARY_ID = "cml89ke02006qn10kw9fc9dzy"; // Fatma Özcan | Atakan (PIN: 2202 - Asıl hesap)
const DEFAULT_DUPLICATE_ID = "cmfzckpaa00evnn0lh2t6ph6l"; // Fatma | Özcan Atakan (PIN: 2206 - Mükerrer hesap)

async function handleMerge(
  request: NextRequest,
  primaryId: string,
  duplicateId: string,
  execute: boolean
) {
  const authResult = await validateAuthAndRole(request, ["ADMIN"]);
  if (!authResult.success) {
    return NextResponse.json(
      { error: authResult.error },
      { status: authResult.status }
    );
  }

  if (primaryId === duplicateId) {
    return NextResponse.json(
      { error: "Ana öğretmen ve mükerrer öğretmen ID aynı olamaz" },
      { status: 400 }
    );
  }

  const [primaryTeacher, duplicateTeacher] = await Promise.all([
    prisma.teacherProfile.findUnique({ where: { id: primaryId } }),
    prisma.teacherProfile.findUnique({ where: { id: duplicateId } }),
  ]);

  if (!primaryTeacher) {
    return NextResponse.json(
      { error: `Ana öğretmen bulunamadı (${primaryId})` },
      { status: 404 }
    );
  }

  if (!duplicateTeacher) {
    return NextResponse.json({
      success: true,
      alreadyMerged: true,
      message: "Mükerrer öğretmen kaydı zaten temizlenmiş/birleştirilmiş.",
      primaryTeacher: {
        id: primaryTeacher.id,
        name: `${primaryTeacher.name} ${primaryTeacher.surname}`,
        pin: primaryTeacher.pin,
      },
    });
  }

  // Count records to transfer
  const [
    companiesCount,
    internshipsCount,
    dekontsCount,
    monthlyPaymentsCount,
    belgelerCount,
    gorevBelgeleriCount,
    koordinatorlukCount,
    pinAttemptsCount,
    teacherAssignmentsCount,
    prevTeacherAssignmentsCount,
    teacherHistoryCount,
    issueReportsCount,
  ] = await Promise.all([
    prisma.companyProfile.count({ where: { teacherId: duplicateId } }),
    prisma.staj.count({ where: { teacherId: duplicateId } }),
    prisma.dekont.count({ where: { teacherId: duplicateId } }),
    prisma.monthlyPayment.count({ where: { teacherId: duplicateId } }),
    prisma.belge.count({ where: { ogretmenId: duplicateId } }),
    prisma.gorevBelgesi.count({ where: { ogretmenId: duplicateId } }),
    prisma.koordinatorlukProgrami.count({ where: { ogretmenId: duplicateId } }),
    prisma.pinAttempt.count({ where: { teacherId: duplicateId } }),
    prisma.teacherAssignmentHistory.count({ where: { teacherId: duplicateId } }),
    prisma.teacherAssignmentHistory.count({
      where: { previousTeacherId: duplicateId },
    }),
    prisma.teacherHistory.count({ where: { teacherId: duplicateId } }),
    prisma.teacherIssueReport.count({ where: { teacherId: duplicateId } }),
  ]);

  const summary = {
    companies: companiesCount,
    internships: internshipsCount,
    dekonts: dekontsCount,
    monthlyPayments: monthlyPaymentsCount,
    belgeler: belgelerCount,
    gorevBelgeleri: gorevBelgeleriCount,
    koordinatorlukProgrami: koordinatorlukCount,
    pinAttempts: pinAttemptsCount,
    teacherAssignments: teacherAssignmentsCount,
    previousTeacherAssignments: prevTeacherAssignmentsCount,
    teacherHistory: teacherHistoryCount,
    issueReports: issueReportsCount,
  };

  if (!execute) {
    return NextResponse.json({
      success: true,
      mode: "PREVIEW",
      message:
        "Önizleme modudur. Birleştirmeyi gerçekleştirmek için URL sonuna ?execute=true ekleyin.",
      primaryTeacher: {
        id: primaryTeacher.id,
        name: `${primaryTeacher.name} ${primaryTeacher.surname}`,
        pin: primaryTeacher.pin,
      },
      duplicateTeacher: {
        id: duplicateTeacher.id,
        name: `${duplicateTeacher.name} ${duplicateTeacher.surname}`,
        pin: duplicateTeacher.pin,
      },
      recordsToTransfer: summary,
    });
  }

  // Execute merge in a transaction
  await prisma.$transaction(async (tx) => {
    await tx.companyProfile.updateMany({
      where: { teacherId: duplicateId },
      data: { teacherId: primaryId },
    });

    await tx.staj.updateMany({
      where: { teacherId: duplicateId },
      data: { teacherId: primaryId },
    });

    await tx.dekont.updateMany({
      where: { teacherId: duplicateId },
      data: { teacherId: primaryId },
    });

    await tx.monthlyPayment.updateMany({
      where: { teacherId: duplicateId },
      data: { teacherId: primaryId },
    });

    await tx.belge.updateMany({
      where: { ogretmenId: duplicateId },
      data: { ogretmenId: primaryId },
    });

    await tx.gorevBelgesi.updateMany({
      where: { ogretmenId: duplicateId },
      data: { ogretmenId: primaryId },
    });

    await tx.koordinatorlukProgrami.updateMany({
      where: { ogretmenId: duplicateId },
      data: { ogretmenId: primaryId },
    });

    await tx.pinAttempt.updateMany({
      where: { teacherId: duplicateId },
      data: { teacherId: primaryId },
    });

    await tx.teacherAssignmentHistory.updateMany({
      where: { teacherId: duplicateId },
      data: { teacherId: primaryId },
    });

    await tx.teacherAssignmentHistory.updateMany({
      where: { previousTeacherId: duplicateId },
      data: { previousTeacherId: primaryId },
    });

    await tx.teacherHistory.updateMany({
      where: { teacherId: duplicateId },
      data: { teacherId: primaryId },
    });

    await tx.teacherIssueReport.updateMany({
      where: { teacherId: duplicateId },
      data: { teacherId: primaryId },
    });

    // Delete duplicate teacher profile and its user record
    await tx.teacherProfile.delete({
      where: { id: duplicateId },
    });

    if (duplicateTeacher.userId && duplicateTeacher.userId !== primaryTeacher.userId) {
      await tx.user.delete({
        where: { id: duplicateTeacher.userId },
      }).catch(() => {
        // Ignore if user is referenced elsewhere
      });
    }
  });

  return NextResponse.json({
    success: true,
    mode: "EXECUTED",
    message:
      "Mükerrer öğretmen hesabı başarıyla birleştirildi ve çift kayıt silindi!",
    primaryTeacher: {
      id: primaryTeacher.id,
      name: `${primaryTeacher.name} ${primaryTeacher.surname}`,
      pin: primaryTeacher.pin,
    },
    deletedDuplicateTeacher: {
      id: duplicateTeacher.id,
      name: `${duplicateTeacher.name} ${duplicateTeacher.surname}`,
      pin: duplicateTeacher.pin,
    },
    transferredRecords: summary,
  });
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const primaryId = searchParams.get("primaryId") || DEFAULT_PRIMARY_ID;
    const duplicateId = searchParams.get("duplicateId") || DEFAULT_DUPLICATE_ID;
    const execute = searchParams.get("execute") === "true";

    return await handleMerge(request, primaryId, duplicateId, execute);
  } catch (error) {
    console.error("Teacher merge error:", error);
    return NextResponse.json(
      {
        error: "Öğretmen birleştirme sırasında hata oluştu",
        details: error instanceof Error ? error.message : "Bilinmeyen hata",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const primaryId = body.primaryId || DEFAULT_PRIMARY_ID;
    const duplicateId = body.duplicateId || DEFAULT_DUPLICATE_ID;

    return await handleMerge(request, primaryId, duplicateId, true);
  } catch (error) {
    console.error("Teacher merge error:", error);
    return NextResponse.json(
      {
        error: "Öğretmen birleştirme sırasında hata oluştu",
        details: error instanceof Error ? error.message : "Bilinmeyen hata",
      },
      { status: 500 }
    );
  }
}
