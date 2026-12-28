import { unlink } from "fs/promises";
import path from "path";
import { prisma } from "@/lib/prisma";
import { resolveFileInDir } from "@/lib/safe-path";

type UploadKind = "dekontlar" | "belgeler";

/**
 * Kaydı silinmiş bir dekont ya da belgenin dosyasını diskten kaldırır.
 * Kayıt veritabanından silindikten SONRA çağrılmalıdır.
 *
 * Eski yüklemelerde birden fazla kayıt aynı dosya adını paylaşabiliyor; dosyayı
 * kullanan başka bir kayıt varsa dosya yerinde bırakılır.
 */
export async function removeUploadedFile(
  kind: UploadKind,
  fileUrl: string | null | undefined
): Promise<boolean> {
  if (!fileUrl) return false;

  try {
    const stillUsed =
      kind === "dekontlar"
        ? await prisma.dekont.count({ where: { fileUrl } })
        : await prisma.belge.count({ where: { dosyaUrl: fileUrl } });
    if (stillUsed > 0) return false;

    const filePath = resolveFileInDir(
      path.join(process.cwd(), "public", "uploads", kind),
      path.basename(fileUrl)
    );
    if (!filePath) return false;

    await unlink(filePath);
    return true;
  } catch (error) {
    // Dosya silinemese de kayıt silinmiştir; işlem başarısız sayılmaz
    console.warn("Yüklenen dosya silinemedi:", fileUrl, error);
    return false;
  }
}
