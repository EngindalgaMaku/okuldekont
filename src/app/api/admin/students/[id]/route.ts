import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { validateAuthAndRole } from '@/middleware/auth'
import { classKey, parseClassName } from '@/lib/class-name'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Auth check
  const authResult = await validateAuthAndRole(request, ['ADMIN'])
  if (!authResult.success) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status })
  }

  try {
    const { id } = await params
    
    const student = await prisma.student.findUnique({
      where: { id },
      include: {
        alan: {
          select: {
            id: true,
            name: true
          }
        },
        enrollments: {
          where: {
            status: 'ACTIVE'
          },
          orderBy: {
            enrollmentDate: 'desc'
          },
          take: 1,
          include: {
            educationYear: {
              select: {
                id: true,
                year: true,
                active: true
              }
            }
          }
        }
      }
    })

    if (!student) {
      return NextResponse.json(
        { error: 'Student not found' },
        { status: 404 }
      )
    }

    const currentEnrollment = student.enrollments[0]

    return NextResponse.json({
      id: student.id,
      name: student.name,
      surname: student.surname,
      number: student.number,
      className: student.className,
      tcNo: student.tcNo,
      phone: student.phone,
      email: student.email,
      parentName: student.parentName,
      parentPhone: student.parentPhone,
      alanId: student.alanId,
      alan: student.alan,
      currentEnrollment: currentEnrollment ? {
        id: currentEnrollment.id,
        grade: currentEnrollment.grade,
        gradeType: currentEnrollment.gradeType,
        enrollmentStatus: currentEnrollment.status,
        enrollmentDate: currentEnrollment.enrollmentDate,
        educationYear: currentEnrollment.educationYear
      } : null
    })
  } catch (error) {
    console.error('Error fetching student:', error)
    return NextResponse.json(
      { error: 'Failed to fetch student' },
      { status: 500 }
    )
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Auth check
  const authResult = await validateAuthAndRole(request, ['ADMIN'])
  if (!authResult.success) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status })
  }

  try {
    const { id } = await params
    const {
      name,
      surname,
      className,
      number,
      tcNo,
      phone,
      email,
      parentName,
      parentPhone,
      alanId
    } = await request.json()

    if (!name || !surname || !className) {
      return NextResponse.json(
        { error: 'Name, surname, and className are required' },
        { status: 400 }
      )
    }

    // Get current student data to check for changes
    const currentStudent = await prisma.student.findUnique({
      where: { id },
      include: {
        enrollments: {
          include: { educationYear: { select: { year: true } } }
        }
      }
    })

    if (!currentStudent) {
      return NextResponse.json(
        { error: 'Öğrenci bulunamadı' },
        { status: 404 }
      )
    }

    // Get current active education year
    const activeEducationYear = await prisma.egitimYili.findFirst({
      where: { active: true }
    })

    if (!activeEducationYear) {
      return NextResponse.json(
        { error: 'Aktif eğitim yılı bulunamadı' },
        { status: 400 }
      )
    }

    const trimmedClassName = className.trim()
    const newAlanId = alanId || currentStudent.alanId
    const { grade, gradeType } = parseClassName(trimmedClassName)
    const now = new Date()

    // Start transaction to update student and create enrollment history
    const result = await prisma.$transaction(async (tx) => {
      const classes = await tx.class.findMany({
        where: { alanId: newAlanId },
        select: { id: true, name: true }
      })
      const classId =
        classes.find((c) => classKey(c.name) === classKey(trimmedClassName))?.id ?? null

      // Update student basic info
      const updatedStudent = await tx.student.update({
        where: { id },
        data: {
          name: name.trim(),
          surname: surname.trim(),
          className: trimmedClassName,
          classId,
          number: number?.trim() || null,
          tcNo: tcNo?.trim() || null,
          phone: phone?.trim() || null,
          email: email?.trim() || null,
          parentName: parentName?.trim() || null,
          parentPhone: parentPhone?.trim() || null,
          alanId: newAlanId
        }
      })

      // Öğrencinin her eğitim yılı için tek sınıf kaydı vardır. Sınıf değişikliği, öğrencinin
      // devam eden kaydına işlenir; yeni kayıt yalnızca bu yılın kaydı hiç yoksa açılır.
      const enrollments = currentStudent.enrollments
      const thisYear = enrollments.find((e) => e.educationYearId === activeEducationYear.id)
      const later = enrollments.find(
        (e) => e.status === 'ACTIVE' && e.educationYear.year > activeEducationYear.year
      )
      const target = thisYear?.status === 'ACTIVE' ? thisYear : later

      if (target) {
        const enrollmentChanged =
          target.className !== trimmedClassName ||
          target.classId !== classId ||
          target.gradeType !== gradeType ||
          (grade !== null && target.grade !== grade)

        if (enrollmentChanged) {
          await tx.studentEnrollment.update({
            where: { id: target.id },
            data: {
              className: trimmedClassName,
              classId,
              gradeType,
              ...(grade !== null ? { grade } : {})
            }
          })
        }
      } else if (!thisYear && grade !== null) {
        await tx.studentEnrollment.updateMany({
          where: {
            studentId: id,
            status: 'ACTIVE',
            educationYear: { year: { lt: activeEducationYear.year } }
          },
          data: { status: 'PROMOTED', promotionDate: now }
        })
        await tx.studentEnrollment.create({
          data: {
            studentId: id,
            educationYearId: activeEducationYear.id,
            className: trimmedClassName,
            classId,
            grade,
            gradeType,
            enrollmentDate: now,
            status: 'ACTIVE'
          }
        })
      }

      return updatedStudent
    })

    return NextResponse.json({
      id: result.id,
      ad: result.name,
      soyad: result.surname,
      no: result.number || '',
      sinif: result.className,
      alanId: result.alanId,
      tcNo: result.tcNo,
      phone: result.phone,
      email: result.email,
      parentName: result.parentName,
      parentPhone: result.parentPhone
    })
  } catch (error) {
    console.error('Student update error:', error)
    return NextResponse.json(
      { error: 'Öğrenci güncellenirken hata oluştu' },
      { status: 500 }
    )
  }
}