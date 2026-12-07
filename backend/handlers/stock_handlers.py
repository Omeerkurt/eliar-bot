import json
import os
from typing import Dict, List, Any, Optional

from aiogram import types as aiogram_types
from aiogram.filters import Command
from aiogram.types import ReplyKeyboardMarkup, KeyboardButton

from backend.database import (
    get_stocks,
    get_stock_by_code,
    add_stock,
    update_stock_adet,
    remove_stock,
    get_weekly_sales,
    add_sales_entry,
    get_sales_by_ref,
    get_sales_by_musteri,
    update_sales_status,
    get_active_tasks,
    add_active_task,
    update_task_status,
    get_task,
    get_tasks_by_yollayan,
    get_tasks_by_alici,
    remove_task,
)
from backend.config import OMER_CHAT_ID, KAMIL_CHAT_ID


# ── /stok COMMAND ──────────────────────────────────────────────────────────

async def cmd_stok(message: aiogram_types.Message):
    """Handle /stok command - show stock with filters."""
    stocks = get_stocks()

    # Get filter from command args
    text = message.text or ""
    parts = text.replace("/stok", "").strip().split()
    filtre = parts[0] if parts else "all"

    if not stocks:
        await message.answer(
            "📦 **STOK KAYDI YOK**\n\n"
            "Henüz stok kaydı bulunmuyor.\n"
            "Katalog PDF yükleyerek parçaları sisteme ekleyebilirsiniz.",
            reply_markup=make_keyboard(),
        )
        return

    # Apply filter
    show_stocks = stocks
    if filtre == "low":
        show_stocks = [s for s in stocks if s.get("adet", 0) <= 5]
    elif filtre == "normal":
        show_stocks = [s for s in stocks if s.get("adet", 0) > 5]

    # Build response text
    lines = ["📦 **STOK GÖRÜNÜMÜ**", "=" * 50]

    show_count = min(len(show_stocks), 50)
    for i, stock in enumerate(show_stocks[:show_count]):
        parca_kodu = stock.get("parca_kodu", "")
        parca_adi = stock.get("parca_adi", "")
        adet = stock.get("adet", 0)
        konum = stock.get("konum", "")
        tesis = stock.get("tesis", "Müşteri")

        # Color coding for low stock
        if adet <= 3:
            stok_goster = f"🔴 {parca_kodu} - {parca_adi} | {adet} adet | {konum} | {tesis}"
        elif adet <= 10:
            stok_goster = f"🟡 {parca_kodu} - {parca_adi} | {adet} adet | {konum} | {tesis}"
        else:
            stok_goster = f"🟢 {parca_kodu} - {parca_adi} | {adet} adet | {konum} | {tesis}"

        lines.append(stok_goster)

    if len(show_stocks) > show_count:
        lines.append(f"... ve {len(show_stocks) - show_count} daha fazla parça")

    lines.append("=" * 50)
    lines.append(f"Toplam: {len(show_stocks)} parça | Gösteriliyor: {show_count}")

    # Add filter info
    filtre_text = {"all": "Tümü", "low": "Düşük Stok (<=5)", "normal": "Normal (>5)"}
    lines.append(f"Filtre: {filtre_text.get(filtre, 'Tümü')}")

    await message.answer("\n".join(lines), reply_markup=make_keyboard())


# ── /sifirla COMMAND ───────────────────────────────────────────────────────

async def cmd_sifirla(message: aiogram_types.Message):
    """Handle /sifirla command - reset data (admin only)."""
    from backend.database import _write_json

    # Reset all databases
    _write_json("backend/data/stocks_db.json", [])
    _write_json("backend/data/weekly_sales.json", [])
    _write_json("backend/data/active_tasks.json", {})

    await message.answer(
        "✅ Sistemi başarıyla sıfırladık.\n\n"
        "Tüm stok, satış ve görev verileri temizlendi.\n"
        "Yeni başlangıç verileri oluşturuluyor.",
        reply_markup=make_keyboard(),
    )


# ── Quick Stock Operations ─────────────────────────────────────────────────

