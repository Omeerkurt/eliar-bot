# Eliar & Elips Depo — 2027 Yenileme, Teklif Arşivi ve Telegram Dosya Otomasyonu Planı

Uygulamayı Eliar & Elips kurumsal mavisiyle açık/koyu mod destekli, mobil öncelikli 2027 tasarım standardına yükseltiyoruz; İş Paylaşımı modülünü ve manuel hesap geçişini kaldırıp yerine otomatik kimlik tanıma, ayrı bir **Arşiv** sekmesi, akıllı isim/kod teklif eşleştirme ve Telegram botundan **PDF, fotoğraf/ekran görüntüsü ve Excel** teklif okuyup tek dokunuşla sonuçlandırma akışı ekliyoruz.

## User Review & Critical Decisions

> [!IMPORTANT]
> **Onaylanan Kullanıcı Tercihleri** (ilk tur yanıtlarından kesinleştirilmiştir):
> - **Görsel Çizgi ve Tema:** Eliar & Elips kurumsal mavisi merkezli, **Açık ve Koyu Mod** geçişli 2027 endüstriyel tasarım.
> - **Kabul Edilen Teklifte Stok Düşümü:** Teklif **"Kabul Edildi"** yapıldığında eşleşen parçalar stoktan **otomatik olarak düşülüp** satış defterine kaydedilecek.
> - **Teklif Arşivi Konumu:** Ana menüde (hem masaüstü sol menüde hem mobil alt çubukta) ayrı bir **Arşiv** sekmesi olacak.
> - **Telegram Botu Dosya Formatları:** **PDF**, **fotoğraf/ekran görüntüleri** ve **Excel (`.xlsx` / `.csv`)** teklif dosyaları okunup tanınacak.

> [!NOTE]
> **Korunacak Mevcut Veriler:** Canlı veritabanındaki **136 aktif stok / 597 adet**, **74 geçmiş satış kaydı / 132 adet** ve **257 RD96 katalog ürünü** ile fiyatsız/dövizsiz çalışma kuralı eksiksiz korunur.

---

## 1. Overview & Core Concept

- **Ne Yapar:** Saha ve depo ekibinin stok takibini, Eliar/Elips teklif değerlendirme sürecini, teklif arşivini, tesis satış geçmişini ve Telegram bot operasyonlarını tek bir hızlı mobil/masaüstü panelde birleştirir.
- **Hedef Kullanıcılar:** Telegram Mini App üzerinden kendi hesabıyla bağlanan saha mühendisi ve yönetici (sağ üstteki manuel **Ömer / Kamil** geçişi tamamen kalkar; kim kendi Telegram hesabından girerse otomatik olarak kendi adıyla oturum açar).
- **Temel Değer:**
  - Daha sade, tek amaçlı 4 ana bölüm: **Stok**, **Teklifler**, **Arşiv**, **Raporlar**.
  - Kağıt/Excel/ekran görüntüsü tekliflerin Telegram botuna atıldığı anda okunması, isim veya kodla depodaki stokla eşleştirilmesi ve müşteri kararına göre ya beklemede tutulup ya da tek tıkla **otomatik stok düşümüyle** arşive alınması.
  - Her yerde tutarlı Türkçe terminoloji: **"Stok"**, **"Stokta Bulunmayan"**, **"En Çok Satılan"**, **"Tesise Satılan Parçalar"**.

---

## 2. User Experience & Visual Design

### Ana Navigasyon ve Ekran Akışı (İş Paylaşımı Kaldırıldı)

```text
┌─────────────────────────────────────────────────────────────────┐
│ Üst Çubuk: Eliar & Elips Depo        [Kullanıcı] [Tema] [🔔] [⚙] │
├────────────────┬────────────────────────────────────────────────┤
│ Masaüstü Menü  │ Ana İçerik Alanı (Mobilde Tam Genişlik)        │
│ • Stok         │                                                │
│ • Teklifler    │  → Stok & Katalog (Stokta Bulunmayan filtresi) │
│ • Arşiv        │  → Teklifler (Yükle/Analiz + Bekleyenler)      │
│ • Raporlar     │  → Arşiv (Kabul Edilen & Reddedilen Teklifler) │
│                │  → Raporlar (En Çok Satılan + Tesise Satılan)  │
├────────────────┴────────────────────────────────────────────────┤
│ Mobil Alt Çubuk:  [ Stok ]  [ Teklifler ]  [ Arşiv ]  [ Rapor ] │
└─────────────────────────────────────────────────────────────────┘
```

### Temel Kullanıcı Akışları

