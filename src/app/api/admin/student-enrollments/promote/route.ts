import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateAuthAndRole } from '@/middleware/auth'
import { nextEducationYearName, promotedClass } from '@/lib/class-grade'

const plusOneYear = (date: Date | null) => {
  if (!date) return null
  const next = new Date(date)
  next.setUTCFullYear(next.getUTCFullYear() + 1)
  return next
}

// POST - Sınıf yükseltme. preview: true ise yalnızca önizleme döner, kayıt değiştirmez.
export async function POST(request: NextRequest) {
  const auth = await validateAuthAndRole(request, ['ADMIN'])
  if (!auth.success) {
    return NextResponse.json({ error: auth.error }, { status: auth.status })
  }

  try {
    const { education_year_id, target_year_id, preview } = await request.json()

    const source = education_year_id
      ? await prisma.egitimYili.findUnique({ where: { id: education_year_id } })
      : null
    if (!source) {
      return NextResponse.json({ error: 'Kaynak eğitim yılı bulunamadı' }, { status: 400 })
    }

    const targetName = nextEducationYearName(source.year)
    let target = target_year_id
      ? await prisma.egitimYili.findUnique({ where: { id: target_year_id } })
      : targetName
      ? await prisma.egitimYili.findUnique({ where: { year: targetName } })
      : null

    if (!target && (target_year_id || !targetName)) {
      return NextResponse.json({ error: 'Hedef eğitim yılı bulunamadı, listeden seçin' }, { status: 400 })
    }
    if (target && (target.year <= source.year || target.archived)) {
      return NextResponse.json(
        { error: 'Hedef eğitim yılı kaynak yıldan sonra olmalı ve arşivlenmemiş olmalıdır' },
        { status: 400 }
      )
    }

    const enrollments = await prisma.studentEnrollment.findMany({
      where: { educationYearId: source.id, status: 'ACTIVE' },
      include: { student: { select: { id: true, name: true, surname: true, className: true, alanId: true } } },
      orderBy: [{ grade: 'asc' }, { className: 'asc' }, { student: { name: 'asc' } }],
    })
    const withoutEnrollment = await prisma.student.count({ where: { enrollments: { none: {} } } })

    if (preview) {
      const groups = new Map<string, any>()
      for (const e of enrollments) {
        const next = promotedClass(e, e.student.className)
        const newGrade = next ? next.className : 'Mezun'
        const key = `${e.className}|${e.gradeType}|${newGrade}`
        const group = groups.get(key) ?? {
          current_grade: e.className,
          current_grade_type: e.gradeType,
          new_grade: newGrade,
          new_grade_type: e.gradeType,
          student_count: 0,
          students: [],
        }
        group.student_count++
        group.students.push({
          id: e.student.id,
          name: `${e.student.name} ${e.student.surname}`,
          current_enrollment: { grade: String(e.grade), grade_type: e.gradeType, education_year: source.year },
        })
        groups.set(key, group)
      }
      return NextResponse.json({
        success: true,
        preview: Array.from(groups.values()),
        target_year: { year: target?.year ?? targetName },
        without_enrollment_count: withoutEnrollment,
      })
    }

    let newYearCreated = false
    if (!target) {
      target = await prisma.egitimYili.create({
        data: {
          year: targetName!,
          startDate: plusOneYear(source.startDate),
          endDate: plusOneYear(source.endDate),
          active: false,
        },
      })
      newYearCreated = true
    }
    const targetYear = target

    let promoted = 0
    let graduated = 0
    const errors: { studentName: string; error: string }[] = []
    const now = new Date()

    for (const e of enrollments) {
      try {
        const next = promotedClass(e, e.student.className)
        if (!next) {
          await prisma.studentEnrollment.update({
            where: { id: e.id },
            data: { status: 'GRADUATED', graduationDate: now },
          })
          graduated++
          continue
        }

        await prisma.$transaction(async (tx) => {
          const classId =
            (await tx.class.findFirst({
              where: { name: next.className, alanId: e.student.alanId },
              select: { id: true },
            }))?.id ?? null

          await tx.studentEnrollment.update({
            where: { id: e.id },
            data: { status: 'PROMOTED', promotionDate: now },
          })

          // Hedef yılda kaydı zaten açılmışsa (ör. Excel ile) ona dokunma
          const existing = await tx.studentEnrollment.findUnique({
            where: { studentId_educationYearId: { studentId: e.studentId, educationYearId: targetYear.id } },
          })
          if (existing) return

          await tx.studentEnrollment.create({
            data: {
              studentId: e.studentId,
              educationYearId: targetYear.id,
              classId,
              className: next.className,
              grade: next.grade,
              gradeType: e.gradeType,
              notes: `${e.className} sınıfından yükseltildi`,
            },
          })
          await tx.student.update({
            where: { id: e.studentId },
            data: { className: next.className, classId },
          })
        })
        promoted++
      } catch (error) {
        console.error('Sınıf yükseltme hatası:', e.studentId, error)
        errors.push({
          studentName: `${e.student.name} ${e.student.surname}`,
          error: 'Kayıt güncellenemedi',
        })
      }
    }

    return NextResponse.json({
      success: true,
      promoted_count: promoted,
      graduated_count: graduated,
      new_year_created: newYearCreated,
      target_year: { id: targetYear.id, year: targetYear.year },
      without_enrollment_count: withoutEnrollment,
      errors,
    })
  } catch (error) {
    console.error('Sınıf yükseltme hatası:', error)
    return NextResponse.json({ error: 'Sınıf yükseltme sırasında hata oluştu' }, { status: 500 })
  }
}