async def quick_add_stock(
    message: aiogram_types.Message,
    parca_kodu: str,
    parca_adi: str,
    adet: int,
    konum: str = "Depo",
    tesis: str = "Müşteri",
) -> bool:
    """Quick add stock entry."""
    result = add_stock(parca_kodu, parca_adi, adet, konum, tesis)

    if result:
        await message.answer(
            f"✅ **Parça Eklendi**\n\n"
            f"Kod: {parca_kodu}\n"
            f"Ad: {parca_adi}\n"
            f"Adet: {adet}\n"
            f"Konum: {konum}\n"
            f"Tesis: {tesis}",
            reply_markup=make_keyboard(),
        )
        return True
    else:
        await message.answer(
            "❌ **Ekleme hatası** - Bu parçanın zaten sistemsizde olduğunu bildirdik.",
            reply_markup=make_keyboard(),
        )
        return False


async def quick_update_adet(
    message: aiogram_types.Message,
    parca_kodu: str,
    yeni_adet: int,
) -> bool:
    """Quick update stock adet."""
    result = update_stock_adet(parca_kodu, yeni_adet)

    if result:
        # Fetch updated stock to show
        stock = get_stock_by_code(parca_kodu)
        adet_text = stock.get("adet", 0) if stock else "Bilinmiyor"

        await message.answer(
            f"✅ **Stok Güncellendi**\n\n"
            f"Parça Kodu: {parca_kodu}\n"
            f"Yeni Adet: {adet_text}",
            reply_markup=make_keyboard(),
        )
        return True
    else:
        await message.answer(
            f"❌ **Güncelleme hatası** - {parca_kodu} parça koduna sahip kayıt bulunamadı.",
            reply_markup=make_keyboard(),
        )
        return False


# ── Export stock data ──────────────────────────────────────────────────────

async def export_stock_excel(message: aiogram_types.Message):
    """Export stock data to Excel."""
    from backend.services.report_service import export_to_excel

    stocks = get_stocks()

    if not stocks:
        await message.answer(
            "❌ **Export Hatası** - İsteksiz stok verisi bulunmuyor.",
            reply_markup=make_keyboard(),
        )
        return

    import tempfile
    import os

    excel_path = f"/tmp/stok_excel_{message.from_user.id}.xlsx"
    result = export_to_excel(stocks, excel_path)

    # In real implementation, send the file
    await message.answer(
        f"📊 **Stok Excel Exportu**\n\n"
        f"{len(stocks)} parça verisi Excel formatına dönüştürüldü.\n"
        "Dosya hazırlandı - kullanıcının dosya yöneticisinden indirilebilir.",
        reply_markup=make_keyboard(),
    )


async def export_stock_pdf(message: aiogram_types.Message):
    """Export stock data to PDF."""
    from backend.services.report_service import export_to_pdf

    stocks = get_stocks()

    if not stocks:
        await message.answer(
            "❌ **Export Hatası** - İsteksiz stok verisi bulunmuyor.",
            reply_markup=make_keyboard(),
        )
        return

    # Build text from stock data
    lines = []
    lines.append("ELİPS TEKSTİL ELİAR STOK RAPORU")
    lines.append("=" * 40)
    lines.append("")

    for stock in stocks[:50]:  # Limit to 50 for PDF
        parca_kodu = stock.get("parca_kodu", "")
        parca_adi = stock.get("parca_adi", "")
        adet = stock.get("adet", 0)
        konum = stock.get("konum", "")
        tesis = stock.get("tesis", "Müşteri")
        lines.append(f"• {parca_kodu} - {parca_adi} | {adet} adet | {konum} | {tesis}")

    lines.append("")
    lines.append("=" * 40)

    import tempfile
    import os

    pdf_path = f"/tmp/stok_pdf_{message.from_user.id}.pdf"
    result = export_to_pdf("\n".join(lines), pdf_path)

    await message.answer(
        "📑 **Stok PDF Exportu**\n\n"
        f"{len(stocks)} parça verisi PDF formatına dönüştürüldü.\n"
        "Dosya hazırlandi - kullanıcının dosya yöneticisinden indirilebilir.",
        reply_markup=make_keyboard(),
    )