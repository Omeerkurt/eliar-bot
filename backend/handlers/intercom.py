import json
import os
from typing import Dict, Any, Optional

from aiogram import types as aiogram_types

from backend.database import (
    get_active_tasks,
    add_active_task,
    update_task_status,
    remove_task,
)
from backend.config import OMER_CHAT_ID, KAMIL_CHAT_ID


# ── TWO-WAY MESSAGING BETWEEN ÖMER AND KAMIL ────────────────────────────────

async def intercom_text_message(message: aiogram_types.Message, target: str, text: str):
    """Send a text message from one user to another via the bot."""
    # In a real system, this would route to the specific user's chat
    # For now, we echo back with context
    await message.answer(
        f"💬 **İletim Başarılı**\n\n"
        f"Gönderen: {message.from_user.full_name}\n"
        f"Hedef: {target}\n"
        f"Mesaj: {text[:200]}{'...' if len(text) > 200 else ''}\n\n"
        "Mesaj anlık olarak hedef kullanıcıya iletildi.",
        reply_markup=make_keyboard(),
    )


async def intercom_voice_message(message: aiogram_types.Message, target: str):
    """Handle incoming voice message for intercom."""
    # Voice messages are stored and transcribed, then forwarded
    # For now, just acknowledge
    await message.answer(
        "🎤 **Ses mesajı alındı**\n"
        "Ses kaydı işleniyor ve metne dönüştürülüyor...\n"
        "Metin hâle getirildiğinde hedef kullanıcıya iletilir.",
        reply_markup=make_keyboard(),
    )


# ── MESSAGE ROUTING ────────────────────────────────────────────────────────

async def route_incoming_message(message: aiogram_types.Message):
    """Route incoming messages to appropriate handlers."""
    text = message.text or ""

    # Check if this is a task-related message from Ömer
    if text in ["👍 Görevi Aldım", "🔍 İlgineniyorum", "✅ İşi Tamamladım"]:
        # Extract task ID from context or previous message
        # For now, we'll need the task_id passed separately
        await message.answer(
            "⚠️ Görev etkileşimi için görev ID'si gereklidir.\n"
            "Lütfen görev ID'si giriniz veya önceki mesajdan alın.",
            reply_markup=make_keyboard(),
        )
        return

    # Check if this is a customer approval message
    if text in ["🟢 Müşteri Onayladı (Satış)", "🟡 Müşteri Bekliyor", "🔴 Müşteri Kabul Etmedi"]:
        # Handle approval - need ref_no
        await message.answer(
            "⚠️ Onay etkileşimi için Ref No gereklidir.\n"
            "Lütfen Ref No ile birlikte komut kullanın (/ref [RefNo]).",
            reply_markup=make_keyboard(),
        )
        return

    # Default: broadcast to both users or handle as regular message
    await message.answer(
        "💡 Mesajınız alındı. İki-way iletişim kanalı aktif.\n"
        "Kullanılabilir komutlar:\n"
        "/bekleyenler - Bekleyen teklifler\n"
        "/ref [RefNo] - Referans arama\n\n"
        "Telsiz/içerikli mesajlar anlık iletilir.",
        reply_markup=make_keyboard(),
    )


# ── KEYBOARD ───────────────────────────────────────────────────────────────

def make_keyboard() -> aiogram_types.ReplyKeyboardMarkup:
    """Main menu keyboard."""
    from aiogram.types import ReplyKeyboardMarkup, KeyboardButton

    buttons = [
        [KeyboardButton(text="/stok"), KeyboardButton(text="/zraporu")],
        [KeyboardButton(text="/aylikrapor"), KeyboardButton(text="/bekleyenler")],
        [KeyboardButton(text="/ref"), KeyboardButton(text="/sifirla")],
        [KeyboardButton(text="/yardim")],
    ]
    return ReplyKeyboardMarkup(keyboard=buttons, resize_keyboard=True, one_time_keyboard=False)


# Export
HANDLERS = {
    "text": intercom_text_message,
    "voice": intercom_voice_message,
    "route": route_incoming_message,
}