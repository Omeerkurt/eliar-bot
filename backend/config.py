import os
from dotenv import load_dotenv

# Load environment variables from .env file
load_dotenv()

# === TELEGRAM BOT SETTINGS ===
BOT_TOKEN = os.getenv("BOT_TOKEN", "9212674639:AAGVES4GiQRUlwrXfFy6iu4IsXKYo-4jzUY")
OMER_CHAT_ID = int(os.getenv("OMER_CHAT_ID", "6915998444"))
KAMIL_CHAT_ID = int(os.getenv("KAMIL_CHAT_ID", "35013468"))

# === WEBAPP & RENDER COMPATIBILITY ===
WEBAPP_URL = os.getenv("WEBAPP_URL", "https://omeerkurt.github.io/eliar-depo/")

# === GEMINI API ===
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "AIzaSyAuUg0a1ew5V4aF1E-FTsdVinsMpXckOgQ")

# === FILE PATHS ===
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
STOCKS_DB_PATH = os.path.join(DATA_DIR, "stocks_db.json")
WEEKLY_SALES_PATH = os.path.join(DATA_DIR, "weekly_sales.json")
ACTIVE_TASKS_PATH = os.path.join(DATA_DIR, "active_tasks.json")
KATALOG_PDF_PATH = os.path.join(DATA_DIR, "katalog.pdf")

# === PARSA & OCR SETTINGS ===
PDF_PAGE_LIMIT = int(os.getenv("PDF_PAGE_LIMIT", "10"))
OCR_CONFIDENCE_THRESHOLD = float(os.getenv("OCR_CONFIDENCE_THRESHOLD", "0.7"))

# === REPORTING SETTINGS ===
REPORT_TITLE = "ELİPS TEKSTİL ELİAR PARÇA SATIŞ RAPORU"
REPORT_DATE_FORMAT = "%d.%m.%Y %H:%M"