"""
Eliar Tekstil Otomasyonu - Bot Başlatıcı ve Ana Motor
Aiogram bot + aiohttp Render uyumluluğu
"""

import asyncio
import os
import logging
from aiogram import Bot, Dispatcher, types, F
from aiogram.filters import Command
from aiogram.types import Message

# Configure logging
logging.basicConfig(level=logging.INFO)

# Bot ve Dispatcher oluştur
bot = Bot(token=os.getenv("BOT_TOKEN", "9212674639:AAGVES4GiQRUlwrXfFy6iu4IsXKYo-4jzUY"))
dp = Dispatcher()

# Import handlers with proper module structure
from backend.handlers.common import (
    cmd_start,
    cmd_yardim,
    cmd_sifirla,
    cmd_stok,
    cmd_zraporu,
    cmd_aylikrapor,
    cmd_ref,
    cmd_bekleyenler,
    cmd_sifirla,
    handle_doc_offer,
    handle_photo_offer,
    handle_approval_omer,
    handle_approval_kamil,
    cmd_bekleyenler,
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

    port = int(os.getenv("PORT", 8080))  # FIXED: removed $ from PORT
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "0.0.0.0", port)
    await site.start()
    logging.info(f"Web server started on port {port}")

    return runner


async def main():
    """Main entry point for the bot."""
    logger = logging.getLogger(__name__)
    logger.info("Starting ELIAR & ELİPS Textil Bot...")

    # Start web server for Render compatibility
    web_runner = await web_app_startup()

    try:
        # Clean up any pending /ref commands without ref numbers
        # Start polling
        await dp.start_polling(bot)
    finally:
        # Cleanup
        await dp.stop()
        await web_runner.cleanup()

if __name__ == "__main__":
    asyncio.run(main())