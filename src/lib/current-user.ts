import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getSystemUserId } from '@/lib/system-user'

/**
 * İşlem geçmişine yazılacak kullanıcının users.id değerini oturumdan bulur.
 * Tarayıcıdan gelen performedBy/changedBy gibi alanlara güvenilmez.
 * PIN ile giren öğretmen ve işletmelerde oturum ID'si profil ID'sidir; bağlı kullanıcıya çevrilir.
 */
export async function getCurrentUserId(): Promise<string> {
  const session = await getServerSession(authOptions)
  const id = session?.user?.id
  if (!id) return getSystemUserId()

  // Yönetici öğretmen hesabına geçmişse işlemi yapan yöneticidir
  if (session.user.impersonatedBy) {
    const admin = await prisma.user.findUnique({
      where: { email: session.user.impersonatedBy },
      select: { id: true },
    })
    if (admin) return admin.id
  }

  const role = session.user.role
  if (role === 'TEACHER') {
    const teacher = await prisma.teacherProfile.findUnique({ where: { id }, select: { userId: true } })
    return teacher?.userId ?? getSystemUserId()
  }
  if (role === 'COMPANY') {
    const company = await prisma.companyProfile.findUnique({ where: { id }, select: { userId: true } })
    return company?.userId ?? getSystemUserId()
  }

  // Hesap silinmişse geçmiş kaydı yabancı anahtar hatası vermesin
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true } })
  return user?.id ?? getSystemUserId()
}
