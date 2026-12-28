import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { validateAuthAndRole } from "@/middleware/auth";
import { checkDekont, checkPayment } from "@/lib/data-accuracy";

export const dynamic = "force-dynamic";

// Eski hatalardan kalmış olabilecek kayıtları listeler. Yalnızca okur, hiçbir kaydı değiştirmez.
export async function GET(request: NextRequest) {
  const auth = await validateAuthAndRole(request, ["ADMIN"]);
  if (!auth.success) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const student = { select: { name: true, surname: true, className: true, number: true } };
    const [stajlar, dekontlar, odemeler, isletmeler] = await Promise.all([
      prisma.staj.findMany({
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
      prisma.dekont.findMany({
        select: {
          id: true,
          stajId: true,
          studentId: true,
          companyId: true,
          month: true,
          year: true,
          status: true,
          fileUrl: true,
          createdAt: true,
          student,
          company: { select: { name: true } },
        },
        orderBy: [{ year: "desc" }, { month: "desc" }],
      }),
      prisma.monthlyPayment.findMany({
        select: {
          id: true,
          stajId: true,
          studentId: true,
          companyId: true,
          month: true,
          year: true,
          amount: true,
          companyName: true,
          importSource: true,
          importedAt: true,
          student,
        },
        orderBy: [{ year: "desc" }, { month: "desc" }],
      }),
      prisma.companyProfile.findMany({ select: { id: true, name: true } }),
    ]);

    const stajlarByStudent = new Map<string, typeof stajlar>();
    for (const s of stajlar) {
      const list = stajlarByStudent.get(s.studentId);
      if (list) list.push(s);
      else stajlarByStudent.set(s.studentId, [s]);
    }
    const isletmeAdi = new Map(isletmeler.map((c) => [c.id, c.name]));
    const ogrenci = (s: { name: string; surname: string; className: string; number: string | null }) => ({
      ogrenci: `${s.name} ${s.surname}`,
      sinif: s.className,
      no: s.number,
    });

    const dekontSorunlari = dekontlar.flatMap((d) => {
      const sonuc = checkDekont(d, stajlarByStudent.get(d.studentId) ?? []);
      if (!sonuc) return [];
      return [{
        id: d.id,
        ...ogrenci(d.student),
        isletme: d.company.name,
        ay: d.month,
        yil: d.year,
        durum: d.status,
        tur: sonuc.type,
        bagliYil: sonuc.current.educationYear.year,
        olmasiGerekenYil: sonuc.expected?.educationYear.year ?? null,
      }];
    });

    const odemeSorunlari = odemeler.flatMap((p) => {
      const sonuc = checkPayment(p, stajlarByStudent.get(p.studentId) ?? [], isletmeler);
      if (!sonuc) return [];
      return [{
        id: p.id,
        ...ogrenci(p.student),
        ay: p.month,
        yil: p.year,
        tutar: Number(p.amount),
        tur: sonuc.type,
        kayitliIsletme: isletmeAdi.get(p.companyId) ?? "-",
        exceldekiIsletme: p.companyName,
        olmasiGerekenIsletme: sonuc.expectedCompanyId ? isletmeAdi.get(sonuc.expectedCompanyId) ?? null : null,
        kaynak: p.importSource,
        aktarimTarihi: p.importedAt,
      }];
    });

    // Aynı dosyayı gösteren dekontlarda ilk yüklenen dosyanın üzerine yazılmıştır
    const dosyaGruplari = new Map<string, typeof dekontlar>();
    for (const d of dekontlar) {
      if (!d.fileUrl) continue;
      const list = dosyaGruplari.get(d.fileUrl);
      if (list) list.push(d);
      else dosyaGruplari.set(d.fileUrl, [d]);
    }
    const ortakDosyalar = Array.from(dosyaGruplari.entries())
      .filter(([, list]) => list.length > 1)
      .map(([dosya, list]) => ({
        id: dosya,
        dosya: dosya.split("/").pop(),
        ...ogrenci(list[0].student),
        isletme: list[0].company.name,
        ay: list[0].month,
        yil: list[0].year,
        dekontSayisi: list.length,
      }));

    return NextResponse.json({
      success: true,
      taranan: { dekont: dekontlar.length, odeme: odemeler.length },
      dekontlar: dekontSorunlari,
      odemeler: odemeSorunlari,
      ortakDosyalar,
    });
  } catch (error) {
    console.error("Veri doğruluğu raporu alınamadı:", error);
    return NextResponse.json({ error: "Rapor hazırlanırken hata oluştu" }, { status: 500 });
  }
}
