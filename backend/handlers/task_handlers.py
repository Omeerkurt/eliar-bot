import json
import os
from datetime import datetime, timedelta
from typing import Dict, Any, Optional

from aiogram import types as aiogram_types
from aiogram.filters import Command
from aiogram.types import ReplyKeyboardMarkup, KeyboardButton

from backend.database import (
    get_active_tasks,
    add_active_task,
    update_task_status,
    get_task,
    get_tasks_by_yollayan,
    get_tasks_by_alici,
    remove_task,
)
from backend.config import OMER_CHAT_ID, KAMIL_CHAT_ID


# ── TASK CREATION (Kamil → Ömer/Kamil yönleri) ─────────────────────────────

async def assign_task(
    message: aiogram_types.Message,
    yollayan: str,
    alici: str,
    parca_kodu: str,
    parca_adi: str,
    aciklama: str = "",
) -> Dict[str, Any]:
    """Create a new work order/task."""
    task_id = f"task_{datetime.now().timestamp()}_{message.from_user.id}"

    task = add_active_task(
        task_id=task_id,
        yollayan=yollayan,
        alici=alici,
        parca_kodu=parca_kodu,
        parca_adi=parca_adi,
        aciklama=aciklama,
    )

    # Show task creation confirmation with task response buttons
    await message.answer(
        f"✅ **İş Emri Oluşturuldu**\n\n"
        f"Görev ID: {task_id}\n"
        f"Yollayan: {yollayan}\n"
        f"Alıcı: {alici}\n"
        f"Parça: {parca_kodu} - {parca_adi}\n"
        f"Açıklama: {aciklama or 'Açıklama yok'}\n\n"
        "Görev durumunu takip ediniz:",
        reply_markup=make_task_response_keyboard(),
    )

    # Notify the target user if chat IDs are available
    if alici == "Ömer" and OMER_CHAT_ID:
        # Would send to Ömer's chat
        pass
    elif alici == "Kamil" and KAMIL_CHAT_ID:
        # Would send to Kamil's chat
        pass

    return task


# ── TASK RESPONSE HANDLERS (Ömer's side) ────────────────────────────────────

async def handle_task_accepted(message: aiogram_types.Message, task_id: str):
    """Handle when Ömer says 'Görevi Aldım'."""
    task = update_task_status(task_id, "aktif")

    if task:
        # Start the timer
        baslangic_zamani = datetime.now().isoformat()
        task["baslangic_zamani"] = baslangic_zamani

        # Update in database
        from backend.database import _write_json

        tasks = get_active_tasks()
        if task_id in tasks:
            tasks[task_id]["baslangic_zamani"] = baslangic_zamani
            _write_json("backend/data/active_tasks.json", tasks)

        await message.answer(
            f"👍 **Görevi Aldın**\n\n"
            f"Görev ID: {task_id}\n"
            f"Başlama zamanı: {datetime.now().strftime('%H:%M:%S')}\n\n"
            "Kronometre başlatıldı. '[✅ İşi Tamamladım]' dediğinizde süre hesaplanacaktır.",
            reply_markup=make_task_response_keyboard(),
        )
    else:
        await message.answer(
            f"❌ Görev {task_id} bulunamadı.",
            reply_markup=make_keyboard(),
        )


async def handle_interested(message: aiogram_types.Message, task_id: str):
    """Handle when Ömer says 'İlgineniyorum'."""
    task = update_task_status(task_id, "aktif")

    if task:
        await message.answer(
            f"🔍 **İlgileniyor**\n\n"
            f"Görev ID: {task_id}\n"
            "Sistemize göre görevlerde ilgileniyorsunuz diye kayıt edildi.\n"
            "Görevi aldığınızda kronometre otomatik durdurulur.",
            reply_markup=make_task_response_keyboard(),
        )
    else:
        await message.answer(
            f"❌ Görev {task_id} bulunamadı.",
            reply_markup=make_keyboard(),
        )


