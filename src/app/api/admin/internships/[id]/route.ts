import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auditActions } from '@/lib/audit-trail';
import { getActingUserId } from '@/lib/acting-user';
import { StajStatus } from '@prisma/client';
import {
  InternshipRuleError,
  assertDateRange,
  assertNoActiveInternship,
  assertTerminationDate,
  clip,
  deleteInternship,
  parseDate,
  releaseAfterTermination,
  releaseCompanyIfEmpty
} from '@/lib/internship-rules';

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

const internshipInclude = {
  student: {
    include: {
      alan: true
    }
  },
  company: true,
  teacher: true,
  educationYear: true
} as const;

async function handleInternshipUpdate(
  request: NextRequest,
  params: Promise<{ id: string }>
) {
  const { id } = await params;
  try {
    const {
      status,
      teacherId: requestedTeacherId,
      companyId: requestedCompanyId,
      startDate,
      endDate,
      reason,
      notes,
      terminationDate,
      terminationReason,
      terminationNotes
    } = await request.json();

    const actingUserId = await getActingUserId(request);

    const result = await prisma.$transaction(async (tx) => {
      const current = await tx.staj.findUnique({
        where: { id },
        include: { teacher: true, educationYear: true }
      });

      if (!current) {
        throw new InternshipRuleError('Staj bulunamadı', 404);
      }
      if (status !== undefined && !(status in StajStatus)) {
        throw new InternshipRuleError('Geçersiz staj durumu');
      }

      const newStatus: StajStatus = status ?? current.status;
      const newCompanyId: string = requestedCompanyId || current.companyId;
      const companyChanged = newCompanyId !== current.companyId;

      let newCompany = null;
      if (companyChanged) {
        newCompany = await tx.companyProfile.findUnique({
          where: { id: newCompanyId },
          select: { teacherId: true }
        });
        if (!newCompany) throw new InternshipRuleError('İşletme bulunamadı', 404);
      }

      // İşletme değişip koordinatör belirtilmediyse yeni işletmenin koordinatörü geçerlidir
      const newTeacherId: string | null =
        requestedTeacherId !== undefined
          ? requestedTeacherId || null
          : newCompany?.teacherId ?? current.teacherId;
      const teacherChanged = newTeacherId !== current.teacherId;

      let newTeacher = null;
      if (newTeacherId && teacherChanged) {
        newTeacher = await tx.teacherProfile.findUnique({
          where: { id: newTeacherId },
          select: { name: true, surname: true }
        });
        if (!newTeacher) throw new InternshipRuleError('Öğretmen bulunamadı', 404);
      }

      const newStart = startDate !== undefined
        ? parseDate(startDate, 'Başlangıç tarihi')
        : current.startDate;
      const newEnd = endDate !== undefined
        ? parseDate(endDate, 'Bitiş tarihi')
        : current.endDate;
      if (startDate !== undefined || endDate !== undefined) {
        assertDateRange(newStart, newEnd);
      }

      const isTerminating = newStatus === 'TERMINATED' && current.status !== 'TERMINATED';
      const isReactivating = newStatus === 'ACTIVE' && current.status !== 'ACTIVE';

      const updateData: any = {
        status: newStatus,
        companyId: newCompanyId,
        teacherId: newTeacherId,
        startDate: newStart,
        endDate: newEnd,
        lastModifiedBy: actingUserId,
        lastModifiedAt: new Date()
      };

      if (isTerminating) {
        updateData.terminationDate = terminationDate
          ? parseDate(terminationDate, 'Fesih tarihi')
          : new Date();
        updateData.terminatedBy = actingUserId;
        if (terminationReason !== undefined) updateData.terminationReason = terminationReason || null;
        if (terminationNotes !== undefined) updateData.terminationNotes = terminationNotes || null;
      } else if (newStatus === 'TERMINATED' && terminationDate) {
        updateData.terminationDate = parseDate(terminationDate, 'Fesih tarihi');
      } else if (isReactivating) {
        updateData.terminationDate = null;
        updateData.terminatedBy = null;
        updateData.terminationReason = null;
        updateData.terminationNotes = null;
      }
      if (updateData.terminationDate) {
        assertTerminationDate(updateData.terminationDate, newStart);
      }

      if (isReactivating) {
        await assertNoActiveInternship(tx, current.studentId, current.educationYearId, id);
      }

      let action: string = auditActions.UPDATED;
      if (newStatus !== current.status) {
        if (newStatus === 'COMPLETED') action = auditActions.COMPLETED;
        else if (newStatus === 'TERMINATED') action = auditActions.TERMINATED;
        else if (newStatus === 'ACTIVE') action = auditActions.REACTIVATED;
      } else if (companyChanged) {
        action = auditActions.COMPANY_CHANGED;
      } else if (teacherChanged) {
        action = auditActions.TEACHER_CHANGED;
      }

      const updated = await tx.staj.update({
        where: { id },
        data: updateData,
        include: internshipInclude
      });

      await tx.internshipHistory.create({
        data: {
          internshipId: id,
          action: action as any,
          previousData: JSON.stringify({
            status: current.status,
            teacherId: current.teacherId,
            companyId: current.companyId,
            startDate: current.startDate,
            endDate: current.endDate,
            terminationDate: current.terminationDate
          }),
          newData: JSON.stringify(updateData),
          performedBy: actingUserId,
          reason: clip(reason || (isTerminating && terminationReason
            ? `Staj fesih edildi: ${terminationReason}`
            : `Staj durumu güncellendi: ${action}`)),
          notes: notes
            ? clip(notes)
            : isTerminating
            ? clip(`Fesih Tarihi: ${updateData.terminationDate.toLocaleDateString('tr-TR')}${terminationNotes ? ` | Notlar: ${terminationNotes}` : ''}`)
            : null
        }
      });

      if (isTerminating) {
        await releaseAfterTermination(tx, current);
      } else if (newStatus === 'ACTIVE' && (isReactivating || companyChanged)) {
        await tx.student.update({
          where: { id: current.studentId },
          data: { companyId: newCompanyId }
        });
        if (companyChanged) {
          await releaseCompanyIfEmpty(tx, current.companyId, current.educationYearId);
        }
      }

      // Koordinatör işletmeye bağlıdır: aynı işletmenin aynı yıldaki aktif stajları da güncellenir.
      // Başka eğitim yılının stajlarına dokunulmaz.
      if (teacherChanged && !companyChanged && newStatus === 'ACTIVE') {
        const siblings = await tx.staj.findMany({
          where: {
            companyId: current.companyId,
            educationYearId: current.educationYearId,
            archived: false,
            status: 'ACTIVE',
            id: { not: id }
          }
        });

        for (const sibling of siblings) {
          if (sibling.teacherId === newTeacherId) continue;
          await tx.staj.update({
            where: { id: sibling.id },
            data: {
              teacherId: newTeacherId,
              lastModifiedBy: actingUserId,
              lastModifiedAt: new Date()
            }
          });
          await tx.internshipHistory.create({
            data: {
              internshipId: sibling.id,
              action: auditActions.TEACHER_CHANGED,
              previousData: JSON.stringify({ teacherId: sibling.teacherId, status: sibling.status }),
              newData: JSON.stringify({ teacherId: newTeacherId, status: sibling.status }),
              performedBy: actingUserId,
              reason: clip(reason || 'Koordinatör değişikliği'),
              notes: 'İşletme genelinde koordinatör değişikliği yapıldı'
            }
          });
        }

        await tx.teacherAssignmentHistory.create({
          data: {
            companyId: current.companyId,
            previousTeacherId: current.teacherId,
            teacherId: newTeacherId,
            assignedBy: actingUserId,
            reason: clip(reason || 'Koordinatör değişikliği')
          }
        });

        if (current.educationYear.active) {
          await tx.companyProfile.update({
            where: { id: current.companyId },
            data: {
              teacherId: newTeacherId,
              teacherAssignedAt: newTeacherId ? new Date() : null
            }
          });
        }
      }

      return updated;
    });

    return NextResponse.json({
      success: true,
      message: 'Staj başarıyla güncellendi',
      internship: result
    });

  } catch (error) {
    if (error instanceof InternshipRuleError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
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
    const { reason } = await request.json().catch(() => ({}));
    await deleteInternship(
      id,
      await getActingUserId(request),
      reason || 'Staj kaydı silindi'
    );

    return NextResponse.json({
      success: true,
      message: 'Staj başarıyla silindi'
    });

  } catch (error) {
    if (error instanceof InternshipRuleError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Delete internship error:', error);
    return NextResponse.json(
      { error: 'Staj silinirken hata oluştu' },
      { status: 500 }
    );
  }
}
