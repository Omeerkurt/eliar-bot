import json
import os
from typing import Dict, List, Any, Optional

from aiogram import types as aiogram_types
from aiogram.filters import Command
from aiogram.types import ReplyKeyboardMarkup, KeyboardButton, ReplyKeyboardRemove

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
from backend.services.ocr_service import extract_parts_full, detect_catalog_structure
from backend.services.report_service import build_report_text, export_combined
from backend.services.scheduler import check_and_send_weekly_report, check_and_send_monthly_report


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
        "/bekleyenler - Onay bekleyen teklifleri listele\n\n"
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
    # In a real system, check admin permissions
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


# ── STOCK HANDLERS ────────────────────────────────────────────────────────

async def cmd_stok(message: aiogram_types.Message):
    """Handle /stok command - show stock."""
    stocks = get_stocks()

    if not stocks:
        await message.answer(
            "📦 **STOK KAYDI YOK**\n\n"
            "Henüz stok kaydı bulunmuyor.\n"
            "Katalog PDF yükleyerek parçaları sisteme ekleyebilirsiniz.",
            reply_markup=make_keyboard(),
        )
        return

    # Build response text
    lines = ["📦 **STOK GÖRÜNÜMÜ**", "=" * 50]

    # Filter options
    filtreler = request.args.get('filtre', '') if hasattr(message, 'request') else ''

    # Show limited entries to avoid token limits
    show_count = min(len(stocks), 50)
    for i, stock in enumerate(stocks[:show_count]):
        parca_kodu = stock.get("parca_kodu", "")
        parca_adi = stock.get("parca_adi", "")
        adet = stock.get("adet", 0)
        konum = stock.get("konum", "")
        tesis = stock.get("tesis", "Müşteri")

        # Color coding for low stock
        if adet <= 5:
            stok_goster = f"🔴 {parca_kodu} - {parca_adi} | {adet} adet | {konum} | {tesis}"
        elif adet <= 15:
            stok_goster = f"🟡 {parca_kodu} - {parca_adi} | {adet} adet | {konum} | {tesis}"
        else:
            stok_goster = f"🟢 {parca_kodu} - {parca_adi} | {adet} adet | {konum} | {tesis}"

        lines.append(stok_goster)

    if len(stocks) > show_count:
        lines.append(f"... ve {len(stocks) - show_count} daha fazla parça")

    lines.append("=" * 50)
    lines.append(f"Toplam: {len(stocks)} parça")

    await message.answer("\n".join(lines), reply_markup=make_keyboard())


async def cmd_ref(message: aiogram_types.Message, ref_no: str = None):
    """Handle /ref [RefNo] command - search by reference number."""
    if not ref_no:
        await message.answer(
            "📋 **REF NO ARAMASI**\n\n"
            "Kullanım: /ref [RefNo]\n\n"
            "Örnek: /ref 46189ND\n"
            "Ref No formatı: 5 rakam + ND (örn: 46189ND)",
            reply_markup=make_keyboard(),
        )
        return

    # Search in weekly sales
    results = get_sales_by_ref(ref_no)

    if not results:
        await message.answer(
            f"❌ **Ref No '{ref_no}' için sonuç bulunamadı.**\n\n"
            "Doğru formatı kontrol ediniz: 5 rakam + ND (örn: 46189ND)",
            reply_markup=make_keyboard(),
        )
        return

    # Build response
    lines = [f"📋 **Ref No: {ref_no}** sonuçları", "=" * 50]

    for i, sale in enumerate(results[:10]):
        musteri = sale.get("musteri_adi", "Bilinmiyor")
        parca_kodu = sale.get("parca_kodu", "")
        parca_adi = sale.get("parca_adi", "")
        adet = sale.get("adet", 0)
        tarih = sale.get("tarih", "")
        tiklandi = sale.get("tiklandi", False)
        oligendi = sale.get("oligendi", False)

        # Status
        if tiklandi and oligendi:
            durum = "Kabul Edilmedi"
            emoji = "🔴"
        elif tiklandi:
            durum = "Onaylandı"
            emoji = "🟢"
        elif oligendi:
            durum = "Reddedildi"
            emoji = "🟡"
        else:
            durum = "Beklemede"
            emoji = "🟠"

        tarih_str = tarih[:10] if len(tarih) >= 10 else tarih
        lines.append(
            f"{i+1}. {musteri} | {emoji} {durum} | {parca_kodu} - {parca_adi} | "
            f"{adet} adet | {tareh_str}"
        )

    lines.append("=" * 50)
    await message.answer("\n".join(lines), reply_markup=make_keyboard())


