# Eliar & Elips Depo — Yönetim ve Teklif Paneli

Eliar & Elips saha ve depo operasyonları için geliştirilmiş; stok takibi, katalog arama, otomatik belge okuma, kalıcı teklif arşivi, tesis satış geçmişi ve raporlama modüllerini tek bir uygulamada birleştiren tam yığın (Full-Stack) web ve Telegram Mini App platformudur.

---

## 1. Proje Özeti ve Kullanılan Teknolojiler

- **Ön Yüz (Frontend):** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Recharts, SheetJS (`xlsx`), `pdfmake` (UTF-8 Türkçe PDF indirme)
- **Arka Yüz (Backend):** Node.js, Express, `tsx`, Zod doğrulama, Drizzle ORM
- **Veritabanı:** PostgreSQL (Cloud SQL / Render PostgreSQL / Neon / Supabase uyumlu)
- **Entegrasyonlar:** Telegram Bot API & Mini App (`initData` HMAC-SHA256 doğrulama), Gemini API (sunucu tarafı belge okuma)
- **Saat Dilimi:** Tüm tarih filtreleri ve rapor dönemleri `Asia/Tashkent` (UTC+5) saat dilimine göre hesaplanır.

### Ana Dosya Yapısı

- `server.ts` — Express API sunucusu, `/api/health`, Telegram webhook ve zamanlayıcılar
- `src/App.tsx` — Ana uygulama kabuğu, açık/koyu tema, üst bar ve mobil alt navigasyon
- `src/components/StockTab.tsx` — Kompakt stok listesi, katalog arama, hızlı giriş/düşüm ve Excel içe aktarım
- `src/components/QuoteAiTab.tsx` — Hızlı teklif yükleme (otomatik okuma ve arşive kayıt), Teklif İste ve Teklif Arşivi sekmeleri
- `src/components/QuoteArchivePanel.tsx` — Kalıcı teklif arşivi, belge görüntüleme, onay/red/yeniden okuma ve satış bağlantısı
- `src/components/ArchiveTab.tsx` — Ana menüden erişilen Arşiv sekmesi
- `src/components/ReportsTab.tsx` — Grafik odaklı mobil raporlama, kategori kırılımı, Excel ve PDF indirme
- `src/db/schema.ts` — Drizzle PostgreSQL tablo şeması

---

## 2. GitHub’da Hazırlama ve Yerel Çalıştırma

### Güvenlik ve `.gitignore` Kontrolü

Projeyi GitHub’a yüklemeden önce `.gitignore` dosyasında aşağıdaki satırların bulunduğundan emin olun:

```gitignore
node_modules/
build/
dist/
coverage/
.DS_Store
*.log
.env*
!.env.example
```

> **Kritik Uyarı:** `.env` dosyalarını, veritabanı şifrelerini, `TELEGRAM_BOT_TOKEN` ve `GEMINI_API_KEY` gibi gizli anahtarları **kesinlikle GitHub’a yüklemeyin**. Yalnızca boş şablon olan `.env.example` dosyası depoda tutulmalıdır.

### Yerel Kurulum Adımları

1. Bağımlılıkları yükleyin:
   ```bash
   npm install
   ```
2. `.env.example` dosyasını `.env` olarak kopyalayıp kendi ortam değişkenlerinizi girin:
   ```bash
   cp .env.example .env
   ```
3. PostgreSQL veritabanı bağlantınızı `DATABASE_URL` alanına yazın ve şemayı güncelleyin:
   ```bash
   npx drizzle-kit push
   ```
4. Geliştirme sunucusunu başlatın:
   ```bash
   npm run dev
   ```
5. Üretim derlemesini ve TypeScript kontrolünü çalıştırın:
   ```bash
   npm run lint
   npm run build
   ```
6. Üretim modunda başlatın:
   ```bash
   npm run start
   ```

### GitHub’a İlk Yükleme ve Güncelleme

İlk yükleme:

```bash
git init
git add .
git commit -m "Ilk kurulum: Eliar ve Elips Depo uygulamasi"
git branch -M main
git remote add origin https://github.com/<kullanici-adi>/<repo-adi>.git
git push -u origin main
```

Sonraki güncellemeler:

```bash
git status
git add .
git commit -m "Mobil arayuz iyilestirmeleri ve dokumanlar"
git push
```

---

## 3. Render’a Dağıtım (Deploy) Rehberi

