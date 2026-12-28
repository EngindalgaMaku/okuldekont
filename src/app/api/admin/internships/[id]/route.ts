import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { StajStatus } from '@prisma/client';
import { auditActions } from '@/lib/audit-trail';
import { getActiveEducationYearId } from '@/lib/education-year';
import { getCurrentUserId } from '@/lib/current-user';
import { syncAfterInternshipEnd } from '@/lib/internship-links';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const internship = await prisma.staj.findUnique({
      where: { id },
      include: {
        student: {
          include: {
            alan: true
          }
        },
        company: true,
        teacher: true,
        educationYear: true
      }
    });

    if (!internship) {
      return NextResponse.json(
        { error: 'Staj bulunamadı' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      internship
    });

  } catch (error) {
    console.error('Get internship error:', error);
    return NextResponse.json(
      { error: 'Staj bilgileri alınırken hata oluştu' },
      { status: 500 }
    );
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return handleInternshipUpdate(request, params);
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return handleInternshipUpdate(request, params);
}

async function handleInternshipUpdate(
  request: NextRequest,
  params: Promise<{ id: string }>
) {
  const { id } = await params;
  try {
    const {
      status,
      teacherId,
      companyId,
      startDate,
      endDate,
      reason,
      notes,
      terminationDate,
      terminationReason,
      terminationNotes
    } = await request.json();

    const realPerformedBy = await getCurrentUserId();

    // Get current internship data
    const currentInternship = await prisma.staj.findUnique({
      where: { id },
      include: {
        student: true,
        company: true,
        teacher: true,
        educationYear: true
      }
    });

    if (!currentInternship) {
      return NextResponse.json(
        { error: 'Staj bulunamadı' },
        { status: 404 }
      );
    }

    if (status !== undefined && !Object.values(StajStatus).includes(status)) {
      return NextResponse.json({ error: 'Geçersiz staj durumu' }, { status: 400 });
    }

    const newStart = startDate !== undefined ? new Date(startDate) : currentInternship.startDate;
    const newEnd = endDate !== undefined ? new Date(endDate) : currentInternship.endDate;
    const datesChanged = startDate !== undefined || endDate !== undefined;
    if (datesChanged && !(newStart < newEnd)) {
      return NextResponse.json(
        { error: 'Başlangıç tarihi bitiş tarihinden önce olmalıdır' },
        { status: 400 }
      );
    }
    if (terminationDate && isNaN(new Date(terminationDate).getTime())) {
      return NextResponse.json({ error: 'Geçersiz fesih tarihi' }, { status: 400 });
    }

    const newStatus: StajStatus = status ?? currentInternship.status;
    const companyChanged = !!companyId && companyId !== currentInternship.companyId;
    const isReactivating = newStatus === 'ACTIVE' && currentInternship.status !== 'ACTIVE';

    const newCompany = companyChanged
      ? await prisma.companyProfile.findUnique({ where: { id: companyId } })
      : null;
    if (companyChanged && !newCompany) {
      return NextResponse.json({ error: 'İşletme bulunamadı' }, { status: 404 });
    }

    if (isReactivating) {
      const otherActive = await prisma.staj.findFirst({
        where: {
          id: { not: id },
          studentId: currentInternship.studentId,
          educationYearId: currentInternship.educationYearId,
          archived: false,
          status: 'ACTIVE'
        },
        include: { company: { select: { name: true } } }
      });
      if (otherActive) {
        return NextResponse.json(
          { error: `Öğrencinin ${otherActive.company.name} işletmesinde zaten aktif stajı var` },
          { status: 409 }
        );
      }
    }

    // İşletme değişirken koordinatör seçilmediyse yeni işletmenin koordinatörü geçerlidir
    const newTeacherId: string | null =
      teacherId !== undefined
        ? teacherId || null
        : newCompany?.teacherId ?? currentInternship.teacherId;
    const teacherChanged = newTeacherId !== currentInternship.teacherId;

    // Prepare update data
    const updateData: any = {
      lastModifiedBy: realPerformedBy,
      lastModifiedAt: new Date()
    };

    if (status !== undefined) updateData.status = status;
    if (teacherChanged) updateData.teacherId = newTeacherId;
    if (companyChanged) updateData.companyId = companyId;
    if (startDate !== undefined) updateData.startDate = newStart;
    if (endDate !== undefined) updateData.endDate = newEnd;
    if (currentInternship.status === 'TERMINATED' && newStatus !== 'TERMINATED') {
      // Fesih geri alındı
      updateData.terminationDate = null;
      updateData.terminatedBy = null;
      updateData.terminationReason = null;
      updateData.terminationNotes = null;
      updateData.terminationDocumentId = null;
    }

    // Fesih: tarih, neden ve notlar staj kaydına yazılmalı (önceden bu alanlar yok sayılıyordu)
    const isTerminating = status === 'TERMINATED' && currentInternship.status !== 'TERMINATED';
    if (isTerminating) {
      updateData.terminationDate = terminationDate ? new Date(terminationDate) : new Date();
      updateData.terminatedBy = realPerformedBy;
      if (terminationReason !== undefined) updateData.terminationReason = terminationReason || null;
      if (terminationNotes !== undefined) updateData.terminationNotes = terminationNotes || null;
    } else if (terminationDate !== undefined && (status ?? currentInternship.status) === 'TERMINATED') {
      updateData.terminationDate = terminationDate ? new Date(terminationDate) : null;
    }

    // Determine the action type based on what's being updated
    let action: string = auditActions.UPDATED;
    if (status && status !== currentInternship.status) {
      if (status === 'COMPLETED') action = auditActions.COMPLETED;
      else if (status === 'TERMINATED') action = auditActions.TERMINATED;
      else if (status === 'ACTIVE') action = auditActions.REACTIVATED;
    } else if (companyChanged) {
      action = auditActions.COMPANY_CHANGED;
    } else if (teacherChanged) {
      action = auditActions.TEACHER_CHANGED;
    }

    const targetCompanyId: string = companyChanged ? companyId : currentInternship.companyId;
    // Koordinatör işletme bazındadır; yalnızca aktif dönemdeki aktif stajlar işletme kartını etkiler
    const affectsCompany =
      newStatus === 'ACTIVE' &&
      !currentInternship.archived &&
      currentInternship.educationYearId === (await getActiveEducationYearId());

    const result = await prisma.$transaction(async (tx) => {
      const updatedInternship = await tx.staj.update({
        where: { id },
        data: updateData,
        include: {
          student: {
            include: {
              alan: true
            }
          },
          company: true,
          teacher: true,
          educationYear: true
        }
      });

      if (affectsCompany) {
        if (companyChanged || isReactivating) {
          await tx.student.update({
            where: { id: currentInternship.studentId },
            data: { companyId: targetCompanyId }
          });
        }

        if (newTeacherId && (teacherChanged || companyChanged || isReactivating)) {
          await tx.companyProfile.updateMany({
            where: { id: targetCompanyId, OR: [{ teacherId: null }, { teacherId: { not: newTeacherId } }] },
            data: { teacherId: newTeacherId, teacherAssignedAt: new Date() }
          });

          // Aynı işletmedeki diğer aktif stajların koordinatörünü de eşitle
          const others = await tx.staj.findMany({
            where: {
              id: { not: id },
              companyId: targetCompanyId,
              educationYearId: currentInternship.educationYearId,
              archived: false,
              status: 'ACTIVE',
              OR: [{ teacherId: null }, { teacherId: { not: newTeacherId } }]
            }
          });
          for (const other of others) {
            await tx.staj.update({
              where: { id: other.id },
              data: {
                teacherId: newTeacherId,
                lastModifiedBy: realPerformedBy,
                lastModifiedAt: new Date()
              }
            });
            await tx.internshipHistory.create({
              data: {
                internshipId: other.id,
                action: auditActions.TEACHER_CHANGED,
                previousData: JSON.stringify({ teacherId: other.teacherId }),
                newData: JSON.stringify({ teacherId: newTeacherId }),
                performedBy: realPerformedBy,
                reason: reason || 'Koordinatör değişikliği',
                notes: 'İşletme genelinde koordinatör değişikliği yapıldı'
              }
            });
          }

          if (teacherChanged || others.length > 0) {
            await tx.teacherAssignmentHistory.create({
              data: {
                companyId: targetCompanyId,
                previousTeacherId: companyChanged ? newCompany?.teacherId : currentInternship.teacherId,
                teacherId: newTeacherId,
                assignedBy: realPerformedBy,
                reason: reason || 'Koordinatör değişikliği'
              }
            });
          }
        }
      }

      // Eski işletmenin ve öğrenci kartının bağlantılarını kalan stajlara göre düzelt
      if (isTerminating || companyChanged) {
        await syncAfterInternshipEnd(tx, currentInternship);
      }

      // Create audit trail history record
      await tx.internshipHistory.create({
        data: {
          internshipId: id,
          action: action as any,
          previousData: JSON.stringify({
            status: currentInternship.status,
            teacherId: currentInternship.teacherId,
            companyId: currentInternship.companyId,
            startDate: currentInternship.startDate,
            endDate: currentInternship.endDate,
            terminationDate: currentInternship.terminationDate
          }),
          newData: JSON.stringify(updateData),
          performedBy: realPerformedBy,
          reason: reason || (isTerminating && terminationReason
            ? `Staj fesih edildi: ${terminationReason}`
            : `Staj durumu güncellendi: ${action}`),
          notes: notes ?? (isTerminating
            ? `Fesih Tarihi: ${updateData.terminationDate.toLocaleDateString('tr-TR')}${terminationNotes ? ` | Notlar: ${terminationNotes}` : ''}`
            : undefined)
        }
      });

      return updatedInternship;
    });

    return NextResponse.json({
      success: true,
      message: 'Staj başarıyla güncellendi',
      internship: result
    });

  } catch (error) {
    console.error('Update internship error:', error);
    return NextResponse.json(
      { error: 'Staj güncellenirken hata oluştu' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const { reason = 'Staj kaydı silindi' } = await request.json().catch(() => ({}));
    const performedBy = await getCurrentUserId();

    const currentInternship = await prisma.staj.findUnique({
      where: { id },
      include: {
        company: { select: { name: true } },
        _count: { select: { dekontlar: true, monthlyPayments: true } }
      }
    });

    if (!currentInternship) {
      return NextResponse.json(
        { error: 'Staj bulunamadı' },
        { status: 404 }
      );
    }

    // Mali kayıtlar staja bağlıdır; staj silinirse sahipsiz kalırlar
    const { _count, company, ...internshipData } = currentInternship;
    if (_count.dekontlar > 0 || _count.monthlyPayments > 0) {
      return NextResponse.json(
        {
          error: `Bu staja bağlı ${_count.dekontlar} dekont ve ${_count.monthlyPayments} ödeme kaydı var, silinemez. Stajı bitirmek için fesih işlemini kullanın.`
        },
        { status: 409 }
      );
    }

    await prisma.$transaction(async (tx) => {
      // Stajın kendi geçmişi onunla birlikte silinir; iz öğrenci geçmişinde kalır
      await tx.studentHistory.create({
        data: {
          studentId: currentInternship.studentId,
          changeType: 'OTHER_UPDATE',
          fieldName: 'internship_deleted',
          previousValue: JSON.stringify(internshipData),
          newValue: null,
          changedBy: performedBy,
          reason,
          notes: `${company.name} işletmesindeki staj kaydı silindi`
        }
      });

      await tx.staj.delete({ where: { id } });
      await syncAfterInternshipEnd(tx, currentInternship);
    });

    return NextResponse.json({
      success: true,
      message: 'Staj başarıyla silindi'
    });

  } catch (error) {
    console.error('Delete internship error:', error);
    return NextResponse.json(
      { error: 'Staj silinirken hata oluştu' },
      { status: 500 }
    );
  }
}