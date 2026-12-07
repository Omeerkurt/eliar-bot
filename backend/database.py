import json
import os
from datetime import datetime, timedelta
from typing import List, Dict, Any, Optional

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")


def _ensure_data_dir():
    """Ensure the data directory exists."""
    os.makedirs(DATA_DIR, exist_ok=True)


def _read_json(path: str) -> List[Dict] | Dict:
    """Read JSON file, returning empty default if not found or empty."""
    _ensure_data_dir()
    if not os.path.exists(path):
        return []
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data
    except (json.JSONDecodeError, ValueError):
        return [] if "db" in path.lower() or "stocks" in path.lower() else {}


def _write_json(path: str, data: List[Dict] | Dict):
    """Write data to JSON file."""
    _ensure_data_dir()
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


# ── STOCKS DB ──────────────────────────────────────────────────────────────

def get_stocks() -> List[Dict]:
    """Return entire stock list from stocks_db.json."""
    return _read_json(STOCKS_DB_PATH)


def get_stock_by_code(code: str) -> Optional[Dict]:
    """Find a stock entry by part code (case-insensitive)."""
    stocks = get_stocks()
    for s in stocks:
        if s.get("parca_kodu", "").lower() == code.lower():
            return s
    return None


def add_stock(parca_kodu: str, parca_adi: str, adet: int, konum: str,
              tesis: str = "Müşteri") -> Dict:
    """Add a new stock entry or update existing one by code."""
    stocks = get_stocks()
    for s in stocks:
        if s.get("parca_kodu", "").lower() == parca_kodu.lower():
            # Update existing
            s["adet"] = adet
            s["konum"] = konum
            s["tesis"] = tesis
            _write_json(STOCKS_DB_PATH, stocks)
            return s
    # Add new
    new_entry = {
        "parca_kodu": parca_kodu,
        "parca_adi": parca_adi,
        "adet": adet,
        "konum": konum,
        "tesis": tesis,
        "eklenme_tarihi": datetime.now().isoformat(),
    }
    stocks.append(new_entry)
    _write_json(STOCKS_DB_PATH, stocks)
    return new_entry


def update_stock_adet(parca_kodu: str, yeni_adet: int) -> bool:
    """Update only the adet field for a part code."""
    stocks = get_stocks()
    for s in stocks:
        if s.get("parca_kodu", "").lower() == parca_kodu.lower():
            s["adet"] = yeni_adet
            _write_json(STOCKS_DB_PATH, stocks)
            return True
    return False


def remove_stock(parca_kodu: str) -> bool:
    """Remove a stock entry by part code."""
    stocks = get_stocks()
    new_stocks = [s for s in stocks if s.get("parca_kodu", "").lower() != parca_kodu.lower()]
    if len(new_stocks) < len(stocks):
        _write_json(STOCKS_DB_PATH, new_stocks)
        return True
    return False


# ── WEEKLY SALES DB ────────────────────────────────────────────────────────

def get_weekly_sales() -> List[Dict]:
    """Return entire weekly sales list."""
    return _read_json(WEEKLY_SALES_PATH)


def add_sales_entry(musteri_adi: str, ref_no: str, parca_kodu: str,
                    parca_adi: str, adet: int, tiklandi: bool = False,
                    oligendi: bool = False, tarih: Optional[str] = None) -> Dict:
    """Add a new sales entry."""
    if tarih is None:
        tarih = datetime.now().isoformat()
    entry = {
        "musteri_adi": musteri_adi,
        "ref_no": ref_no,
        "parca_kodu": parca_kodu,
        "parca_adi": parca_adi,
        "adet": adet,
        "tiklandi": tiklandi,
        "oligendi": oligendi,
        "tarih": tarih,
    }
    sales = get_weekly_sales()
    sales.append(entry)
    _write_json(WEEKLY_SALES_PATH, sales)
    return entry


def get_sales_by_ref(ref_no: str) -> List[Dict]:
    """Find sales entries by reference number."""
    sales = get_weekly_sales()
    return [s for s in sales if s.get("ref_no", "").lower() == ref_no.lower()]


def get_sales_by_musteri(musteri_adi: str) -> List[Dict]:
    """Find sales entries by customer name."""
    sales = get_weekly_sales()
    return [s for s in sales if musteri_adi.lower() in s.get("musteri_adi", "").lower()]


def update_sales_status(ref_no: str, field: str, value: Any) -> bool:
    """Update a boolean field (tiklandi/oligendi) for a sales entry."""
    sales = get_weekly_sales()
    updated = False
    for s in sales:
        if s.get("ref_no", "").lower() == ref_no.lower():
            s[field] = value
            updated = True
    if updated:
        _write_json(WEEKLY_SALES_PATH, sales)
    return updated


# ── ACTIVE TASKS DB ────────────────────────────────────────────────────────

def get_active_tasks() -> Dict[str, Dict]:
    """Return entire active tasks dict (keyed by task_id)."""
    return _read_json(ACTIVE_TASKS_PATH) or {}


def add_active_task(task_id: str, yollayan: str, alici: str, parca_kodu: str,
                    parca_adi: str, aciklama: str = "") -> Dict:
    """Create a new active task (work order)."""
    tasks = get_active_tasks()
    baslangic_zamani = datetime.now().isoformat()
    task = {
        "task_id": task_id,
        "yollayan": yollayan,
        "alici": alici,
        "parca_kodu": parca_kodu,
        "parca_adi": parca_adi,
        "aciklama": aciklama,
        "baslangic_zamani": baslangic_zamani,
        "bitis_zamani": None,
        "durum": "aktif",
    }
    tasks[task_id] = task
    _write_json(ACTIVE_TASKS_PATH, tasks)
    return task


def update_task_status(task_id: str, durum: str, bitis_zamani: Optional[str] = None) -> Optional[Dict]:
    """Update task status and optional completion time."""
    tasks = get_active_tasks()
    if task_id in tasks:
        tasks[task_id]["durum"] = durum
        if bitis_zamani:
            tasks[task_id]["bitis_zamani"] = bitis_zamani
        elif durum == "tamamlandi":
            # Calculate duration
            baslangic = datetime.fromisoformat(tasks[task_id]["baslangic_zamani"])
            now = datetime.now()
            delta = now - baslangic
            hours, remainder = divmod(int(delta.total_seconds()), 3600)
            minutes = remainder // 60
            tasks[task_id]["sure"] = f"{hours} saat {minutes} dakika"
        _write_json(ACTIVE_TASKS_PATH, tasks)
        return tasks[task_id]
    return None


def get_task(task_id: str) -> Optional[Dict]:
    """Get a single task by ID."""
    tasks = get_active_tasks()
    return tasks.get(task_id)


def get_tasks_by_yollayan(yollayan: str) -> List[Dict]:
    """Get tasks sent by a specific user."""
    tasks = get_active_tasks()
    return [t for t in tasks.values() if t.get("yollayan", "").lower() == yollayan.lower()]


def get_tasks_by_alici(alici: str) -> List[Dict]:
    """Get tasks assigned to a specific user."""
    tasks = get_active_tasks()
    return [t for t in tasks.values() if t.get("alici", "").lower() == alici.lower()]


def remove_task(task_id: str) -> bool:
    """Remove a task by ID."""
    tasks = get_active_tasks()
    if task_id in tasks:
        del tasks[task_id]
        _write_json(ACTIVE_TASKS_PATH, tasks)
        return True
    return False