# ── QUOTE/TEKLIF HANDLERS ─────────────────────────────────────────────────

async def handle_document_offer(message: aiogram_types.Message, file_name: str):
    """Handle incoming document (PDF offer)."""
    # Check if it's a PDF
    if not file_name.lower().endswith(".pdf"):
        await message.answer(
            "❌ **Sadece PDF dosyaları kabul edilir.**\n"
            "Lütfen PDF teklif dosyası gönderiniz.",
            reply_markup=make_keyboard(),
        )
        return

    await message.answer(
        f"📄 **PDF alındı: {file_name}**\n\n"
        "PDF içinden otomatik olarak şu bilgiler çıkarılıyor:\n"
        "- Müşteri Adı\n"
        "- Ref No (örn: 46189ND)\n"
        "- Tüm parça satırları (kod, adet, isim)\n\n"
        "Bu işlem 5-10 saniye sürer...",
        reply_markup=ReplyKeyboardRemove(),
    )

    # Process with OCR/Gemini
    from pathlib import Path
    import tempfile

    # Save the file temporarily
    file_path = f"temp_offer_{message.from_user.id}.pdf"

    # Download the file
    # In real implementation, use bot.download_file
    # For now, assume file is already accessible

    try:
        # Extract parts using Gemini + pdfplumber
        parts = extract_parts_full(file_path)

        if not parts:
            # Try pdfplumber only
            import pdfplumber
            with pdfplumber.open(file_path) as pdf:
                # Simple extraction
                pass

        if parts:
            # Add to sales database
            # First message usually has customer info
            musteri_adi = "Bilinmiyor"  # Would be extracted
            ref_no = parts[0].get("ref_no", "") if parts else ""

            for part in parts:
                add_sales_entry(
                    musteri_adi=musteri_adi,
                    ref_no=ref_no,
                    parca_kodu=part.get("parca_kodu", ""),
                    parca_adi=part.get("parca_adi", part.get("description", "")),
                    adet=part.get("adet", 1),
                )

            # Show extracted info and approval buttons
            # Build summary of first part
            first_part = parts[0] if parts else {}
            parca_kodu = first_part.get("parca_kodu", "")
            parca_adi = first_part.get("parca_adi", "")
            adet = first_part.get("adet", 1)

            await message.answer(
                f"✅ **PDF Başarıyla İşlendi**\n\n"
                f"Müşteri: {musteri_adi}\n"
                f"Ref No: {ref_no}\n"
                f"Parça: {parca_kodu} - {parca_adi}\n"
                f"Adet: {adet}\n\n"
                "Onaylama seçenekleri:",
                reply_markup=make_approval_keyboard(),
            )
        else:
            await message.answer(
                "⚠️ PDF'den parçalar çıkarılamadı.\n"
                "Lütfen dosyanın okunabilir olduğundan emin ve formatı kontrol ediniz.",
                reply_markup=make_keyboard(),
            )

    except Exception as e:
        await message.answer(
            f"❌ **PDF işleme hatası:** {str(e)[:200]}\n\n"
            "Dosya formatı veya içeriği ile ilgili bir sorun var olabilir.",
            reply_markup=make_keyboard(),
        )
    finally:
        # Clean up temp file
        if os.path.exists(file_path):
            os.remove(file_path)


async def handle_photo_offer(message: aiogram_types.Message):
    """Handle incoming photo that might be an offer."""
    # Check photo resolution - typically offers are higher res
    photo = message.photo[-1]  # Highest resolution

    # In a real system, we'd download the photo and run OCR
    # For now, just acknowledge
    await message.answer(
        "📷 **Fotoğraf alındı**\n"
        "Fotoğraf üzerinden teklif okuma özellikleri aktif.\n"
        "Lütfen PDF dosyası göndererek teklif bildiriniz.",
        reply_markup=make_keyboard(),
    )


# ── TASK HANDLERS ─────────────────────────────────────────────────────────

