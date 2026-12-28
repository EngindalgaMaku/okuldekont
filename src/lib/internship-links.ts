import type { Prisma } from '@prisma/client'

/**
 * Staj bitince, silinince veya işletmesi değişince öğrenci kartındaki işletmeyi ve
 * işletme kartındaki koordinatörü kalan aktif stajlara göre günceller.
 * Staj değişikliği yapıldıktan sonra, aynı transaction içinde çağrılmalıdır.
 */
export async function syncAfterInternshipEnd(
  tx: Prisma.TransactionClient,
  staj: { studentId: string; companyId: string; educationYearId: string }
) {
  const active = {
    status: 'ACTIVE' as const,
    archived: false,
    OR: [{ educationYear: { active: true } }, { educationYearId: staj.educationYearId }],
  }

  const other = await tx.staj.findFirst({
    where: { ...active, studentId: staj.studentId },
    orderBy: { startDate: 'desc' },
    select: { companyId: true },
  })
  await tx.student.updateMany({
    // Kartta zaten başka bir işletme yazıyorsa ona dokunma
    where: { id: staj.studentId, companyId: staj.companyId },
    data: { companyId: other?.companyId ?? null },
  })

  const remaining = await tx.staj.count({ where: { ...active, companyId: staj.companyId } })
  if (remaining === 0) {
    await tx.companyProfile.update({
      where: { id: staj.companyId },
      data: { teacherId: null, teacherAssignedAt: null },
    })
  }
}
