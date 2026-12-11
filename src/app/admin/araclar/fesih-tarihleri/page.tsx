"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "react-hot-toast";
import { AlertTriangle, ArrowLeft, CalendarX, CheckCircle, Loader, RefreshCw } from "lucide-react";

interface Kayit {
  id: string;
  ogrenci: string;
  ogrenciNo: string | null;
  sinif: string;
  isletme: string;
  baslangic: string;
  fesihNedeni: string | null;
  islemTarihi: string | null;
  ogrenciHalaBagli: boolean;
}

const isoGun = (d: string | null) => (d ? new Date(d).toLocaleDateString("sv-SE") : "");
const trGun = (d: string | null) => (d ? new Date(d).toLocaleDateString("tr-TR") : "-");

export default function FesihTarihleriPage() {
  const [kayitlar, setKayitlar] = useState<Kayit[]>([]);
  const [tarihler, setTarihler] = useState<Record<string, string>>({});
  const [yukleniyor, setYukleniyor] = useState(true);
  const [kaydediliyor, setKaydediliyor] = useState<string | null>(null);

  const yukle = useCallback(async () => {
    setYukleniyor(true);
    try {
      const res = await fetch("/api/admin/araclar/fesih-tarihleri");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Liste alınamadı");
      setKayitlar(json.data);
      const t: Record<string, string> = {};
      json.data.forEach((k: Kayit) => (t[k.id] = isoGun(k.islemTarihi)));
      setTarihler(t);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setYukleniyor(false);
    }
  }, []);

  useEffect(() => {
    yukle();
  }, [yukle]);

  const kaydet = async (ids: string[]) => {
    const items = ids
      .filter((id) => tarihler[id])
      .map((id) => ({ id, terminationDate: tarihler[id] }));
    if (items.length === 0) {
      toast.error("Önce fesih tarihi girin");
      return;
    }
    setKaydediliyor(ids.length === 1 ? ids[0] : "hepsi");
    try {
      const res = await fetch("/api/admin/araclar/fesih-tarihleri", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Kaydedilemedi");
      toast.success(json.message);
      await yukle();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setKaydediliyor(null);
    }
  };

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-6">
      <div className="flex items-center gap-3">
        <Link href="/admin/araclar" className="p-2 rounded-lg hover:bg-gray-100" aria-label="Araçlara dön">
          <ArrowLeft className="h-5 w-5 text-gray-600" />
        </Link>
        <CalendarX className="h-7 w-7 text-rose-600" />
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Fesih Tarihi Boş Stajlar</h1>
          <p className="text-sm text-gray-600">Feshedilmiş ama fesih tarihi kaydedilmemiş stajları düzeltin</p>
        </div>
      </div>

      <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-800 flex gap-3">
        <AlertTriangle className="h-5 w-5 flex-shrink-0 mt-0.5" />
        <div>
          Tarih kutusuna, fesih işleminin sistemde yapıldığı gün önceden yazıldı. Gerçek fesih tarihi farklıysa
          değiştirip kaydedin. Kaydederken, öğrenci hâlâ işletmeye bağlı görünüyorsa bu bağlantı da kaldırılır.
        </div>
      </div>

      <div className="flex justify-between items-center">
        <span className="text-sm text-gray-700">
          {yukleniyor ? "Yükleniyor..." : `${kayitlar.length} kayıt bulundu`}
        </span>
        <div className="flex gap-2">
          <button
            onClick={yukle}
            disabled={yukleniyor}
            className="inline-flex items-center gap-2 px-3 py-2 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${yukleniyor ? "animate-spin" : ""}`} /> Yenile
          </button>
          {kayitlar.length > 0 && (
            <button
              onClick={() => kaydet(kayitlar.map((k) => k.id))}
              disabled={kaydediliyor !== null}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
            >
              {kaydediliyor === "hepsi" ? <Loader className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
              Tümünü Kaydet
            </button>
          )}
        </div>
      </div>

      {!yukleniyor && kayitlar.length === 0 ? (
        <div className="bg-green-50 border border-green-200 rounded-lg p-8 text-center text-green-800">
          <CheckCircle className="h-8 w-8 mx-auto mb-2" />
          Fesih tarihi boş olan staj yok.
        </div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-lg overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-left">
              <tr>
                <th className="px-4 py-3 font-medium">Öğrenci</th>
                <th className="px-4 py-3 font-medium">İşletme</th>
                <th className="px-4 py-3 font-medium">Başlangıç</th>
                <th className="px-4 py-3 font-medium">Fesih nedeni</th>
                <th className="px-4 py-3 font-medium">Fesih tarihi</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {kayitlar.map((k) => (
                <tr key={k.id}>
                  <td className="px-4 py-3">
                    <div className="font-medium text-gray-900">{k.ogrenci}</div>
                    <div className="text-xs text-gray-500">
                      {k.sinif}
                      {k.ogrenciNo ? ` · ${k.ogrenciNo}` : ""}
                    </div>
                    {k.ogrenciHalaBagli && (
                      <div className="text-xs text-rose-600 mt-1">Öğrenci hâlâ bu işletmeye bağlı</div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-700">{k.isletme}</td>
                  <td className="px-4 py-3 text-gray-700">{trGun(k.baslangic)}</td>
                  <td className="px-4 py-3 text-gray-700">{k.fesihNedeni || "-"}</td>
                  <td className="px-4 py-3">
                    <input
                      type="date"
                      value={tarihler[k.id] || ""}
                      onChange={(e) => setTarihler((t) => ({ ...t, [k.id]: e.target.value }))}
                      className="px-2 py-1 border border-gray-300 rounded-md focus:ring-2 focus:ring-indigo-500"
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => kaydet([k.id])}
                      disabled={kaydediliyor !== null}
                      className="px-3 py-1.5 text-sm text-indigo-700 bg-indigo-50 rounded-md hover:bg-indigo-100 disabled:opacity-50"
                    >
                      {kaydediliyor === k.id ? "Kaydediliyor..." : "Kaydet"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
