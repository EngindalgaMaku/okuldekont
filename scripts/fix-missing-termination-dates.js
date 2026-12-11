/**
 * Fesih edilmiş (TERMINATED) ama fesih tarihi boş kalmış stajları bulur.
 *
 * Neden: Stajlar sayfasındaki "Fesih Et" işlemi PATCH /api/admin/internships/[id]
 * üzerinden gidiyordu ve bu endpoint fesih tarihini/nedenini yok sayıyordu.
 *
 * Kullanım:
 *   node scripts/fix-missing-termination-dates.js           -> sadece listeler (değişiklik yapmaz)
 *   node scripts/fix-missing-termination-dates.js --apply   -> boş tarihleri, fesih işleminin
 *        sistemde yapıldığı ana (staj geçmişindeki TERMINATED kaydı) göre doldurur.
 *
 * Not: Kullanıcının girdiği asıl tarih kaydedilmediği için geri getirilemez. --apply
 * işlem tarihini kullanır; gerçek fesih tarihi farklıysa Stajlar > Fesih Tarihi Düzenle
 * ile düzeltilmelidir.
 */
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const apply = process.argv.includes('--apply');

async function main() {
  const stajlar = await prisma.staj.findMany({
    where: { status: 'TERMINATED', terminationDate: null },
    include: {
      student: { select: { name: true, surname: true, companyId: true } },
      company: { select: { name: true } },
      history: {
        where: { action: 'TERMINATED' },
        orderBy: { performedAt: 'desc' },
        take: 1,
      },
    },
  });

  console.log(`Fesih tarihi boş olan staj sayısı: ${stajlar.length}`);
  if (stajlar.length === 0) return;

  for (const s of stajlar) {
    const islemTarihi = s.history[0]?.performedAt || s.lastModifiedAt;
    console.log(
      `- ${s.student.name} ${s.student.surname} | ${s.company.name} | işlem tarihi: ${
        islemTarihi ? new Date(islemTarihi).toLocaleDateString('tr-TR') : 'bilinmiyor'
      }${s.student.companyId === s.companyId ? ' | UYARI: öğrenci hâlâ bu işletmeye bağlı' : ''}`
    );

    if (apply && islemTarihi) {
      await prisma.staj.update({
        where: { id: s.id },
        data: { terminationDate: new Date(islemTarihi) },
      });
    }
  }

  console.log(apply ? '\nTarihler dolduruldu.' : '\nDeğişiklik yapılmadı. Doldurmak için --apply ile çalıştırın.');
  console.log('Öğrenci-işletme bağlantıları için: node scripts/fix-terminated-student-companies.js');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