async def handle_task_completed(message: aiogram_types.Message, task_id: str):
    """Handle when Ömer says 'İşi Tamamladım' - calculate duration."""
    task = update_task_status(task_id, "tamamlandi")

    if task:
        # Calculate duration
        baslangic = datetime.fromisoformat(task.get("baslangic_zamani", datetime.now().isoformat()))
        now = datetime.now()
        delta = now - baslangic
        hours, remainder = divmod(int(delta.total_seconds()), 3600)
        minutes = remainder // 60

        duration_str = f"{hours} saat {minutes} dakika"

        # Update task with duration
        tasks = get_active_tasks()
        if task_id in tasks:
            tasks[task_id]["sure"] = duration_str
            tasks[task_id]["bitis_zamani"] = now.isoformat()
            _write_json("backend/data/active_tasks.json", tasks)

        # Notify Kamil
        # Would send notification to Kamil's chat
        kamil_notification = (
            f"✅ **İş Tamamlandı**\n\n"
            f"Görev ID: {task_id}\n"
            f"Yapan: Ömer\n"
            f"Süre: {duration_str}\n\n"
            "Kamil bilgilendirildi."
        )

        await message.answer(
            f"✅ **İş Tamamlandı**\n\n"
            f"Görev ID: {task_id}\n"
            f"Süre: {duration_str}\n"
            f"İşlemci: Ömer\n\n"
            "Kamil'e bildirim gönderiliyor...",
            reply_markup=make_task_response_keyboard(),
        )

        return {"sure": duration_str, "task_id": task_id}

    else:
        await message.answer(
            f"❌ Görev {task_id} bulunamadı.",
            reply_markup=make_keyboard(),
        )


# ── TASK RESPONSE HANDLERS (Kamil's side) ───────────────────────────────────

async def handle_kamil_accepted(message: aiogram_types.Message, task_id: str):
    """Handle when Kamil says 'Görevi Aldım'."""
    task = update_task_status(task_id, "aktif")

    if task:
        await message.answer(
            f"👍 **Görevi Aldın**\n\n"
            f"Görev ID: {task_id}\n"
            "Ömer'e bilgi gönderildi.\n"
            "Ömer kronometreyi başlatıyor.",
            reply_markup=make_keyboard(),
        )

        # Notify Ömer - task assigned
        # Would send to Ömer's chat
        pass
    else:
        await message.answer(
            f"❌ Görev {task_id} bulunamadı.",
            reply_markup=make_keyboard(),
        )


async def handle_kamil_interested(message: aiogram_types.Message, task_id: str):
    """Handle when Kamil says 'İlgineniyorum'."""
    task = update_task_status(task_id, "aktif")

    if task:
        await message.answer(
            f"🔍 **İlgineniyor**\n\n"
            f"Görev ID: {task_id}\n"
            "Sistemde kayıt edildi.",
            reply_markup=make_keyboard(),
        )
    else:
        await message.answer(
            f"❌ Görev {task_id} bulunamadı.",
            reply_markup=make_keyboard(),
        )


async def handle_kamil_completed(message: aiogram_types.Message, task_id: str):
    """Handle when Kamil says 'İşi Tamamladım'."""
    task = update_task_status(task_id, "tamamlandi")

    if task:
        # Get duration from task
        tasks = get_active_tasks()
        task_data = tasks.get(task_id, {})

        sure = task_data.get("sure", "Bilinmiyor")

        await message.answer(
            f"✅ **İşi Tamamlandı**\n\n"
            f"Görev ID: {task_id}\n"
            f"Ömer'in Müdahale Süresi: {sure}\n\n"
            "Kamil işi tamamladığına dair onay alındı.",
            reply_markup=make_keyboard(),
        )

        # Clear the task after some time or on request
        # Would remove task after Kamil confirms
    else:
        await message.answer(
            f"❌ Görev {task_id} bulunamadı.",
            reply_markup=make_keyboard(),
        )


# Task response keyboard
def make_task_response_keyboard() -> ReplyKeyboardMarkup:
    """Task response keyboard."""
    buttons = [
        [KeyboardButton(text="👍 Görevi Aldım"), KeyboardButton(text="🔍 İlgineniyorum")],
        [KeyboardButton(text="✅ İşi Tamamladım")],
    ]
    return ReplyKeyboardMarkup(keyboard=buttons, resize_keyboard=True, one_time_keyboard=False)


# Export handlers
HANDLERS = {
    "assign": assign_task,
    "accepted": handle_task_accepted,
    "interested": handle_interested,
    "completed": handle_task_completed,
    "kamil_accepted": handle_kamil_accepted,
    "kamil_interested": handle_kamil_interested,
    "kamil_completed": handle_kamil_completed,
}