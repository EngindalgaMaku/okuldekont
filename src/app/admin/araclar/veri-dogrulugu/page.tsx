"use client";

import { ReactNode, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "react-hot-toast";
import { ArrowLeft, CheckCircle, Download, RefreshCw, SearchCheck } from "lucide-react";

interface Ortak {
  id: string;
  ogrenci: string;
  sinif: string;
  no: string | null;
  ay: number;
  yil: number;
}
interface DekontSorunu extends Ortak {
  isletme: string;
  tur: "tasinmis" | "supheli";
  bagliYil: string;
  olmasiGerekenYil: string | null;
}
interface OdemeSorunu extends Ortak {
  tutar: number;
  tur: "yanlis" | "supheli";
  kayitliIsletme: string;
  exceldekiIsletme: string | null;
  olmasiGerekenIsletme: string | null;
  kaynak: string | null;
}
interface OrtakDosya extends Ortak {
  isletme: string;
  dosya: string;
  dekontSayisi: number;
}
interface Rapor {
  taranan: { dekont: number; odeme: number };
  dekontlar: DekontSorunu[];
  odemeler: OdemeSorunu[];
  ortakDosyalar: OrtakDosya[];
}

type Satir = (string | number)[];

const donem = (k: Ortak) => `${String(k.ay).padStart(2, "0")}/${k.yil}`;
const kisi = (k: Ortak): Satir => [k.ogrenci, k.sinif, k.no || "-", donem(k)];

const csvHucre = (v: string | number) => {
  // Excel'in formül olarak çalıştırabileceği metinleri etkisizleştir
  const metin = typeof v === "string" && /^[=+\-@]./.test(v) ? `'${v}` : String(v);
  return `"${metin.replace(/"/g, '""')}"`;
};

function csvIndir(ad: string, basliklar: string[], satirlar: Satir[]) {
  const icerik = [basliklar, ...satirlar].map((s) => s.map(csvHucre).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF" + icerik], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${ad}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function Bolum({ baslik, aciklama, dosyaAdi, basliklar, satirlar }: {
  baslik: string;
  aciklama: ReactNode;
  dosyaAdi: string;
  basliklar: string[];
  satirlar: Satir[];
}) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap justify-between items-start gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">
            {baslik} ({satirlar.length})
          </h2>
          <p className="text-sm text-gray-600 max-w-3xl">{aciklama}</p>
        </div>
        {satirlar.length > 0 && (
          <button
            onClick={() => csvIndir(dosyaAdi, basliklar, satirlar)}
            className="inline-flex items-center gap-2 px-3 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50"
          >
            <Download className="h-4 w-4" /> Listeyi indir
          </button>
        )}
      </div>
      {satirlar.length === 0 ? (
        <div className="bg-green-50 border border-green-200 rounded-lg p-4 text-sm text-green-800 flex gap-2">
          <CheckCircle className="h-5 w-5" /> Sorunlu kayıt bulunmadı.
        </div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-lg overflow-auto max-h-[32rem]">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-left sticky top-0">
              <tr>
                {basliklar.map((b) => (
                  <th key={b} className="px-4 py-3 font-medium whitespace-nowrap">{b}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {satirlar.map((satir, i) => (
                <tr key={i}>
                  {satir.map((hucre, j) => (
                    <td key={j} className="px-4 py-2 text-gray-700">{hucre}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function VeriDogruluguPage() {
  const [rapor, setRapor] = useState<Rapor | null>(null);
  const [yukleniyor, setYukleniyor] = useState(true);

  const yukle = useCallback(async () => {
    setYukleniyor(true);
    try {
      const res = await fetch("/api/admin/araclar/veri-dogrulugu");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Rapor alınamadı");
      setRapor(json);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setYukleniyor(false);
    }
  }, []);

  useEffect(() => {
    yukle();
  }, [yukle]);

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/araclar" className="p-2 rounded-lg hover:bg-gray-100" aria-label="Araçlara dön">
          <ArrowLeft className="h-5 w-5 text-gray-600" />
        </Link>
        <SearchCheck className="h-7 w-7 text-amber-600" />
        <div className="flex-1">
          <h1 className="text-2xl font-bold text-gray-900">Veri Doğruluğu Kontrolü</h1>
          <p className="text-sm text-gray-600">
            Bu ekran yalnızca listeler, hiçbir kaydı değiştirmez.
            {rapor && ` ${rapor.taranan.dekont} dekont ve ${rapor.taranan.odeme} ödeme tarandı.`}
          </p>
        </div>
        <button
          onClick={yukle}
          disabled={yukleniyor}
          className="inline-flex items-center gap-2 px-3 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${yukleniyor ? "animate-spin" : ""}`} /> Yenile
        </button>
      </div>

      {!rapor ? (
        <p className="text-sm text-gray-600">{yukleniyor ? "Kayıtlar taranıyor..." : "Rapor alınamadı."}</p>
      ) : (
        <>
          <Bolum
            baslik="Yanlış yıla bağlı dekontlar"
            aciklama="Dekontun ayı, bağlı olduğu stajın tarihlerine uymuyor. 'Taşınmış' olanlarda o ayı kapsayan doğru staj bulundu; 'Şüpheli' olanları elle kontrol edin."
            dosyaAdi="yanlis-yila-bagli-dekontlar"
            basliklar={["Öğrenci", "Sınıf", "No", "Dönem", "İşletme", "Durum", "Bağlı olduğu yıl", "Olması gereken yıl"]}
            satirlar={rapor.dekontlar.map((d) => [
              ...kisi(d), d.isletme, d.tur === "tasinmis" ? "Taşınmış" : "Şüpheli", d.bagliYil, d.olmasiGerekenYil ?? "Bulunamadı",
            ])}
          />
          <Bolum
            baslik="İşletmesi hatalı görünen ödemeler"
            aciklama="Ödeme, öğrencinin o ay çalıştığı işletmeden farklı bir işletmeye yazılmış. Olması gereken işletme bulunamadıysa Excel dosyasından kontrol edin."
            dosyaAdi="isletmesi-hatali-odemeler"
            basliklar={["Öğrenci", "Sınıf", "No", "Dönem", "Tutar (TL)", "Kayıtlı işletme", "Excel'deki işletme", "Olması gereken", "Dosya"]}
            satirlar={rapor.odemeler.map((o) => [
              ...kisi(o), o.tutar.toLocaleString("tr-TR", { minimumFractionDigits: 2 }), o.kayitliIsletme,
              o.exceldekiIsletme || "-", o.olmasiGerekenIsletme ?? "Bulunamadı", o.kaynak || "-",
            ])}
          />
          <Bolum
            baslik="Aynı dosyayı gösteren dekontlar"
            aciklama="Eskiden aynı adla yüklenen dosyalar birbirinin üzerine yazılıyordu. Bu dekontların önceki dosyaları kaybolmuş olabilir; gerekirse yeniden isteyin."
            dosyaAdi="ayni-dosyali-dekontlar"
            basliklar={["Öğrenci", "Sınıf", "No", "Dönem", "İşletme", "Dekont sayısı", "Dosya"]}
            satirlar={rapor.ortakDosyalar.map((d) => [...kisi(d), d.isletme, d.dekontSayisi, d.dosya])}
          />
        </>
      )}
    </div>
  );
}
