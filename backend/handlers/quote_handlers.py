import json
import os
import asyncio
from typing import Dict, List, Any, Optional

from aiogram import types as aiogram_types
from aiogram.filters import Command
from aiogram.types import ReplyKeyboardMarkup, KeyboardButton, ReplyKeyboardRemove

from backend.database import (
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
from backend.services.scheduler import is_time_for_weekly_report, is_time_for_monthly_report
from backend.config import OMER_CHAT_ID, KAMIL_CHAT_ID


# ── /ref COMMAND ───────────────────────────────────────────────────────────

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


# ── Offer Document/Photo Handling ──────────────────────────────────────────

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
    import tempfile
    import os

    # Save the file temporarily
    temp_dir = f"temp_offer_{message.from_user.id}"
    os.makedirs(temp_dir, exist_ok=True)
    file_path = os.path.join(temp_dir, file_name)

    # In real implementation, download the file from Telegram
    # For now, simulate processing
    try:
        # Extract parts using Gemini + pdfplumber
        parts = extract_parts_full(file_path)

        if not parts:
            # Try with just pdfplumber
            import pdfplumber
            with pdfplumber.open(file_path) as pdf:
                pass  # Would extract text

        if parts:
            # Get customer info from first part or message
            ref_no = parts[0].get("ref_no", "") if parts else ""
            first_part = parts[0] if parts else {}

            # Add to sales database
            musteri_adi = "Bilinmiyor"  # Would be extracted from PDF

            added_count = 0
            for part in parts:
                result = add_sales_entry(
                    musteri_adi=musteri_adi,
                    ref_no=ref_no,
                    parca_kodu=part.get("parca_kodu", ""),
                    parca_adi=part.get("parca_adi", part.get("description", "")),
                    adet=part.get("adet", 1),
                )
                if result:
                    added_count += 1

            # Show extracted info and approval buttons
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
        # Clean up temp directory
        import shutil
        if os.path.exists(temp_dir):
            shutil.rmtree(temp_dir, ignore_errors=True)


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


# ── Approval Buttons ───────────────────────────────────────────────────────

async def handle_approval_omer(message: aiogram_types.Message, approval: str):
    """Handle approval from Ömer's side."""
    # Extract ref_no from context - in real system would be from the original offer message
    # For now, we need to get it from the message or store it

    # Map approval to status
    approval_map = {
        "onaylandi": ("tiklandi", "Onaylandı", "🟢"),
        "bekliyor": ("oligendi", "Bekliyor", "🟡"),
        "reddedildi": ("oligendi", "Kabul Edilmedi", "🔴"),
    }

    # Get ref_no from the message context or ask for it
    # In real implementation, the ref_no would be associated with the original offer
    ref_no = None

    # Try to extract from message text if it contains ref info
    text = message.text or ""
    if ref_no is None:
        # Ask for ref number
        await message.answer(
            "⚠️ Onay kaydı için Ref No gereklidir.\n"
            "Lütfen Ref No giriniz (/ref [RefNo]).",
            reply_markup=make_keyboard(),
        )
        return

    # Update sales status
    field, value, emoji = approval_map.get(approval, ("", "", "?"))

    if field and ref_no:
        success = update_sales_status(ref_no, field, value.lower() == "tiklandi")

        if success:
            # Get the updated sale entry
            results = get_sales_by_ref(ref_no)
            if results:
                sale = results[0]
                musteri = sale.get("musteri_adi", "Bilinmiyor")
                parca_kodu = sale.get("parca_kodu", "")
                parca_adi = sale.get("parca_adi", "")
                adet = sale.get("adet", 0)

                # Send confirmation to both sides
                await message.answer(
                    f"✅ **Onay Kaydedildi**\n\n"
                    f"Ref No: {ref_no}\n"
                    f"Müşteri: {musteri}\n"
                    f"Parça: {parca_kodu} - {parca_adi}\n"
                    f"Adet: {adet} adet\n"
                    f"Durum: {emoji} {value}\n\n"
                    f"İşlemi yapan: Ömer",
                    reply_markup=make_keyboard(),
                )

                # Notify Kamil too (would send to Kamil's chat)
                # Would send intercom message to Kamil
        else:
            await message.answer(
                "❌ **Onay kaydedilemedi** - Ref No bulunamadı veya hata oluştu.",
                reply_markup=make_keyboard(),
            )
    else:
        await message.answer(
            "⚠️ Geçersiz onay tipi seçildi.",
            reply_markup=make_keyboard(),
        )


async def handle_approval_kamil(message: aiogram_types.Message, approval: str):
    """Handle approval from Kamil's side."""
    # Similar to Ömer's but may have different implications
    # For now, just acknowledge and update status

    # Extract ref_no from context
    ref_no = None
    text = message.text or ""

    if ref_no is None:
        await message.answer(
            "⚠️ Onay kaydı için Ref No gereklidir.\n"
            "Lütfen Ref No giriniz (/ref [RefNo]).",
            reply_markup=make_keyboard(),
        )
        return

    # Update sales status - Kamil's approval typically means "Bekliyor" or "Reddedildi"
    # We'll map to oligendi (reddedildi) as default for Kamil's approval
    field = "oligendi"
    value = False

    success = update_sales_status(ref_no, field, value)

    if success:
        await message.answer(
            f"📝 **Onay Kaydedildi**\n\n"
            f"Ref No: {ref_no}\n"
            f"Kamil tarafından: {field}\n\n"
            "Sistem güncellendi.",
            reply_markup=make_keyboard(),
        )
    else:
        await message.answer(
            "❌ **Onay kaydedilemedi** - Ref No bulunamadı.",
            reply_markup=make_keyboard(),
        )


# ── /bekleyenler COMMAND ───────────────────────────────────────────────────

async def cmd_bekleyenler(message: aiogram_types.Message):
    """Handle /bekleyenler command - show pending approvals."""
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
    lines.append("")
    lines.append("Onay butonları:")
    lines.append("  • [🟢 Müşteri Onayladı] - Satışı onayla")
    lines.append("  • [🟡 Müşteri Bekliyor] - Beklemeye al")
    lines.append("  • [🔴 Müşteri Kabul Etmedi] - Reddet")

    await message.answer("\n".join(lines), reply_markup=make_keyboard())


# ── Weekly/Monthly Report Triggers ─────────────────────────────────────────

async def trigger_weekly_report_now(message: aiogram_types.Message):
    """Manually trigger the weekly report."""
    from backend.services.scheduler import trigger_weekly_report

    async def callback(result):
        await message.answer(
            f"📊 **Haftalık Z-Raporu**\n\n"
            "Excel ve PDF raporları hazırlanıyor...\n\n"
            f"Sonuç: {result}",
            reply_markup=make_keyboard(),
        )

    trigger_weekly_report(callback)


async def trigger_monthly_report_now(message: aiogram_types.Message):
    """Manually trigger the monthly report."""
    from backend.services.scheduler import trigger_monthly_report

    async def callback(result):
        await message.answer(
            f"📊 **Aylık Rapor**\n\n"
            "Excel ve PDF raporları hazırlanıyor...\n\n"
            f"Sonuç: {result}",
            reply_markup=make_keyboard(),
        )

    trigger_monthly_report(callback)


# ── Task Handlers (Integration) ────────────────────────────────────────────

async def assign_task_from_kamil(
    message: aiogram_types.Message,
    alici: str,
    parca_kodu: str,
    parca_adi: str,
    aciklama: str = "",
) -> Dict[str, Any]:
    """Kamil'den alınan görev ataması."""
    task = add_active_task(
        task_id=f"task_{datetime.now().timestamp()}_{message.from_user.id}",
        yollayan="Kamil",
        alici=alici,
        parca_kodu=parca_kodu,
        parca_adi=parca_adi,
        aciklama=aciklama,
    )

    await message.answer(
        f"✅ **İş Emri Oluşturuldu**\n\n"
        f"Görev ID: {task.get('task_id')}\n"
        f"Yollayan: Kamil\n"
        f"Alıcı: {alici}\n"
        f"Parça: {parca_kodu} - {parca_adi}\n"
        f"Açıklama: {aciklama or 'Açıklama yok'}\n\n"
        "Görev durumunu takip ediniz:",
        reply_markup=make_task_response_keyboard(),
    )

    return task


# Export handlers
HANDLERS = {
    "ref": cmd_ref,
    "handle_approval_omer": handle_approval_omer,
    "handle_approval_kamil": handle_approval_kamil,
    "bekleyenler": cmd_bekleyenler,
    "weekly_report": trigger_weekly_report_now,
    "monthly_report": trigger_monthly_report_now,
    "assign_task": assign_task_from_kamil,
}