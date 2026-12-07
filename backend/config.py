"""
Eliar Tekstil Otomasyonu - Sistem Konfigürasyonu
Tüm token, ID, dosya yolları ve sabitler buradadır.
"""

# ============================================================
# 1. CANLI KİMLİK & SİSTEM BİLGİLERİ (DOĞRUDAN ENTEGRE EDİLEK)
# ============================================================
BOT_TOKEN = "9212674639:AAGVES4GiQRUlwrXfFy6iu4IsXKYo-4jzUY"
OMER_CHAT_ID = 6915998444    # Ömer (Saha Mühendisi)
KAMIL_CHAT_ID = 35013468     # Kamil (Yönetici)
WEBAPP_URL = "https://omeerkurt.github.io/eliar-depo/"
GEMINI_API_KEY = "AIzaSyAuUg0a1ew5V4aF1E-FTsdVinsMpXckOgQ"

# Fiyat/Döviz kuralı: Sistemde ASLA fiyat, döviz veya para birimi OLMAYACAKTIR
PRICING_RULE_STRICT = True  # Fiyat alanı hiçbir zaman gizli/opsiyonel olur

# ============================================================
# 2. KULLANICININ PROJEYE EKLEYECEĞİ FİZİKİ DOSYALAR (INPUT ASSETS)
# ============================================================
# Kullanıcı projeyi kurarken klasöre şu dosyaları kendisi koyacaktır:
CATALOG_PDF_PATH = "data/katalog.pdf"          # Eliar Parça Kataloğu PDF
STOCKS_DB_PATH = "data/stocks_db.json"         # Parça stoklarının tutulduğu JSON
WEEKLY_SALES_PATH = "data/weekly_sales.json"   # Satış, teklif ve onay geçmişi defteri
ACTIVE_TASKS_PATH = "data/active_tasks.json"   # Süre/kronometre tutulan canlı iş emirleri

# ============================================================
# 3. PROJE DOSYA YOLLARI
# ============================================================
import os
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECT_DIR = os.path.dirname(BASE_DIR)

ELIAIR_SYSTEM_DIR = os.path.join(BASE_DIR, "eliar_system")
BACKEND_DIR = os.path.join(ELIAIR_SYSTEM_DIR, "backend")
FRONTEND_DIR = os.path.join(ELIAIR_SYSTEM_DIR, "frontend")

# Alt klasörler
CONFIG_DIR = BACKEND_DIR
DATA_DIR = os.path.join(BASE_DIR, "data")
SCRIPTS_DIR = os.path.join(BACKEND_DIR, "scripts")
HANDLERS_DIR = os.path.join(BACKEND_DIR, "handlers")
SERVICES_DIR = os.path.join(BACKEND_DIR, "services")

# Tam dosya yolları
CATALOG_PDF_FULL_PATH = os.path.join(DATA_DIR, "katalog.pdf")
STOCKS_DB_FULL_PATH = os.path.join(DATA_DIR, "stocks_db.json")
WEEKLY_SALES_FULL_PATH = os.path.join(DATA_DIR, "weekly_sales.json")
ACTIVE_TASKS_FULL_PATH = os.path.join(DATA_DIR, "active_tasks.json")

# ============================================================
# 4. RENK PALETTİ & TASARIM SABITLERİ (2027 CYBER-INDUSTRIAL)
# ============================================================
# Frontend Tasarım Renkleri (CSS değişkenleri olarak da kullanılabilir)
COLOR_DEEP_VOID = "#070A11"
COLOR_OBSIDIAN = "#0B0F19"
COLOR_TITANIUM = "#0F172A"
COLOR_NEON_ZUMRUD = "#10B981"
COLOR_SIBERNETIK_CAMGOBEKI = "#06B6D4"
COLOR_ENDUSTRIAL_AMBER = "#F59E0B"
COLOR_DURUS_KIRMIZISI = "#EF4444"

# Tipografi sabitleri
FONT_MONO = "font-mono"
TRACKING_WIDER = "tracking-wider"

# Tasarım anahtarları
DESIGN_TITLE = "ELİAR & ELİPS TEKSTİL"
DESIGN_VERSION = "2027 Cyber-Industrial"

# ============================================================
# 5. BOT KOMUTLARI
# ============================================================
COMMAND_STOK = "/stok"
COMMAND_ZRaporu = "/zraporu"
COMMAND_AYLIKRApor = "/aylikrapor"
COMMAND_REF = "/ref"
COMMAND_GECMIS = "/gecmis"
COMMAND_BEKLEYENLER = "/bekleyenler"
COMMAND_SIFIRLA = "/sifirla"

# ============================================================
# 6. RAPORLAMA SABITLERİ
# ============================================================
REPORT_TITLE = "ELİPS TEKSTİL ELİAR PARÇA SATIŞ RAPORU"
REPORT_WEEKLY_CRON = "saturday 12:30"  # Her Cumartesi 12:30
REPORT_MONTHLY_CRON = "last day 18:00"  # Her Ayın Son Günü 18:00

# ============================================================
# 7. TASARIM SABİTLERİ
# ============================================================
MIN_TOUCH_AREA_PX = 44  # Dokunma alanı minimum px