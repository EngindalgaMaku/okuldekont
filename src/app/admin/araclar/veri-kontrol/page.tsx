"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "react-hot-toast";
import { ArrowLeft, CheckCircle, Download, RefreshCw, SearchCheck } from "lucide-react";
import * as XLSX from "xlsx";

interface Temel {
  id: string;
  ogrenci: string;
  isletme: string;
  ay: number;
  yil: number;
}

interface TasinmisDekont extends Temel {
  sinif: string;
  durum: string;
  bagliYil: string;
  olmasiGerekenYil: string | null;
}

interface SupheliOdeme extends Temel {
  sinif: string;
  tutar: number;
  kaynak: string | null;
  nedenler: string[];
}

interface OrtakDosya {
  id: string;
  dosya: string;
  dekontlar: (Temel & { durum: string })[];
}

interface Rapor {
  tasinmisDekontlar: TasinmisDekont[];
  supheliOdemeler: SupheliOdeme[];
  ortakDosyalar: OrtakDosya[];
  toplam: { dekont: number; odeme: number };
}

const AYLAR = [
  "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
  "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık",
];
const DURUM: Record<string, string> = {
  PENDING: "Bekliyor",
  APPROVED: "Onaylandı",
  REJECTED: "Reddedildi",
};
const donem = (k: { ay: number; yil: number }) => `${AYLAR[k.ay - 1] ?? k.ay} ${k.yil}`;
const tl = (n: number) => `${n.toLocaleString("tr-TR", { minimumFractionDigits: 2 })} ₺`;

