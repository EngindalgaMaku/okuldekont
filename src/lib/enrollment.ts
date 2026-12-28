import { prisma } from '@/lib/prisma'
import { getActiveEducationYear } from '@/lib/education-year'
import { gradeTypeOf, parseGrade } from '@/lib/class-grade'

/** Yeni öğrencilere aktif dönem için kayıt açar; sınıfı okunamayanları ve kaydı olanları atlar. */
export async function enrollStudents(students: { id: string; className: string; classId: string | null }[]) {
  const year = await getActiveEducationYear()
  if (!year) return

  const data = students.flatMap((s) => {
    const grade = parseGrade(s.className)
    return grade === null
      ? []
      : [{
          studentId: s.id,
          educationYearId: year.id,
          classId: s.classId,
          className: s.className,
          grade,
          gradeType: gradeTypeOf(s.className),
        }]
  })
  await prisma.studentEnrollment.createMany({ data, skipDuplicates: true })
}