1. Render panelinde **New + > Web Service** seçeneğini açın.
2. GitHub deponuzu bağlayın.
3. Servis ayarlarını aşağıdaki gibi girin:
   - **Runtime:** `Node`
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `npm run start`
   - **Health Check Path:** `/api/health`
4. **Environment Variables** bölümüne aşağıdaki değişkenleri kendi gerçek değerlerinizle ekleyin (örneklerde gerçek anahtar yoktur):

```env
NODE_ENV=production
DATABASE_URL=postgresql://<kullanici>:<sifre>@<sunucu>:<port>/<veritabani>
TELEGRAM_BOT_TOKEN=<botfather-tarafindan-verilen-bot-tokeni>
GEMINI_API_KEY=<google-ai-studio-api-anahtari>
ALLOWED_TELEGRAM_IDS=<yetkili_id_1>,<yetkili_id_2>
OMER_CHAT_ID=<telegram_kullanici_id_1>
KAMIL_CHAT_ID=<telegram_kullanici_id_2>
APP_URL=https://<render-servis-adresi>.onrender.com
WEBAPP_URL=https://<render-servis-adresi>.onrender.com
TELEGRAM_WEBHOOK_SECRET=<istege-bagli-gizli-webhook-anahtari>
DEV_AUTH_BYPASS=false
```

### Kritik Veritabanı Notu

Google AI Studio içindeki dahili Cloud SQL veritabanı dış ağlardan veya Render üzerinden doğrudan erişilebilir olmayabilir. Render üzerinde yayınlarken harici bir **PostgreSQL** veritabanı (Render PostgreSQL, Neon veya Supabase) oluşturup bağlantı adresini `DATABASE_URL` ortam değişkenine tanımlayın.

### Önemli Mimari Not (Python Hataları Hakkında)

Bu proje tamamen **Node.js / TypeScript** tabanlıdır. Eski Python bot projelerinde görülen `requirements.txt` veya `pydantic-core` derleme hatalarının yaşanmaması için Render üzerinde yalnızca **Node Web Service** oluşturun ve depoda eski Python yapılandırma dosyalarını kullanmayın.

---

## 4. UptimeRobot (Ping) Ayarları

Servisin ücretsiz veya uykuya geçen planlarda aktif kalması ve kesinti bildirimi almak için UptimeRobot üzerinde `/api/health` ucunu izleyin. Bu uç Telegram `initData` doğrulamasından muaftır, hem `GET` hem `HEAD` isteklerine HTTP `200` yanıtı verir (`?db=1` eklenirse basit `SELECT 1` veritabanı kontrolü de yapar).

- **Monitor Type:** `HTTP(s)`
- **URL:** `https://<render-servis-adresi>.onrender.com/api/health`
- **HTTP Method:** `HEAD` veya `GET`
- **Monitoring Interval:** `5 dakika`
- **Auth Type:** `None`
- **Expected / Up HTTP Status Codes:** `200`
- **Request Timeout:** `30 saniye` (uykudan uyanan servislerin yanlışlıkla kapalı görünmemesi için)

---

## 5. Telegram Mini App Bağlantısı

1. Render üzerinde `APP_URL` ve `WEBAPP_URL` değişkenlerini **canlı Render adresinize** (`https://<render-servis-adresi>.onrender.com`) ayarlayın. `github.io` gibi yalnızca statik dosya sunan adreslerde API bulunmadığından Mini App çalışmaz.
2. Sunucu açıldığında botun sol alt **Menü** butonu (`setChatMenuButton`) ve sade komut listesi (`/start`, `/stok`, `/ozet`) otomatik olarak güncellenir.
3. Gerekirse Telegram’da **`@BotFather`** > `/mybots` > bot seçimi > **Bot Settings > Menu Button > Configure menu button** adımından aynı Render adresini elle de doğrulayabilirsiniz.
4. Güvenlik için bot tokenı daha önce herhangi bir yerde paylaşıldıysa `@BotFather` üzerinden `/revoke` komutuyla tokenı yenileyin ve yalnızca sunucu ortam değişkeninde (`TELEGRAM_BOT_TOKEN`) güncelleyin.
5. Telegram doğrulaması sunucu tarafında ham `initData` HMAC-SHA256 imzasıyla yapılır; bot ve Mini App aynı yetki listesini (`ALLOWED_TELEGRAM_IDS`, `OMER_CHAT_ID`, `KAMIL_CHAT_ID`) kullanır.
6. Yeni bir Render PostgreSQL veritabanı boş başlar; `/stok` ekranında ürünlerin görünmesi için uygulamadan Excel stok dosyanızı bir kez içe aktarın.
