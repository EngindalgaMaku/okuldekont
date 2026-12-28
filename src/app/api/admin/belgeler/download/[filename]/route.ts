import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { join } from "path";
import { existsSync } from "fs";
import { readFile } from "fs/promises";
import { resolveFileInDir } from "@/lib/safe-path";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ filename: string }> }
) {
  try {

    const session = await getServerSession(authOptions);

    // Yetki kontrolü - Admin, Öğretmen veya İşletme
    if (
      !session ||
      !["ADMIN", "TEACHER", "COMPANY"].includes(session.user.role)
    ) {
      return NextResponse.json({ error: "Yetkisiz erişim" }, { status: 401 });
    }

    const { filename } = await params;

    // URL decode filename to handle Turkish characters and special characters
    let decodedFilename: string;
    try {
      decodedFilename = decodeURIComponent(filename);
    } catch {
      return NextResponse.json(
        { error: "Geçersiz dosya adı" },
        { status: 400 }
      );
    }

    // Güvenlik kontrolü - çözümlenmiş ad, sadece uploads/belgeler klasöründeki dosyalar
    const filePath = resolveFileInDir(
      join(process.cwd(), "public", "uploads", "belgeler"),
      decodedFilename
    );
    if (!filePath) {
      return NextResponse.json(
        { error: "Geçersiz dosya adı" },
        { status: 400 }
      );
    }

    // Dosya varlığı kontrolü
    if (!existsSync(filePath)) {
      return NextResponse.json({ error: "Dosya bulunamadı" }, { status: 404 });
    }

    try {
      // Dosyayı oku
      const fileBuffer = await readFile(filePath);

      // Dosya uzantısına göre MIME type belirleme
      const extension = decodedFilename.split(".").pop()?.toLowerCase();
      let contentType = "application/octet-stream";

      switch (extension) {
        case "pdf":
          contentType = "application/pdf";
          break;
        case "jpg":
        case "jpeg":
          contentType = "image/jpeg";
          break;
        case "png":
          contentType = "image/png";
          break;
        case "doc":
          contentType = "application/msword";
          break;
        case "docx":
          contentType =
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
          break;
        case "xls":
          contentType = "application/vnd.ms-excel";
          break;
        case "xlsx":
          contentType =
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
          break;
        case "txt":
          contentType = "text/plain; charset=utf-8";
          break;
      }


      // Response oluştur
      const response = new NextResponse(fileBuffer as any);

      // Get original filename from the encoded filename for proper download name
      const originalFilename = decodedFilename.replace(/^\d+_/, ""); // Remove timestamp prefix if exists

      response.headers.set("Content-Type", contentType);
      response.headers.set(
        "Content-Disposition",
        `attachment; filename*=UTF-8''${encodeURIComponent(originalFilename)}`
      );
      response.headers.set("Content-Length", fileBuffer.length.toString());
      response.headers.set(
        "Cache-Control",
        "no-cache, no-store, must-revalidate"
      );
      response.headers.set("Pragma", "no-cache");
      response.headers.set("Expires", "0");

      return response;
    } catch (fileError) {
      console.error("File reading error:", fileError);
      return NextResponse.json(
        {
          error: "Dosya okunurken hata oluştu: " + (fileError as Error).message,
        },
        { status: 500 }
      );
    }
  } catch (error) {
    console.error("Download API error:", error);
    return NextResponse.json(
      { error: "Sunucu hatası: " + (error as Error).message },
      { status: 500 }
    );
  }
}
