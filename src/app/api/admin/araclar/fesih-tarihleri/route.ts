import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateAuthAndRole } from "@/middleware/auth";

// Fesih edilmiş ama fesih tarihi boş kalmış stajları listeler
export async function GET(request: NextRequest) {
  const auth = await validateAuthAndRole(request, ["ADMIN"]);
  if (!auth.success) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const stajlar = await prisma.staj.findMany({
      where: { status: "TERMINATED", terminationDate: null },
      include: {
        student: {
          select: { id: true, name: true, surname: true, number: true, className: true, companyId: true },
        },
        company: { select: { id: true, name: true } },
        history: {
          where: { action: "TERMINATED" },
          orderBy: { performedAt: "desc" },
          take: 1,
          select: { performedAt: true },
        },
      },
      orderBy: { lastModifiedAt: "desc" },
    });

    return NextResponse.json({
      success: true,
      data: stajlar.map((s) => {
        const islemTarihi = s.history[0]?.performedAt || s.lastModifiedAt || null;
        return {
          id: s.id,
          ogrenci: `${s.student.name} ${s.student.surname}`,
          ogrenciNo: s.student.number,
          sinif: s.student.className,
          isletme: s.company.name,
          baslangic: s.startDate,
          fesihNedeni: s.terminationReason,
          islemTarihi,
          ogrenciHalaBagli: s.student.companyId === s.companyId,
        };
      }),
    });
  } catch (error) {
    console.error("Fesih tarihi boş stajlar alınamadı:", error);
    return NextResponse.json({ error: "Liste alınırken hata oluştu" }, { status: 500 });
  }
}

// Seçilen stajlara fesih tarihi yazar: { items: [{ id, terminationDate: "YYYY-MM-DD" }] }
export async function POST(request: NextRequest) {
  const auth = await validateAuthAndRole(request, ["ADMIN"]);
  if (!auth.success) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const { items } = await request.json();
    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: "Kaydedilecek staj seçilmedi" }, { status: 400 });
    }

    let guncellenen = 0;
    for (const item of items) {
      if (!item?.id || !item?.terminationDate || !/^\d{4}-\d{2}-\d{2}$/.test(item.terminationDate)) continue;

      const staj = await prisma.staj.findUnique({
        where: { id: item.id },
        select: { id: true, status: true, terminationDate: true, studentId: true, companyId: true },
      });
      if (!staj || staj.status !== "TERMINATED" || staj.terminationDate) continue;

      await prisma.$transaction(async (tx) => {
        await tx.staj.update({
          where: { id: staj.id },
          data: {
            terminationDate: new Date(item.terminationDate),
            lastModifiedAt: new Date(),
            lastModifiedBy: auth.user?.id,
          },
        });

        // Öğrenci hâlâ bu işletmeye bağlıysa ve başka aktif stajı yoksa bağlantıyı kaldır
        const aktifStaj = await tx.staj.count({
          where: { studentId: staj.studentId, status: "ACTIVE", archived: false },
        });
        if (aktifStaj === 0) {
          await tx.student.updateMany({
            where: { id: staj.studentId, companyId: staj.companyId },
            data: { companyId: null },
          });
        }
      });
      guncellenen++;
    }

    return NextResponse.json({
      success: true,
      guncellenen,
      message: `${guncellenen} stajın fesih tarihi kaydedildi`,
    });
  } catch (error) {
    console.error("Fesih tarihleri kaydedilemedi:", error);
    return NextResponse.json({ error: "Kaydedilirken hata oluştu" }, { status: 500 });
  }
}
