import asyncio
import logging
import os
import sys
from pathlib import Path

# Add the project root to path
project_root = Path(__file__).parent.parent
sys.path.insert(0, str(project_root))

# Enable logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger(__name__)

# ── AIogram Bot Setup ──────────────────────────────────────────────────────

from aiogram import Bot, Dispatcher, types, F
from aiogram.enums import ParseMode
from aiogram.client.default import DefaultBotProperties
from aiogram.filters import Command
from aiogram.webhook.aiohttp_server import SimpleRequestHandler, setup_application

from backend.config import BOT_TOKEN, OMER_CHAT_ID, KAMIL_CHAT_ID, WEBAPP_URL
from backend.handlers.common import (
    cmd_start,
    cmd_yardim,
    cmd_sifirla,
    cmd_stok,
    cmd_ref,
    cmd_zraporu,
    cmd_aylikrapor,
    cmd_bekleyenler,
    handle_document_offer,
    handle_photo_offer,
)
from backend.handlers.task_handlers import (
    assign_task,
    handle_task_accepted,
    handle_interested,
    handle_task_completed,
    handle_kamil_accepted,
    handle_kamil_interested,
    handle_kamil_completed,
)
from backend.handlers.quote_handlers import (
    cmd_ref,
    handle_document_offer as handle_doc_offer,
    handle_photo_offer,
    handle_approval_omer,
    handle_approval_kamil,
    cmd_bekleyenler,
    trigger_weekly_report_now,
    trigger_monthly_report_now,
    assign_task_from_kamil,
)
from backend.handlers.intercom import intercom_text_message, intercom_voice_message, route_incoming_message


# Bot and Dispatcher initialization
bot = Bot(
    token=BOT_TOKEN,
    default=DefaultBotProperties(parse_mode=ParseMode.HTML)
)
dp = Dispatcher()


# ── COMMAND REGISTRATION ────────────────────────────────────────────────────

@dp.message(Command("start"))
async def start_handler(message: types.Message):
    await cmd_start(message)


@dp.message(Command("yardim"))
async def yardim_handler(message: types.Message):
    await cmd_yardim(message)


@dp.message(Command("sifirla"))
async def sifirla_handler(message: types.Message):
    await cmd_sifirla(message)


@dp.message(Command("stok"))
async def stok_handler(message: types.Message):
    await cmd_stok(message)


@dp.message(Command("ref"))
async def ref_handler(message: types.Message):
    # Extract ref no from command
    command_parts = message.text.split()
    ref_no = command_parts[1] if len(command_parts) > 1 else None
    await cmd_ref(message, ref_no=ref_no)


@dp.message(Command("zraporu"))
async def zraporu_handler(message: types.Message):
    await cmd_zraporu(message)


@dp.message(Command("aylikrapor"))
async def aylikrapor_handler(message: types.Message):
    await cmd_aylikrapor(message)


@dp.message(Command("bekleyenler"))
async def bekleyenler_handler(message: types.Message):
    await cmd_bekleyenler(message)


# ── DOCUMENT HANDLING (PDF Offers) ─────────────────────────────────────────

@dp.message(F.document)
async def document_handler(message: types.Message):
    """Handle incoming PDF documents (offers)."""
    file_name = message.document.file_name or ""
    await handle_doc_offer(message, file_name)


@dp.message(F.photo)
async def photo_handler(message: types.Message):
    """Handle incoming photos."""
    await handle_photo_offer(message)


# ── TASK INTERACTION HANDLERS ──────────────────────────────────────────────
#
# These handle the inline button presses for task management

@dp.message(F.text.in_(["👍 Görevi Aldım", "🔍 İlgineniyorum", "✅ İşi Tamamladım"]))
async def task_response_handler(message: types.Message):
    text = message.text

    # We need to know the task_id - in a real system this would be stored
    # or passed in the context. For now, we'll ask for it.
    # The task_id would typically be known from the conversation context.

    if text == "👍 Görevi Aldım":
        # Need task_id - ask user or get from context
        await message.answer(
            "⚠️ Görevi almak için görev ID'si gereklidir.\n"
            "Lütfen görev ID'si giriniz veya önceki mesajdan alın.",
            reply_markup=make_keyboard(),
        )
    elif text == "🔍 İlgineniyorum":
        await message.answer(
            "⚠️ Göreve ilgilenecek için görev ID'si gereklidir.\n"
            "Lütfen görev ID'si giriniz.",
            reply_markup=make_keyboard(),
        )
    elif text == "✅ İşi Tamamladım":
        await message.answer(
            "⚠️ İş tamamlanma kaydı için görev ID'si gereklidir.\n"
            "Lütfen görev ID'si giriniz.",
            reply_markup=make_keyboard(),
        )


# ── APPROVAL BUTTON HANDLERS ───────────────────────────────────────────────

@dp.message(F.text.in_(["🟢 Müşteri Onayladı (Satış)", "🟡 Müşteri Bekliyor", "🔴 Müşteri Kabul Etmedi"]))
async def approval_handler(message: types.Message):
    text = message.text

    # Extract Ref No from context - in real system would be from the original offer
    # For now, ask for it
    await message.answer(
        "⚠️ Onay kaydı için Ref No gereklidir.\n"
        "Lütfen Ref No giriniz (/ref [RefNo]).",
        reply_markup=make_keyboard(),
    )


# ── INTERCOM / MESSAGING HANDLERS ────────────────────────────────────────────

@dp.message()
async def general_message_handler(message: types.Message):
    """Handle general/text messages - route through intercom system."""
    await route_incoming_message(message)


# ── WEB SERVER FOR RENDER.COM ──────────────────────────────────────────────

async def web_app_startup():
    """Start the web app server for Render.com compatibility."""
    from aiohttp import web

    async def index(request):
        return web.Response(text="ELIAR & ELIPS Bot Aktif")

    async def health(request):
        return web.json_response({"status": "ok", "bot": "running"})

    app = web.Application()
    app.router.add_get("/", index)
    app.router.add_get("/health", health)

    # Listen on $PORT or default to 8080
    port = int(os.getenv("PORT", 8080))  # FIXED: removed $ from PORT
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "0.0.0.0", port)
    await site.start()

    logger.info(f"Web server started on port {port}")
    return runner


# ── MAIN ENTRY POINT ───────────────────────────────────────────────────────

async def main():
    """Main entry point for the bot."""
    logger.info("Starting ELIAR & ELIPS Textil Bot...")

    # Start web server for Render compatibility
    web_runner = await web_app_startup()

    try:
        # Clean up any pending /ref commands without ref numbers
        # Start polling
        logger.info("Starting bot polling...")
        await dp.start_polling(bot)
    finally:
        # Cleanup
        logger.info("Shutting down bot...")
        await dp.stop()
        await web_runner.cleanup()


if __name__ == "__main__":
    asyncio.run(main())