function Bolum({
  baslik,
  aciklama,
  sutunlar,
  satirlar,
}: {
  baslik: string;
  aciklama: string;
  sutunlar: string[];
  satirlar: { id: string; hucreler: React.ReactNode[] }[];
}) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold text-gray-900">
          {baslik} ({satirlar.length})
        </h2>
        <p className="text-sm text-gray-600">{aciklama}</p>
      </div>
      {satirlar.length === 0 ? (
        <div className="bg-green-50 border border-green-200 rounded-lg p-4 text-sm text-green-800 flex items-center gap-2">
          <CheckCircle className="h-5 w-5" /> Sorunlu kayıt bulunmadı.
        </div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-lg overflow-auto max-h-[32rem]">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-left sticky top-0">
              <tr>
                {sutunlar.map((s) => (
                  <th key={s} className="px-4 py-3 font-medium">{s}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {satirlar.map((satir) => (
                <tr key={satir.id} className="align-top">
                  {satir.hucreler.map((hucre, i) => (
                    <td key={i} className="px-4 py-3">{hucre}</td>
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

const ogrenciHucresi = (k: { ogrenci: string; sinif: string }) => (
  <>
    <div className="font-medium text-gray-900">{k.ogrenci}</div>
    <div className="text-xs text-gray-500">{k.sinif}</div>
  </>
);

export default function VeriKontrolPage() {
  const [rapor, setRapor] = useState<Rapor | null>(null);
  const [yukleniyor, setYukleniyor] = useState(true);

  const yukle = useCallback(async () => {
    setYukleniyor(true);
    try {
      const res = await fetch("/api/admin/araclar/veri-kontrol");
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

  const indir = () => {
    if (!rapor) return;
    const kitap = XLSX.utils.book_new();
    const ekle = (ad: string, satirlar: Record<string, unknown>[]) =>
      XLSX.utils.book_append_sheet(kitap, XLSX.utils.json_to_sheet(satirlar), ad);

    ekle("Yanlış yıla bağlı dekont", rapor.tasinmisDekontlar.map((d) => ({
      Öğrenci: d.ogrenci, Sınıf: d.sinif, İşletme: d.isletme, Dönem: donem(d),
      Durum: DURUM[d.durum] ?? d.durum, "Bağlı olduğu yıl": d.bagliYil,
      "Olması gereken yıl": d.olmasiGerekenYil ?? "Uygun staj yok",
    })));
    ekle("Şüpheli ödemeler", rapor.supheliOdemeler.map((o) => ({
      Öğrenci: o.ogrenci, Sınıf: o.sinif, "Kayıtlı işletme": o.isletme, Dönem: donem(o),
      Tutar: o.tutar, Neden: o.nedenler.join("; "), "Excel dosyası": o.kaynak ?? "",
    })));
    ekle("Aynı dosyalı dekontlar", rapor.ortakDosyalar.flatMap((f) =>
      f.dekontlar.map((d) => ({
        Dosya: f.dosya, Öğrenci: d.ogrenci, İşletme: d.isletme, Dönem: donem(d),
        Durum: DURUM[d.durum] ?? d.durum,
      }))
    ));
    XLSX.writeFile(kitap, `veri-kontrol-${new Date().toLocaleDateString("sv-SE")}.xlsx`);
  };

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/araclar" className="p-2 rounded-lg hover:bg-gray-100" aria-label="Araçlara dön">
          <ArrowLeft className="h-5 w-5 text-gray-600" />
        </Link>
        <SearchCheck className="h-7 w-7 text-indigo-600" />
        <div className="flex-1 min-w-[14rem]">
          <h1 className="text-2xl font-bold text-gray-900">Veri Kontrolü</h1>
          <p className="text-sm text-gray-600">
            Yanlış bağlanmış olabilecek dekont ve ödemeler. Bu sayfa hiçbir kaydı değiştirmez.
          </p>
        </div>
        <button
          onClick={yukle}
          disabled={yukleniyor}
          className="inline-flex items-center gap-2 px-3 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${yukleniyor ? "animate-spin" : ""}`} /> Yenile
        </button>
        <button
          onClick={indir}
          disabled={!rapor}
          className="inline-flex items-center gap-2 px-3 py-2 text-sm text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
        >
          <Download className="h-4 w-4" /> Excel indir
        </button>
      </div>

      {!rapor ? (
        <p className="text-sm text-gray-600">{yukleniyor ? "Yükleniyor..." : "Rapor alınamadı."}</p>
      ) : (
        <>
          <p className="text-sm text-gray-600">
            {rapor.toplam.dekont} dekont ve {rapor.toplam.odeme} ödeme kontrol edildi.
          </p>
          <Bolum
            baslik="Yanlış yıla bağlı dekontlar"
            aciklama="Dekontun ayı, bağlı olduğu stajın tarihleri dışında kalıyor."
            sutunlar={["Öğrenci", "İşletme", "Dönem", "Durum", "Bağlı olduğu yıl", "Olması gereken yıl"]}
            satirlar={rapor.tasinmisDekontlar.map((d) => ({
              id: d.id,
              hucreler: [
                ogrenciHucresi(d), d.isletme, donem(d), DURUM[d.durum] ?? d.durum, d.bagliYil,
                d.olmasiGerekenYil ?? "Uygun staj yok",
              ],
            }))}
          />
          <Bolum
            baslik="Şüpheli ödemeler"
            aciklama="Excel listesindeki bilgi ile kaydın bağlandığı öğrenci ya da işletme uyuşmuyor."
            sutunlar={["Öğrenci", "Kayıtlı işletme", "Dönem", "Tutar", "Neden"]}
            satirlar={rapor.supheliOdemeler.map((o) => ({
              id: o.id,
              hucreler: [
                ogrenciHucresi(o), o.isletme, donem(o), tl(o.tutar),
                <ul key="n">{o.nedenler.map((n) => <li key={n}>{n}</li>)}</ul>,
              ],
            }))}
          />
          <Bolum
            baslik="Aynı dosyayı gösteren dekontlar"
            aciklama="Eski dosya adları aynı olduğunda sonraki yükleme öncekinin üzerine yazılıyordu. Bu dekontların asıl dosyasını yeniden isteyin."
            sutunlar={["Dosya", "Dekontlar"]}
            satirlar={rapor.ortakDosyalar.map((f) => ({
              id: f.id,
              hucreler: [
                <span key="d" className="break-all">{f.dosya}</span>,
                <ul key="l">
                  {f.dekontlar.map((d) => (
                    <li key={d.id}>{d.ogrenci} · {donem(d)} · {DURUM[d.durum] ?? d.durum}</li>
                  ))}
                </ul>,
              ],
            }))}
          />
        </>
      )}
    </div>
  );
}
