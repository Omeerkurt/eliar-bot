"""
Eliar Tekstil Otomasyonu - Bot Başlatıcı ve Ana Motor
Aiogram bot + aiohttp Render uyumluluğu (Robust imports)
"""

import asyncio
import os
import logging
import sys
from pathlib import Path

# Add paths to make imports robust regardless of working directory
current_dir = Path(__file__).resolve().parent
parent_dir = current_dir.parent
sys.path.insert(0, str(current_dir))
sys.path.insert(0, str(parent_dir))

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

from aiogram import Bot, Dispatcher, types, F
from aiogram.enums import ParseMode
from aiogram.client.default import DefaultBotProperties
from aiogram.filters import Command
from aiogram.types import Message

# Bot ve Dispatcher oluştur
bot = Bot(
    token=os.getenv("BOT_TOKEN", "9212674639:AAGVES4GiQRUlwrXfFy6iu4IsXKYo-4jzUY"),
    default=DefaultBotProperties(parse_mode=ParseMode.HTML)
)
dp = Dispatcher()

# Robust imports for handlers
try:
    from backend.handlers.common import (
        cmd_start,
        cmd_yardim,
        cmd_sifirla,
        cmd_stok,
        cmd_ref,
        cmd_zraporu,
        cmd_aylikrapor,
        cmd_bekleyenler,
        handle_doc_offer,
        handle_photo_offer,
        handle_approval_omer,
        handle_approval_kamil,
        trigger_weekly_report_now,
        trigger_monthly_report_now,
        assign_task_from_kamil,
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
except ImportError:
    from handlers.common import (
        cmd_start,
        cmd_yardim,
        cmd_sifirla,
        cmd_stok,
        cmd_ref,
        cmd_zraporu,
        cmd_aylikrapor,
        cmd_bekleyenler,
        handle_doc_offer,
        handle_photo_offer,
        handle_approval_omer,
        handle_approval_kamil,
        trigger_weekly_report_now,
        trigger_monthly_report_now,
        assign_task_from_kamil,
    )
    from handlers.task_handlers import (
        assign_task,
        handle_task_accepted,
        handle_interested,
        handle_task_completed,
        handle_kamil_accepted,
        handle_kamil_interested,
        handle_kamil_completed,
    )

# Web server setup for Render compatibility
async def web_app_startup():
    """Start the web app server for Render compatibility."""
    from aiohttp import web

    async def index(request):
        return web.Response(text="ELİAR & ELİPS Bot Aktif")

    async def health(request):
        return web.json_response({"status": "ok", "bot": "running"})

    app = web.Application()
    app.router.add_get("/", index)
    app.router.add_get("/health", health)

    port = int(os.getenv("PORT", 8080))
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "0.0.0.0", port)
    await site.start()
    logger.info(f"Web server started on port {port}")

    return runner


async def main():
    """Main entry point for the bot."""
    logger.info("Starting ELIAR & ELİPS Textil Bot...")

    # Start web server for Render compatibility
    web_runner = await web_app_startup()

    try:
        logger.info("Starting bot polling...")
        await dp.start_polling(bot)
    finally:
        logger.info("Shutting down bot...")
        await dp.stop()
        await web_runner.cleanup()


if __name__ == "__main__":
    asyncio.run(main())