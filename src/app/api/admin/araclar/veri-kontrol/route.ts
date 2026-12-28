import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateAuthAndRole } from "@/middleware/auth";
import { stajCoversMonth } from "@/lib/staj-period";
import {
  companyNamesMatch,
  fullTcNo,
  personNamesMatch,
} from "@/lib/payment-matching";

export const dynamic = "force-dynamic";

/**
 * Eski hataların bıraktığı şüpheli kayıtları listeler. Yalnızca okur, hiçbir kaydı değiştirmez.
 */
export async function GET(request: NextRequest) {
  const authResult = await validateAuthAndRole(request, ["ADMIN"]);
  if (!authResult.success) {
    return NextResponse.json(
      { error: authResult.error },
      { status: authResult.status }
    );
  }

  try {
    const [dekontlar, odemeler, stajlar] = await Promise.all([
      prisma.dekont.findMany({
        select: {
          id: true,
          month: true,
          year: true,
          status: true,
          fileUrl: true,
          stajId: true,
          companyId: true,
          studentId: true,
          student: { select: { name: true, surname: true, className: true } },
          company: { select: { name: true } },
        },
        orderBy: [{ year: "desc" }, { month: "desc" }],
      }),
      prisma.monthlyPayment.findMany({
        select: {
          id: true,
          month: true,
          year: true,
          amount: true,
          studentId: true,
          companyId: true,
          studentName: true,
          studentSurname: true,
          studentTcNo: true,
          companyName: true,
          importSource: true,
          importedAt: true,
          student: {
            select: { name: true, surname: true, className: true, tcNo: true },
          },
          company: { select: { name: true } },
        },
        orderBy: [{ year: "desc" }, { month: "desc" }],
      }),
      prisma.staj.findMany({
        where: { status: { not: "CANCELLED" } },
        select: {
          id: true,
          studentId: true,
          companyId: true,
          startDate: true,
          endDate: true,
          terminationDate: true,
          status: true,
          company: { select: { name: true } },
          educationYear: { select: { year: true } },
        },
      }),
    ]);

    const stajById = new Map(stajlar.map((s) => [s.id, s]));
    const stajlarByStudent = new Map<string, typeof stajlar>();
    for (const staj of stajlar) {
      const list = stajlarByStudent.get(staj.studentId);
      if (list) list.push(staj);
      else stajlarByStudent.set(staj.studentId, [staj]);
    }
    const coveringStajlar = (studentId: string, month: number, year: number) =>
      (stajlarByStudent.get(studentId) ?? []).filter((s) =>
        stajCoversMonth(s, month, year)
      );
    const fullName = (s: { name: string; surname: string }) =>
      `${s.name} ${s.surname}`;

    const tasinmisDekontlar = dekontlar.flatMap((d) => {
      const staj = stajById.get(d.stajId);
      if (!staj || stajCoversMonth(staj, d.month, d.year)) return [];
      const dogru = coveringStajlar(d.studentId, d.month, d.year).find(
        (s) => s.companyId === d.companyId
      );
      return [
        {
          id: d.id,
          ogrenci: fullName(d.student),
          sinif: d.student.className,
          isletme: d.company.name,
          ay: d.month,
          yil: d.year,
          durum: d.status,
          bagliYil: staj.educationYear.year,
          olmasiGerekenYil: dogru?.educationYear.year ?? null,
        },
      ];
    });

    const supheliOdemeler = odemeler.flatMap((o) => {
      const nedenler: string[] = [];
      const excelAdi = `${o.studentName ?? ""} ${o.studentSurname ?? ""}`.trim();
      if (excelAdi && !personNamesMatch(excelAdi, fullName(o.student))) {
        nedenler.push(`Listedeki ad farklı: ${excelAdi}`);
      }
      const excelTc = fullTcNo(o.studentTcNo);
      const kayitliTc = fullTcNo(o.student.tcNo);
      if (excelTc && kayitliTc && excelTc !== kayitliTc) {
        nedenler.push("Listedeki TC numarası öğrencininkiyle aynı değil");
      }

      const aydakiStajlar = coveringStajlar(o.studentId, o.month, o.year);
      if (aydakiStajlar.length === 0) {
        nedenler.push("Öğrencinin o ayı kapsayan stajı yok");
      } else if (!aydakiStajlar.some((s) => s.companyId === o.companyId)) {
        nedenler.push(`O ayki stajı: ${aydakiStajlar[0].company.name}`);
      }
      if (o.companyName && !companyNamesMatch(o.companyName, o.company.name)) {
        nedenler.push(`Listedeki işletme: ${o.companyName}`);
      }
      if (nedenler.length === 0) return [];
      return [
        {
          id: o.id,
          ogrenci: fullName(o.student),
          sinif: o.student.className,
          isletme: o.company.name,
          ay: o.month,
          yil: o.year,
          tutar: Number(o.amount),
          kaynak: o.importSource,
          nedenler,
        },
      ];
    });

    const dosyaya = new Map<string, typeof dekontlar>();
    for (const d of dekontlar) {
      if (!d.fileUrl) continue;
      const list = dosyaya.get(d.fileUrl);
      if (list) list.push(d);
      else dosyaya.set(d.fileUrl, [d]);
    }
    const ortakDosyalar = Array.from(dosyaya.entries())
      .filter(([, list]) => list.length > 1)
      .map(([dosya, list]) => ({
        id: dosya,
        dosya: dosya.split("/").pop() ?? dosya,
        dekontlar: list.map((d) => ({
          id: d.id,
          ogrenci: fullName(d.student),
          isletme: d.company.name,
          ay: d.month,
          yil: d.year,
          durum: d.status,
        })),
      }));

    return NextResponse.json({
      tasinmisDekontlar,
      supheliOdemeler,
      ortakDosyalar,
      toplam: { dekont: dekontlar.length, odeme: odemeler.length },
    });
  } catch (error) {
    console.error("Veri kontrol raporu hatası:", error);
    return NextResponse.json(
      { error: "Veri kontrol raporu hazırlanamadı" },
      { status: 500 }
    );
  }
}