1. **Otomatik Kimlik Doğrulama:**
   - Kullanıcı Telegram Mini App'ten girdiğinde sistem sunucu tarafında doğrulanan Telegram kimliğine göre kullanıcının kendi adını ve rolünü otomatik gösterir.
   - Sağ üst menüdeki **Kamil / Ömer** geçiş düğmeleri tamamen kaldırılır.
2. **Stok & Katalog Ekranı:**
   - Tüm **"kalem"** ifadeleri **"Stok"** (`Aktif Stok`, `Toplam Stok`, `Stok Adedi`) olarak güncellenir.
   - **"Kritik Duruş"** / **"Kritik Stok"** ifadeleri **"Stokta Bulunmayan"** olarak güncellenir; filtre tıklandığında mevcut adedi `0` olan tükenen parçalar net biçimde listelenir.
   - Arama, raf konumu, hızlı giriş/çıkış ve 257 ürünlü RD96 katalog araması korunur.
3. **Teklif Yükleme, Akıllı Eşleştirme ve Değerlendirme (Web + Telegram):**
   - **Web'de:** PDF, PNG, JPG, WEBP veya Excel (`.xlsx` / `.csv`) dosyası yüklenebilir.
   - **Telegram Botunda:** Kullanıcı sohbete PDF, fotoğraf/ekran görüntüsü veya Excel teklif dosyası attığında bot dosyayı otomatik indirip okur, müşteri/tesis adı, Ref No, tarih ve tüm ürün satırlarını çıkarır.
   - **İsim veya Kod ile Akıllı Eşleştirme:** Büyük/küçük harf, Türkçe karakter (`ı/i/ş/ğ/ü/ö/ç`), boşluk ve tire farklılıkları temizlenerek önce **ürün kodu**, bulunamazsa **ürün adı benzerliği** ile depodaki stok kartları otomatik eşleştirilir.
   - **Müşteri Kararı Seçenekleri:**
     - **Kabul Edildi:** Eşleşen parçalar atomik işlemle stoktan otomatik düşülür, satış defterine yazılır ve teklif **Arşiv** sekmesine taşınır.
     - **Müşteri Değerlendiriyor (Beklemede):** Opsiyonel değerlendirme notuyla **Teklifler → Bekleyenler** listesinde saklanır; müşteri geri döndüğünde buradan veya Telegram'dan tek tıkla **Kabul Edildi** ya da **Reddedildi** yapılarak sonlandırılır.
     - **Reddedildi:** Stok hareketi oluşturulmadan karar tarihi ve varsa neden notuyla **Arşiv** sekmesine taşınır.
4. **Yeni Ayrı "Arşiv" Sekmesi:**
   - Sonuçlanan tüm teklifler burada **Tümü / Kabul Edilenler / Reddedilenler** filtreleriyle, müşteri adı, Ref No veya parça kodu/adı aramasıyla görüntülenir.
   - Her arşiv kartında karar tarihi, müşteri değerlendirme/karar notu, ürün kodu + **tam ürün adı** + adet listesi ve kabul edilenlerde bağlı satış kaydı özeti yer alır.
5. **Raporlar ve Tesis Satış Geçmişi:**
   - **"En Çok Çıkan İlk 5 Parça"** başlığı **"En Çok Satılan İlk 5 Parça"** olur. Grafik ekseninde kodla birlikte ürün adı okunur, çubuğun üzerine gelindiğinde (mobilde dokunulduğunda) ve hemen altındaki temiz listede **tam ürün adı + kod + satılan adet** net biçimde gösterilir.
   - **"Bu Müşteriye Ne Verdik? (Tesis Geçmişi)"** başlığı **"Tesise Satılan Parçalar"** olarak yenilenir.
   - Rapor çıktıları (Excel ve A4 yazdırma/PDF) da aynı güncel başlıkları kullanır ve fiyatsız/dövizsiz kuralı korur.

### Görsel Kimlik ve 2027 Tasarım Sistemi

- **Estetik Yön:** **Eliar & Elips Precision Industrial** — sade, keskin hiyerarşili, gürültüsüz kurumsal mühendislik arayüzü. Gereksiz dekoratif nabız noktaları, kapsül/pill kalabalığı ve kalın sol kenar çizgileri tamamen temizlenir; meta veriler sade metin ve `·` ayraçlarıyla sunulur.
- **Renk Paleti (60-30-10 Kuralı):**
  - **Açık Mod (Saha / Gün Işığı):** Zemin `#F4F7FB`, kart yüzeyi `#FFFFFF`, ince çizgi `#E2E8F0`, metin `#0B1220` / `#475569`, ana marka vurgusu **Eliar Mavisi `#0057B8`**.
  - **Koyu Mod (Ofis / Gece):** Zemin `#060B14`, kart yüzeyi `#0D1526`, ince çizgi `#1E2D45`, metin `#F1F5F9` / `#94A3B8`, ana marka vurgusu **Elips Mavisi `#2B8CFF`**.
  - **Anlam Renkleri (her zaman açık metin etiketiyle eşli):** Kabul / Yeterli `#059669` (`#10B981`), Beklemede / Az `#D97706` (`#F59E0B`), Red / Stokta Bulunmayan `#DC2626` (`#EF4444`).
