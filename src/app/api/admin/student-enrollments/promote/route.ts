import { NextRequest, NextResponse } from 'next/server';
import type { EgitimYili } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import {
  classKey,
  nextClassName,
  nextEducationYear
} from '@/lib/class-name';

const LAST_GRADE = 12;

class PromotionError extends Error {}

/** Hedef yılı bulur; seçilmediyse kaynak yıldan sonraki yılı kullanır (yoksa null döner). */
async function findTargetYear(source: EgitimYili, targetId?: string) {
  if (targetId) {
    const target = await prisma.egitimYili.findUnique({ where: { id: targetId } });
    if (!target) throw new PromotionError('Hedef eğitim yılı bulunamadı');
    if (target.year <= source.year) {
      throw new PromotionError('Hedef eğitim yılı kaynak yıldan sonra olmalıdır');
    }
    return { target, targetName: target.year };
  }

  const targetName = nextEducationYear(source.year);
  if (!targetName) {
    throw new PromotionError(
      `"${source.year}" yılından sonraki yıl hesaplanamadı. Hedef yılı listeden seçin.`
    );
  }
  const target = await prisma.egitimYili.findUnique({ where: { year: targetName } });
  return { target, targetName };
}

const plusOneYear = (date: Date | null) => {
  if (!date) return null;
  const next = new Date(date);
  next.setFullYear(next.getFullYear() + 1);
  return next;
};

function getActiveEnrollments(educationYearId: string) {
  return prisma.studentEnrollment.findMany({
    where: { educationYearId, status: 'ACTIVE', archived: false },
    include: {
      student: { select: { id: true, name: true, surname: true, alanId: true } }
    },
    orderBy: [{ grade: 'asc' }, { className: 'asc' }, { student: { name: 'asc' } }]
  });
}

type Enrollment = Awaited<ReturnType<typeof getActiveEnrollments>>[number];

function buildPreview(enrollments: Enrollment[], sourceYear: string) {
  const groups = new Map<string, any>();
  for (const enrollment of enrollments) {
    const graduates = enrollment.grade >= LAST_GRADE;
    const key = `${enrollment.className}|${enrollment.gradeType}|${enrollment.grade}`;
    if (!groups.has(key)) {
      groups.set(key, {
        current_grade: enrollment.className,
        current_grade_type: enrollment.gradeType,
        new_grade: graduates
          ? 'Mezun'
          : nextClassName(enrollment.className, enrollment.grade + 1),
        new_grade_type: enrollment.gradeType,
        student_count: 0,
        students: []
      });
    }
    const group = groups.get(key);
    group.student_count++;
    group.students.push({
      id: enrollment.student.id,
      name: `${enrollment.student.name} ${enrollment.student.surname}`,
      current_enrollment: {
        grade: String(enrollment.grade),
        grade_type: enrollment.gradeType,
        education_year: sourceYear
      }
    });
  }
  return Array.from(groups.values());
}

// POST - Sınıf yükseltme önizlemesi (preview: true) veya uygulaması
export async function POST(request: NextRequest) {
  try {
    const { education_year_id, target_year_id, preview } = await request.json();

    if (!education_year_id) {
      return NextResponse.json(
        { success: false, error: 'Kaynak eğitim yılı gerekli' },
        { status: 400 }
      );
    }

    const source = await prisma.egitimYili.findUnique({
      where: { id: education_year_id }
    });
    if (!source) {
      return NextResponse.json(
        { success: false, error: 'Kaynak eğitim yılı bulunamadı' },
        { status: 404 }
      );
    }

    const { target: existingTarget, targetName } = await findTargetYear(source, target_year_id);
    const enrollments = await getActiveEnrollments(source.id);

    // Hiçbir yılda sınıf kaydı olmayan öğrenciler yükseltmeye giremez: ekranda uyarı gösterilir
    const missing = await prisma.student.findMany({
      where: { enrollments: { none: {} } },
      select: { name: true, surname: true, className: true },
      orderBy: [{ className: 'asc' }, { name: 'asc' }]
    });
    const not_enrolled = missing.map((s) => `${s.name} ${s.surname} (${s.className})`);

    if (preview) {
      return NextResponse.json({
        success: true,
        preview: buildPreview(enrollments, source.year),
        target_year: { year: targetName, exists: Boolean(existingTarget) },
        not_enrolled
      });
    }

    if (enrollments.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Yükseltilecek aktif sınıf kaydı yok' },
        { status: 400 }
      );
    }

    // Yeni yıl pasif açılır; aktif yılı değiştirmek ayrı bir karardır
    const target =
      existingTarget ??
      (await prisma.egitimYili.create({
        data: {
          year: targetName,
          startDate: plusOneYear(source.startDate),
          endDate: plusOneYear(source.endDate),
          active: false
        }
      }));

    const classes = await prisma.class.findMany({
      select: { id: true, name: true, alanId: true }
    });
    const classIds = new Map(classes.map((c) => [`${c.alanId}|${classKey(c.name)}`, c.id]));

    const result = {
      promoted_count: 0,
      graduated_count: 0,
      already_enrolled_count: 0,
      errors: [] as Array<{ studentId: string; studentName: string; error: string }>
    };

    for (const enrollment of enrollments) {
      const now = new Date();
      try {
        if (enrollment.grade >= LAST_GRADE) {
          await prisma.studentEnrollment.update({
            where: { id: enrollment.id },
            data: { status: 'GRADUATED', graduationDate: now }
          });
          result.graduated_count++;
          continue;
        }

        const grade = enrollment.grade + 1;
        const className = nextClassName(enrollment.className, grade);
        const classId =
          classIds.get(`${enrollment.student.alanId}|${classKey(className)}`) ?? null;

        const outcome = await prisma.$transaction(async (tx) => {
          await tx.studentEnrollment.update({
            where: { id: enrollment.id },
            data: { status: 'PROMOTED', promotionDate: now }
          });

          // Öğrenci hedef yıla daha önce (ör. liste aktarımıyla) kaydedildiyse o kayıt korunur
          const existing = await tx.studentEnrollment.findUnique({
            where: {
              studentId_educationYearId: {
                studentId: enrollment.studentId,
                educationYearId: target.id
              }
            },
            select: { id: true }
          });
          if (existing) return 'existing' as const;

          await tx.studentEnrollment.create({
            data: {
              studentId: enrollment.studentId,
              educationYearId: target.id,
              classId,
              className,
              grade,
              gradeType: enrollment.gradeType,
              status: 'ACTIVE',
              notes: `${enrollment.className} sınıfından yükseltildi`
            }
          });
          await tx.student.update({
            where: { id: enrollment.studentId },
            data: { className, classId }
          });
          return 'promoted' as const;
        });

        if (outcome === 'promoted') result.promoted_count++;
        else result.already_enrolled_count++;
      } catch (error) {
        console.error('Sınıf yükseltme hatası:', enrollment.studentId, error);
        result.errors.push({
          studentId: enrollment.studentId,
          studentName: `${enrollment.student.name} ${enrollment.student.surname}`,
          error: 'Sınıf kaydı yükseltilemedi'
        });
      }
    }

    return NextResponse.json({
      success: true,
      ...result,
      new_year_created: !existingTarget,
      target_year: { id: target.id, year: target.year },
      not_enrolled
    });
  } catch (error) {
    if (error instanceof PromotionError) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }
    console.error('Bulk promotion error:', error);
    return NextResponse.json(
      { success: false, error: 'Sınıf yükseltme sırasında hata oluştu' },
      { status: 500 }
    );
  }
}
