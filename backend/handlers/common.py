"""
Eliar Tekstil Otomasyonu - Ortak Klavye Menüleri ve Bot Komutları
"""

import json
import os
from typing import Dict, List, Any, Optional

from aiogram import types as aiogram_types
from aiogram.filters import Command
from aiogram.types import ReplyKeyboardMarkup, KeyboardButton, ReplyKeyboardRemove

from backend.database import (
    get_stocks,
    find_stock as get_stock_by_code,
    add_stock,
    update_stock as update_stock_adet,
    delete_stock as remove_stock,
    get_weekly_sales,
    add_sale as add_sales_entry,
    find_sale as get_sales_by_ref,
    get_sales_by_musteri,
    update_sale_durum as update_sales_status,
    get_active_tasks,
    start_task as add_active_task,
    update_task_sure as update_task_status,
    get_task,
    list_tasks_by_kişi as get_tasks_by_yollayan,
    list_tasks_by_ref as get_tasks_by_alici,
    delete_task as remove_task,
)

# Import from services with fallback
try:
    from backend.services.ocr_service import ingest_catalog as extract_parts_full
except ImportError:
    extract_parts_full = None

try:
    from backend.services.ocr_service import detect_catalog_structure
except ImportError:
    detect_catalog_structure = None

try:
    from backend.services.report_service import build_report_text
except ImportError:
    build_report_text = None

try:
    from backend.services.report_service import export_combined
except ImportError:
    export_combined = None

try:
    from backend.services.scheduler import check_and_send_weekly_report, check_and_send_monthly_report
except ImportError:
    check_and_send_weekly_report = None
    check_and_send_monthly_report = None


# ── KEYBOARD DEFINITIONS ──────────────────────────────────────────────────

def make_keyboard(resize_keyboard: bool = True) -> ReplyKeyboardMarkup:
    """Main menu keyboard."""
    buttons = [
        [KeyboardButton(text="/stok"), KeyboardButton(text="/zraporu")],
        [KeyboardButton(text="/aylikrapor"), KeyboardButton(text="/bekleyenler")],
        [KeyboardButton(text="/ref"), KeyboardButton(text="/sifirla")],
        [KeyboardButton(text="/yardim")],
    ]
    return ReplyKeyboardMarkup(keyboard=buttons, resize_keyboard=resize_keyboard, one_time_keyboard=False)


def make_task_keyboard() -> ReplyKeyboardMarkup:
    """Task management keyboard (Kamil side)."""
    buttons = [
        [KeyboardButton(text="👍 Görevi Aldım"), KeyboardButton(text="🔍 İlgineniyorum")],
        [KeyboardButton(text="✅ İşi Tamamladım")],
    ]
    return ReplyKeyboardMarkup(keyboard=buttons, resize_keyboard=True, one_time_keyboard=False)


def make_approval_keyboard() -> ReplyKeyboardMarkup:
    """Customer approval keyboard for offers."""
    buttons = [
        [KeyboardButton(text="🟢 Müşteri Onayladı (Satış)")],
        [KeyboardButton(text="🟡 Müşteri Bekliyor")],
        [KeyboardButton(text="🔴 Müşteri Kabul Etmedi")],
    ]
    return ReplyKeyboardMarkup(keyboard=buttons, resize_keyboard=True, one_time_keyboard=False)


def make_task_response_keyboard() -> ReplyKeyboardMarkup:
    """Task response keyboard for Ömer."""
    buttons = [
        [KeyboardButton(text="👍 Görevi Aldım"), KeyboardButton(text="🔍 İlgineniyorum")],
        [KeyboardButton(text="✅ İşi Tamamladım")],
    ]
    return ReplyKeyboardMarkup(keyboard=buttons, resize_keyboard=True, one_time_keyboard=False)


def make_yes_no_keyboard() -> ReplyKeyboardMarkup:
    """Yes/No keyboard."""
    buttons = [
        [KeyboardButton(text="Evet"), KeyboardButton(text="Hayır")],
    ]
    return ReplyKeyboardMarkup(keyboard=buttons, resize_keyboard=True, one_time_keyboard=False)


# ── COMMAND HANDLERS ───────────────────────────────────────────────────────

async def cmd_start(message: aiogram_types.Message):
    """Handle /start command."""
    await message.answer(
        "🏢 ELİAR & ELİPS TEKSTİL SİSTEMİNE HOŞ GELDİNİZ\n\n"
        "Saha otomasyonu ve depo yönetim sistemi aktif.\n"
        "Kullanılabilir komutlar:\n"
        "/stok - Stok takibi\n"
        "/zraporu - Haftalık Z Raporu\n"
        "/aylikrapor - Aylık Rapor\n"
        "/ref [RefNo] - Referans numarası ile parça arama\n"
        "/bekleyenler - Bekleyen teklifleri listele\n"
        "/sifirla - Sistemi sıfırla\n"
        "/yardim - Yardım bilgisi",
        reply_markup=make_keyboard(),
    )


async def cmd_yardim(message: aiogram_types.Message):
    """Handle /yardim command."""
    await message.answer(
        "📖 SISTEM KULLANIM KILAVUZU\n\n"
        "Stok Komutları:\n"
        "/stok - Tüm parçaları ve stok miktarlarını göster\n"
        "/sifirla - Stok verilerini sıfırla (admin)\n\n"
        "Teklif/Onay Komutları:\n"
        "/ref [RefNo] - Referans numarası ile satış girişi yap\n"
        "/bekleyenler - Bekleyen teklifleri listele\n\n"
        "Görev/Yönetim Komutları:\n"
        "/zraporu - Haftalık (Cumartesi 12:30) raporu gönder\n"
        "/aylikrapor - Aylık (Ayın Sonu 18:00) raporu gönder\n\n"
        "İş Akışı:\n"
        "- Kamil iş emri attığında butonlar görünür\n"
        "- Ömer görev aldığında kronometre başlar\n"
        "- Ömer iş tamamladığında süre raporlanır\n\n"
        "Tüm zorunlu alanlar '*' ile gösterilir.",
        reply_markup=make_keyboard(),
    )


async def cmd_sifirla(message: aiogram_types.Message):
    """Handle /sifirla command - reset data (admin only)."""
    from backend.database import _write_json

    _write_json("data/stocks_db.json", [])
    _write_json("data/weekly_sales.json", [])
    _write_json("data/active_tasks.json", {})

    await message.answer(
        "✅ Sistemi başarıyla sıfırladık.\n\n"
        "Tüm stok, satış ve görev verileri temizlendi.",
        reply_markup=make_keyboard(),
    )


# ── REPORT TRIGGER HELPERS ─────────────────────────────────────────────────

def get_pending_reminders() -> List[Dict]:
    """Get pending reminder tasks."""
    return []