- **Tipografi:** Arayüz ve başlıklar için **Plus Jakarta Sans** (dengeli satır kırılımı), ürün kodları ve hizalı sayısal sütunlar için **IBM Plex Mono (`tabular-nums`)**.
- **Mobil Öncelikli Ergonomi:** Tüm dokunma hedefleri en az `44px`, alt ve üst sabit bar toplam yüksekliği mobil ekranın `%15`'ini aşmayacak şekilde kompakt (`52px` üst + `60px` alt), güvenli alan (`safe-area`) uyumlu, mobilde alttan açılan modal paneller (`rounded-t-3xl`), masaüstünde (`1440px`) dengeli çok sütunlu ferah çalışma alanı.
- **Tema Geçişi Altyapısı:** Tailwind v4 üzerinde açık/koyu tema sınıfı düzgün biçimde bağlanır (`@custom-variant dark`), `!important` ters çevirme hileleri kullanılmaz; ilk açılışta Telegram tema rengi veya kullanıcı tercihi okunur ve tercih hatırlanır.
- **Mikro-Etkileşimler ve Durum Tamlığı:** `≤ 200ms` akıcı geçişler (yalnızca `transform` ve `opacity`), yüklenme iskeletleri, boş ekran yönlendirmeleri ve Türkçe hata/onay bildirimleri.

---

## 3. Key Product Decisions & Trade-Offs

- **Karar 1 — İş Paylaşımı Arayüzden Tamamen Kaldırılması:**
  - *Seçilen Yaklaşım:* Menüden, ana ekrandan, raporlardan ve Telegram bot yardımından İş Paylaşımı kaldırılır. Geçmiş veritabanı tabloları veri kaybı riski olmaması için sessizce korunur ancak uygulama içinde hiç gösterilmez.
  - *Neden:* Ekibin operasyonunu hızlandırmak ve 4 net ana sekme (Stok, Teklifler, Arşiv, Raporlar) ile sade mobil ergonomi sağlamak.
