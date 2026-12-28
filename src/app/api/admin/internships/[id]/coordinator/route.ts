import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auditActions } from '@/lib/audit-trail';
import { getActingUserId } from '@/lib/acting-user';
import { getActiveEducationYearId } from '@/lib/education-year';

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { teacherId } = await request.json();

    if (!teacherId) {
      return NextResponse.json(
        { error: 'Öğretmen ID gerekli' },
        { status: 400 }
      );
    }

    // Mevcut stajı al
    const currentInternship = await prisma.staj.findUnique({
      where: { id },
      include: {
        student: true,
        company: true,
        teacher: true
      }
    });

    if (!currentInternship) {
      return NextResponse.json(
        { error: 'Staj bulunamadı' },
        { status: 404 }
      );
    }

    // Yeni öğretmeni al
    const newTeacher = await prisma.teacherProfile.findUnique({
      where: { id: teacherId }
    });

    if (!newTeacher) {
      return NextResponse.json(
        { error: 'Öğretmen bulunamadı' },
        { status: 404 }
      );
    }

    // Aynı işletmedeki aktif eğitim yılına ait tüm aktif ve arşivlenmemiş stajları bul
    const activeEducationYearId = await getActiveEducationYearId();
    const companyInternships = await prisma.staj.findMany({
      where: {
        companyId: currentInternship.companyId,
        educationYearId: activeEducationYearId,
        archived: false,
        status: 'ACTIVE'
      },
      include: {
        student: true,
        teacher: true
      }
    });

    const actingUserId = await getActingUserId(request);

    // Transaction ile işletme koordinatörünü ve tüm stajları birlikte güncelle
    const result = await prisma.$transaction(async (tx) => {
      // İşletme kartındaki koordinatörü de güncelle
      await tx.companyProfile.update({
        where: { id: currentInternship.companyId },
        data: {
          teacherId,
          teacherAssignedAt: new Date()
        }
      });

      // Tüm stajları yeni koordinatöre ata
      const updatedInternships = await Promise.all(
        companyInternships.map(async (internship) => {
          // Eski koordinatör bilgisini kaydet
          if (internship.teacherId && internship.teacherId !== teacherId) {
            await tx.teacherAssignmentHistory.create({
              data: {
                companyId: internship.companyId,
                previousTeacherId: internship.teacherId,
                teacherId: teacherId,
                assignedAt: new Date(),
                assignedBy: actingUserId,
                reason: 'Koordinatör değişikliği'
              }
            });
          }

          // Stajı güncelle
          const updated = await tx.staj.update({
            where: { id: internship.id },
            data: {
              teacherId,
              lastModifiedBy: actingUserId,
              lastModifiedAt: new Date()
            },
            include: {
              student: true,
              company: true,
              teacher: true
            }
          });

          // Audit trail oluştur
          await tx.internshipHistory.create({
            data: {
              internshipId: internship.id,
              action: auditActions.TEACHER_CHANGED,
              previousData: JSON.stringify({
                teacherId: internship.teacherId,
                status: internship.status
              }),
              newData: JSON.stringify({
                teacherId: teacherId,
                status: internship.status
              }),
              performedBy: actingUserId,
              reason: `Koordinatör değişikliği: ${internship.teacher?.name || 'Bilinmeyen'} -> ${newTeacher.name}`,
              notes: `İşletme genelinde koordinatör değişikliği yapıldı`
            }
          });

          return updated;
        })
      );

      return updatedInternships;
    });

    return NextResponse.json({
      success: true,
      message: `${companyInternships.length} stajın koordinatörü başarıyla güncellendi`,
      updatedInternships: result
    });

  } catch (error) {
    console.error('Koordinatör güncelleme hatası:', error);
    return NextResponse.json(
      { error: 'Koordinatör güncellenirken hata oluştu' },
      { status: 500 }
    );
  }
}