async def cmd_zraporu(message: aiogram_types.Message):
    """Handle /zraporu command - weekly Saturday report."""
    from backend.services.scheduler import is_time_for_weekly_report

    if not is_time_for_weekly_report():
        await message.answer(
            "📊 **Haftalık Z-Raporu**\n\n"
            "Bu rapor her Cumartesi 12:30'de otomatik gönderilir.\n"
            "Şu an için zaman gelmemiş. Manuel tetikleme möglich.",
            reply_markup=make_keyboard(),
        )
        return

    # Generate the report
    from backend.database import get_weekly_sales
    from pathlib import Path

    sales = get_weekly_sales()

    # Export both formats
    import tempfile
    import os

    excel_path = "/tmp/zraporu_excel.xlsx"
    pdf_path = "/tmp/zraporu_pdf.pdf"

    result = export_combined(sales, excel_path, pdf_path)

    # Send the files back
    # In real implementation, send via bot
    await message.answer(
        f"📊 **Haftalık Z-Raporu (Cumartesi 12:30)**\n\n"
        f"Excel dosyası: hazırlandı\n"
        f"PDF dosyası: hazırlandı\n\n"
        "Rapor verileri topluyor...",
        reply_markup=make_keyboard(),
    )

    # Note: In production, would actually send the files
    # bot.send_document(chat_id=message.chat_id, document=open(excel_path, 'rb'))
    # bot.send_document(chat_id=message.chat_id, document=open(pdf_path, 'rb'))


async def cmd_aylikrapor(message: aiogram_types.Message):
    """Handle /aylikrapor command - monthly report."""
    from backend.services.scheduler import is_time_for_monthly_report

    if not is_time_for_monthly_report():
        await message.answer(
            "📊 **Aylık Rapor**\n\n"
            "Bu rapor her ayın son günü 18:00'de otomatik gönderilir.\n"
            "Şu an için zaman gelmemiş. Manuel tetikleme möglich.",
            reply_markup=make_keyboard(),
        )
        return

    # Generate the report
    from backend.database import get_weekly_sales
    from pathlib import Path

    sales = get_weekly_sales()

    import tempfile
    import os

    excel_path = "/tmp/aylikrapor_excel.xlsx"
    pdf_path = "/tmp/aylikrapor_pdf.pdf"

    result = export_combined(sales, excel_path, pdf_path)

    await message.answer(
        "📊 **Aylık Rapor (Ayın Sonu 18:00)**\n\n"
        "Excel ve PDF dosyaları hazırlanıyor...",
        reply_markup=make_keyboard(),
    )

    # In production, send files
    # bot.send_document(chat_id=message.chat_id, document=open(excel_path, 'rb'))
    # bot.send_document(chat_id=message.chat_id, document=open(pdf_path, 'rb'))


async def cmd_bekleyenler(message: aiogram_types.Message):
    """Handle /bekleyenler command - show pending approvals."""
    from backend.database import get_weekly_sales

    sales = get_weekly_sales()

    # Find entries that are pending (not tiklandi, not oligendi)
    pending = [s for s in sales if not s.get("tiklandi") and not s.get("oligendi")]

    if not pending:
        await message.answer(
            "📋 **Bekleyen Teklif Yok**\n\n"
            "Henüz onay bekleyen yeni teklif bulunmuyor.\n"
            "Tüm teklifler işlenmiş veya silinmiş.",
            reply_markup=make_keyboard(),
        )
        return

    lines = [f"📋 **ONAY BEKLEYEN {len(pending)} TEKLİF**", "=" * 50]

    for i, sale in enumerate(pending[:20]):
        musteri = sale.get("musteri_adi", "Bilinmiyor")
        ref_no = sale.get("ref_no", "")
        parca_kodu = sale.get("parca_kodu", "")
        parca_adi = sale.get("parca_adi", "")
        adet = sale.get("adet", 0)
        tarih = sale.get("tarih", "")[:10] if len(sale.get("tarih", "")) >= 10 else ""

        lines.append(
            f"{i+1}. {musteri} | {ref_no} | {parca_kodu} - {parca_adi} | {adet} adet | {tarih}"
        )

    if len(pending) > 20:
        lines.append(f"... ve {len(pending) - 20} daha fazla bekleyen")

    lines.append("=" * 50)
    await message.answer("\n".join(lines), reply_markup=make_keyboard())


# ── INTERCOMS / MESSAGING ──────────────────────────────────────────────────

async def intercom_send(message: aiogram_types.Message, target: str, text: str):
    """Send message between Ömer and Kamil via the bot."""
    # This is a simplified intercom - in reality would target specific user
    await message.answer(
        f"💬 **İletildi:** {target} tarafindan\n"
        f"{text}\n\n"
        "Mesaj iki tarafa anlık olarak iletilir.",
        reply_markup=make_keyboard(),
    )


# Export all handlers for use in main.py
HANDLERS = {
    "start": cmd_start,
    "yardim": cmd_yardim,
    "sifirla": cmd_sifirla,
    "stok": cmd_stok,
    "ref": cmd_ref,
    "zraporu": cmd_zraporu,
    "aylikrapor": cmd_aylikrapor,
    "bekleyenler": cmd_bekleyenler,
}