- **Karar 2 — Kabul Edilen Teklifte Otomatik Atomik Stok Düşümü:**
  - *Seçilen Yaklaşım:* Bir teklif Web'den veya Telegram'dan **Kabul Edildi** yapıldığında, eksik `stockId` eşleşmeleri son kez isim/kod üzerinden otomatik çözümlenir ve tüm kalemler tek bir veritabanı transaction'ı içinde düşülüp satış defterine yazılır.
  - *Alternatif / Güvenlik:* Eşleşmeyen ürün veya yetersiz stok varsa işlem kısmen bozulmadan durdurulur ve hangi ürünün eksik/yetersiz olduğu açık Türkçe mesajla bildirilir (Telegram'da kullanıcıya tek tıkla stok düzenleme imkânı korunur).
- **Karar 3 — Teklif Excel Okumasının Doğrudan Sunucuda Yapılması:**
  - *Seçilen Yaklaşım:* PDF ve fotoğraf/ekran görüntüleri sunucudaki mevcut Gemini etkileşim hattı (`gemini-helium`, yapılandırılmış JSON çıktı) üzerinden; `.xlsx` / `.xls` / `.csv` dosyaları ise halihazırda kurulu Excel okuyucuyla sunucuda doğrudan ayrıştırılır (başlıkları düzensiz Excel tablolarında güvenli JSON yorumlama desteğiyle).
  - *Neden:* Excel için hem daha hızlı hem sıfır hata paylı sayısal/kod okuma sağlar, PDF ve görsellerde ise yüksek OCR doğruluğu verir.
- **Karar 4 — Ayrı Ana Menü "Arşiv" Sekmesi:**
  - *Seçilen Yaklaşım:* `Teklifler` yalnızca yeni teklif yükleme ve müşteri değerlendirmesindeki bekleyen teklifleri yönetir; sonuçlanan (`Kabul Edildi` / `Reddedildi`) tüm teklifler otomatik olarak ana menüdeki `Arşiv` sekmesine aktarılır.
  - *Neden:* Bekleyen işleri arşiv kalabalığından ayırır ve her iki kullanıcı da geçmiş kararları anında bulabilir.

---

## 4. Technical Architecture & Data Strategy

### Sistem Mimarisi ve Veri Akışı

```text
┌───────────────────┐     ┌────────────────────────────────────────┐
│ Web / Telegram    │     │ Node.js / Express Sunucu               │
│ Mini App (React)  │◄───►│ • Doğrudan Telegram Kimlik Çözümleme   │
│                   │     │ • Teklif Ayrıştırıcı (PDF/Görsel/Excel)│
│ • Stok            │     │ • İsim & Kod Akıllı Eşleştirici        │
│ • Teklifler       │     │ • Atomik Kabul/Red/Arşiv İşlemleri     │
│ • Arşiv           │     │ • Telegram Webhook (Dosya + Butonlar)  │
│ • Raporlar        │     └───────────┬────────────────┬───────────┘
└───────────────────┘                 │                │
                                      ▼                ▼
                          ┌───────────────────┐ ┌──────────────────┐
                          │ Cloud SQL Postgres│ │ Gemini API &     │
                          │ stocks, sales,    │ │ Telegram Bot API │
                          │ quotes, archive,  │ │ (dosya indirme,  │
                          │ catalog_items     │ │ OCR, inline onay)│
                          └───────────────────┘ └──────────────────┘
```

### Veri Modeli Güncellemesi (Cloud SQL)

- `quotes` tablosuna kullanıcı değerlendirme ve sonuç notu için tek bir yeni alan eklenir: **`evaluation_note` (metin, varsayılan boş)** — böylece *"Müşteri teslim süresini değerlendiriyor"* veya *"Fiyat nedeniyle reddedildi"* gibi notlar bekleyen ve arşivlenen tekliflerde kalıcı olarak saklanır.
- Durum değerleri netleştirilir: `PENDING` (Müşteri Değerlendiriyor), `APPROVED` (Kabul Edildi — Arşiv), `REJECTED` (Reddedildi — Arşiv).
- Schema değişikliği `cloudsql-update-schema` akışıyla uygulanıp tablo/sütun doğrulaması yapılır.

### Etkileşimli Bileşen ve Telegram Webhook Eşlemesi

| Akış | Etkileşim / Tetikleyici | Sunucu & Durum Davranışı |
| :--- | :--- | :--- |
| Kimlik Doğrulama | Telegram Mini App açılışı | Doğrulanan Telegram ID'ye göre `Kamil` / `Ömer` / kullanıcı adı kilitlenir; istemci başlığıyla kimlik değiştirme kapatılır. |
| Akıllı Stok Eşleştirme | Teklif yükleme veya düzenleme | Türkçe karakter duyarsız kod + isim benzerliği puanlamasıyla `stocks` listesinden en uygun kayıt otomatik seçilir. |
| Web Teklif Dosyası | PDF / Görsel / Excel yükle | PDF & görsel Gemini OCR ile, Excel doğrudan tablo ayrıştırıcıyla okunur; eşleşen satırlar düzenlenebilir tabloda açılır. |
| Telegram Dosya Okuma | Bota PDF, foto veya Excel gönderme | Dosya Telegram'dan indirilir, ayrıştırılır, `PENDING` teklif olarak veritabanına kaydedilir ve sohbete **Kabul Edildi / Değerlendiriyor / Reddedildi** inline butonlarıyla özet gönderilir. |
| Teklif Kararı & Arşiv | Web butonu veya Telegram inline buton | `APPROVED`: atomik stok düşümü + satış kaydı + `Arşiv`e geçiş. `REJECTED`: stok düşülmeden karar tarihi/notuyla `Arşiv`e geçiş. `PENDING`: bekleyenlerde kalır, not güncellenir. |
| Rapor Grafik & Tesis | Bar üzerine gelme / dokunma ve arama | `En Çok Satılan İlk 5 Parça` grafiği ve alt listesi tam ürün adını + kodu + adedi gösterir; `Tesise Satılan Parçalar` tesis bazlı döküm üretir. |
| Tema Anahtarı | Üst çubuk Açık / Koyu düğmesi | `<html>` `.dark` sınıfı, `localStorage` tercihi ve Telegram tema uyumu anlık senkronize olur. |

### Doğrulama Planı

- Şema güncellemesi sonrası sütun doğrulaması yapılacak.
- Eski terim taramasıyla (`kalem`, `kritik duruş`, `iş paylaşımı`, `en çok çıkan`, `bu müşteriye ne verdik`) arayüzde ve rapor çıktılarında tek bir kalıntı bırakılmadığı teyit edilecek.
- Derleme (`compile_applet`) ve tip/sözdizimi kontrolü (`lint_applet`) ile sıfır hata doğrulanacak; sunucu yeniden başlatılıp hem açık hem koyu temada mobil/masaüstü düzen kontrol edilecek.
