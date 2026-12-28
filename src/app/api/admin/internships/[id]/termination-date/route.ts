import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateAuthAndRole } from "@/middleware/auth";
import { getActingUserId } from "@/lib/acting-user";
import {
  InternshipRuleError,
  assertTerminationDate,
  parseDate,
} from "@/lib/internship-rules";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Admin yetkisi kontrolü
  const authResult = await validateAuthAndRole(request, ["ADMIN"]);
  if (!authResult.success) {
    return NextResponse.json(
      { error: authResult.error },
      { status: authResult.status }
    );
  }

  try {
    const { id } = await params;
    const { terminationDate } = await request.json();

    if (!terminationDate) {
      return NextResponse.json(
        { error: "Fesih tarihi gereklidir" },
        { status: 400 }
      );
    }

    // Stajı kontrol et
    const staj = await prisma.staj.findUnique({
      where: { id },
      include: {
        student: {
          select: {
            name: true,
            surname: true,
          },
        },
        company: {
          select: {
            name: true,
          },
        },
      },
    });

    if (!staj) {
      return NextResponse.json(
        { error: "Staj bulunamadı" },
        { status: 404 }
      );
    }

    // Staj feshedilmiş mi kontrol et
    if (staj.status !== "TERMINATED") {
      return NextResponse.json(
        { error: "Bu staj feshedilmemiş. Sadece feshedilmiş stajların tarihi düzenlenebilir." },
        { status: 400 }
      );
    }

    const newDate = parseDate(terminationDate, "Fesih tarihi");
    assertTerminationDate(newDate, staj.startDate);
    const actingUserId = await getActingUserId(request);

    const [updatedStaj] = await prisma.$transaction([
      prisma.staj.update({
        where: { id },
        data: {
          terminationDate: newDate,
          lastModifiedAt: new Date(),
          lastModifiedBy: actingUserId,
        },
      }),
      prisma.internshipHistory.create({
        data: {
          internshipId: id,
          action: "UPDATED",
          previousData: JSON.stringify({ terminationDate: staj.terminationDate }),
          newData: JSON.stringify({ terminationDate: newDate }),
          performedBy: actingUserId,
          reason: "Fesih tarihi düzeltildi",
        },
      }),
    ]);

    return NextResponse.json({
      success: true,
      message: `${staj.student.name} ${staj.student.surname} - ${staj.company.name} stajının fesih tarihi başarıyla güncellendi`,
      data: updatedStaj,
    });
  } catch (error) {
    if (error instanceof InternshipRuleError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    console.error("Fesih tarihi güncelleme hatası:", error);
    return NextResponse.json(
      { error: "Fesih tarihi güncellenirken bir hata oluştu" },
      { status: 500 }
    );
  }
}
