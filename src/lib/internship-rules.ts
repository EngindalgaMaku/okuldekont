import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type Tx = Prisma.TransactionClient;

/** Kullanıcıya olduğu gibi gösterilebilecek iş kuralı hatası. */
export class InternshipRuleError extends Error {
  constructor(message: string, public status: number = 400) {
    super(message);
    this.name = "InternshipRuleError";
  }
}

/** VARCHAR(191) sütunlara yazılan serbest metinleri sığdırır. */
export function clip(text: string, max = 191): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Geçersiz tarihte kural hatası verir. */
export function parseDate(value: unknown, label: string): Date {
  const date = new Date(value as string);
  if (!value || isNaN(date.getTime())) {
    throw new InternshipRuleError(`${label} geçersiz`);
  }
  return date;
}

export function assertDateRange(start: Date, end: Date) {
  if (start >= end) {
    throw new InternshipRuleError(
      "Staj başlangıç tarihi bitiş tarihinden önce olmalıdır"
    );
  }
}

/** Fesih tarihi staj başlangıcından önceki bir gün olamaz. */
export function assertTerminationDate(termination: Date, start: Date) {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  if (day(termination) < day(start)) {
    throw new InternshipRuleError(
      `Fesih tarihi staj başlangıcından (${start.toLocaleDateString(
        "tr-TR"
      )}) önce olamaz`
    );
  }
}

/** Öğrencinin aynı eğitim yılındaki devam eden stajı. */
export function findActiveInternship(
  tx: Tx,
  studentId: string,
  educationYearId: string,
  exceptId?: string
) {
  return tx.staj.findFirst({
    where: {
      studentId,
      educationYearId,
      archived: false,
      status: "ACTIVE",
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    include: { company: { select: { id: true, name: true } } },
    orderBy: { startDate: "desc" },
  });
}

export async function assertNoActiveInternship(
  tx: Tx,
  studentId: string,
  educationYearId: string,
  exceptId?: string
) {
  const active = await findActiveInternship(
    tx,
    studentId,
    educationYearId,
    exceptId
  );
  if (active) {
    throw new InternshipRuleError(
      `Öğrencinin ${active.company.name} işletmesinde devam eden stajı var. Önce o stajı feshedin veya tamamlayın.`,
      409
    );
  }
}

/** Aktif stajı kalmayan işletmenin koordinatör atamasını kaldırır. */
export async function releaseCompanyIfEmpty(
  tx: Tx,
  companyId: string,
  educationYearId: string
) {
  const remaining = await tx.staj.count({
    where: {
      companyId,
      archived: false,
      status: "ACTIVE",
      // Geçmiş yıl stajı kapatılırken bu yılın stajları da işletmeyi dolu sayar
      OR: [{ educationYearId }, { educationYear: { active: true } }],
    },
  });
  if (remaining === 0) {
    await tx.companyProfile.update({
      where: { id: companyId },
      data: { teacherId: null, teacherAssignedAt: null },
    });
  }
}

/**
 * Staj kapandıktan sonra öğrencinin ve işletmenin bağlantılarını düzeltir.
 * Öğrenci başka bir işletmeye geçmişse o bağlantıya dokunulmaz.
 */
export async function releaseAfterTermination(
  tx: Tx,
  staj: {
    id: string;
    studentId: string;
    companyId: string;
    educationYearId: string;
  }
) {
  // Geçmiş yıldan kalan staj kapatılırken bu yıl devam eden staj da dikkate alınır
  const other = await tx.staj.findFirst({
    where: {
      studentId: staj.studentId,
      archived: false,
      status: "ACTIVE",
      id: { not: staj.id },
      OR: [
        { educationYearId: staj.educationYearId },
        { educationYear: { active: true } },
      ],
    },
    select: { companyId: true },
    orderBy: { startDate: "desc" },
  });
  if (other?.companyId !== staj.companyId) {
    await tx.student.updateMany({
      where: { id: staj.studentId, companyId: staj.companyId },
      data: { companyId: other?.companyId ?? null },
    });
  }
  await releaseCompanyIfEmpty(tx, staj.companyId, staj.educationYearId);
}

/**
 * Yanlış açılmış bir staj kaydını siler. Staj geçmişi silme ile birlikte
 * yok olduğu için kayıt ve geçmişi öğrencinin geçmişine kopyalanır.
 */
export async function deleteInternship(
  id: string,
  userId: string,
  reason: string,
  studentId?: string
) {
  await prisma.$transaction(async (tx) => {
    const staj = await tx.staj.findUnique({
      where: { id },
      include: {
        company: { select: { name: true } },
        teacher: { select: { name: true, surname: true } },
        educationYear: { select: { year: true } },
        history: { orderBy: { performedAt: "asc" } },
        _count: { select: { dekontlar: true, monthlyPayments: true } },
      },
    });

    if (!staj || (studentId && staj.studentId !== studentId)) {
      throw new InternshipRuleError("Staj kaydı bulunamadı", 404);
    }
    if (staj.status === "ACTIVE") {
      throw new InternshipRuleError(
        "Aktif staj silinemez. Önce feshedin veya tamamlayın."
      );
    }
    if (staj._count.dekontlar > 0 || staj._count.monthlyPayments > 0) {
      throw new InternshipRuleError(
        `Bu staja bağlı ${staj._count.dekontlar} dekont ve ${staj._count.monthlyPayments} ödeme kaydı var, silinemez.`,
        409
      );
    }

    const { history, _count, company, teacher, educationYear, ...record } =
      staj;
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const summary = [
      company.name,
      `${day(staj.startDate)} / ${day(staj.endDate)}`,
      educationYear.year,
      teacher ? `Koordinatör: ${teacher.name} ${teacher.surname}` : null,
      `Kayıt: ${JSON.stringify({ staj: record, history })}`,
    ]
      .filter(Boolean)
      .join(" | ");

    await tx.studentHistory.create({
      data: {
        studentId: staj.studentId,
        changeType: "OTHER_UPDATE",
        fieldName: "internship_deleted",
        previousValue: JSON.stringify(summary),
        changedBy: userId,
        reason: clip(reason),
        notes: clip(`${company.name} stajı silindi`),
      },
    });
    await tx.staj.delete({ where: { id } });
  });
}
