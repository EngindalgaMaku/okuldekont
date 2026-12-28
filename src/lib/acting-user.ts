import { getToken } from "next-auth/jwt";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSystemUserId } from "@/lib/system-user";

/**
 * İşlem geçmişine yazılacak gerçek User.id değerini oturumdan bulur.
 *
 * Oturumdaki kimlik role göre farklı tabloyu gösterir: yöneticide User.id,
 * öğretmende TeacherProfile.id, işletmede CompanyProfile.id. Yönetici bir
 * öğretmen adına oturum açtıysa işlemi yapan kişi yöneticidir.
 *
 * İstek gövdesinden gelen kullanıcı kimliklerine güvenilmez. Sistem kullanıcısı
 * yalnızca oturum bir User kaydına bağlanamadığında kullanılır.
 */
export async function getActingUserId(request: Request): Promise<string> {
  const token = await getToken({
    req: request as NextRequest,
    secret: process.env.NEXTAUTH_SECRET,
    secureCookie: process.env.NODE_ENV === "production",
  });

  if (token) {
    const userId = await resolveUserId({
      sub: token.sub,
      role: token.role as string | undefined,
      impersonatedBy: token.impersonatedBy as string | undefined,
    });
    if (userId) return userId;
  }

  return getSystemUserId();
}

export async function resolveUserId(session: {
  sub?: string;
  role?: string;
  impersonatedBy?: string;
}): Promise<string | null> {
  if (session.impersonatedBy) {
    const admin = await prisma.user.findUnique({
      where: { email: session.impersonatedBy },
      select: { id: true },
    });
    if (admin) return admin.id;
  }

  if (!session.sub) return null;

  if (session.role === "TEACHER") {
    const teacher = await prisma.teacherProfile.findUnique({
      where: { id: session.sub },
      select: { userId: true },
    });
    return teacher?.userId ?? null;
  }

  if (session.role === "COMPANY") {
    const company = await prisma.companyProfile.findUnique({
      where: { id: session.sub },
      select: { userId: true },
    });
    return company?.userId ?? null;
  }

  const user = await prisma.user.findUnique({
    where: { id: session.sub },
    select: { id: true },
  });
  return user?.id ?? null;
}
