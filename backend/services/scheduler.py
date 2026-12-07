import json
import os
from datetime import datetime, timedelta
from typing import Any, Callable, Dict, List, Optional

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
ACTIVE_TASKS_PATH = os.path.join(DATA_DIR, "active_tasks.json")
WEEKLY_SALES_PATH = os.path.join(DATA_DIR, "weekly_sales.json")


def _read_json(path: str) -> Any:
    """Read JSON file, returning empty default if not found."""
    if not os.path.exists(path):
        return [] if "sales" in path.lower() else {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data
    except (json.JSONDecodeError, ValueError):
        return [] if "sales" in path.lower() else {}


def _write_json(path: str, data: Any):
    """Write data to JSON file."""
    os.makedirs(DATA_DIR, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def get_next_saturday_1230() -> str:
    """Get the ISO timestamp for the next Saturday at 12:30 in local time."""
    now = datetime.now()
    # Find next Saturday (5 = Saturday in Python weekday())
    days_until_saturday = (5 - now.weekday()) % 7
    if days_until_saturday == 0 and now.hour >= 12 and now.minute >= 30:
        # Today is Saturday and past 12:30, so next week
        days_until_saturday = 7
    next_saturday = now + timedelta(days=days_until_saturday)
    # Set to 12:30
    target = datetime(next_saturday.year, next_saturday.month, next_saturday.day, 12, 30)
    return target.isoformat()


def get_next_month_end_1800() -> str:
    """Get the ISO timestamp for the last day of current month at 18:00."""
    now = datetime.now()
    # First day of next month
    if now.month == 12:
        first_next_month = datetime(now.year + 1, 1, 1)
    else:
        first_next_month = datetime(now.year, now.month + 1, 1)
    # Last day of current month is day before first of next month
    last_day_current = (first_next_month - timedelta(days=1)).day
    target = datetime(now.year, now.month, last_day_current, 18, 0)
    return target.isoformat()


def is_time_for_weekly_report() -> bool:
    """Check if it's time for the weekly Saturday 12:30 report."""
    next_time = get_next_saturday_1230()
    now = datetime.now()
    next_dt = datetime.fromisoformat(next_time)
    # Check if we're within 5 minutes of the target time
    diff = abs((next_dt - now).total_seconds())
    return diff <= 300  # 5 minutes tolerance


def is_time_for_monthly_report() -> bool:
    """Check if it's time for the monthly last-day 18:00 report."""
    next_time = get_next_month_end_1800()
    now = datetime.now()
    next_dt = datetime.fromisoformat(next_time)
    # Check if we're within 10 minutes of the target time
    diff = abs((next_dt - now).total_seconds())
    return diff <= 600  # 10 minutes tolerance


def trigger_weekly_report(callback: Callable[[Dict[str, str]], None]):
    """Trigger the weekly report generation and call callback with results."""
    from backend.services.report_service import export_combined, get_weekly_sales

    sales = get_weekly_sales()
    if not sales:
        # Still generate empty report
        result = export_combined([], "/tmp/weekly_report.xlsx", "/tmp/weekly_report.pdf")
    else:
        result = export_combined(sales, "/tmp/weekly_report.xlsx", "/tmp/weekly_report.pdf")
    callback(result)


def trigger_monthly_report(callback: Callable[[Dict[str, str]], None]):
    """Trigger the monthly report generation and call callback with results."""
    from backend.services.report_service import export_combined, get_weekly_sales

    sales = get_weekly_sales()
    if not sales:
        result = export_combined([], "/tmp/monthly_report.xlsx", "/tmp/monthly_report.pdf")
    else:
        result = export_combined(sales, "/tmp/monthly_report.xlsx", "/tmp/monthly_report.pdf")
    callback(result)


def add_reminder_task(task_id: str, trigger_time: str, user_id: str,
                      callback: Callable[[], None]):
    """Add a reminder task (simplified - stores in memory for this session)."""
    # In a full implementation, this would use a proper task scheduler
    # For now, we just note the request
    reminder = {
        "task_id": task_id,
        "trigger_time": trigger_time,
        "user_id": user_id,
        "callback": callback.__name__ if hasattr(callback, '__name__') else "unknown",
        "created_at": datetime.now().isoformat(),
    }
    return reminder


def get_pending_reminders() -> List[Dict]:
    """Get pending reminder tasks."""
    # Placeholder - in production would check a persistent store
    return []


def cancel_reminder(task_id: str) -> bool:
    """Cancel a scheduled reminder task."""
    return True