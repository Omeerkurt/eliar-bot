import { and, eq, gte, lte, lt } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { quotes, sales, schedulerState } from '../db/schema.ts';
import { dispatchNotification } from './telegramService.ts';
import {
  TIMEZONE,
  getMonthlyReportRange,
  getWeeklyReportRange,
} from '../lib/timezone.ts';

function getTashkentClock(): {
  dateStr: string;
  dayOfWeek: number; // 0=Pazar ... 6=Cumartesi
  dayOfMonth: number;
  isLastDayOfMonth: boolean;
  hour: number;
  minute: number;
} {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const year = Number(pick('year'));
  const month = Number(pick('month'));
  const day = Number(pick('day'));
  const hour = Number(pick('hour')) % 24;
  const minute = Number(pick('minute'));
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    dateStr: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    dayOfWeek: weekdayMap[pick('weekday')] ?? 0,
    dayOfMonth: day,
    isLastDayOfMonth: day === lastDay,
    hour,
    minute,
  };
}

async function claimJobRun(jobKey: string, runKey: string): Promise<boolean> {
  const existing = await db
    .select()
    .from(schedulerState)
    .where(eq(schedulerState.jobKey, jobKey))
    .limit(1);
  if (existing[0]?.lastRunKey === runKey) return false;

  await db
    .insert(schedulerState)
    .values({ jobKey, lastRunKey: runKey, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: schedulerState.jobKey,
      set: { lastRunKey: runKey, updatedAt: new Date() },
    });
  return true;
}

async function summarizeSales(startDate: string, endDate: string): Promise<string> {
  const rows = await db
    .select()
    .from(sales)
    .where(and(gte(sales.saleDate, startDate), lte(sales.saleDate, endDate)));
  const facilities = new Set(rows.map((r) => r.customerName.trim()).filter(Boolean)).size;
  return `Dönem: ${startDate} – ${endDate}\nToplam işlem: ${rows.length}\nHizmet verilen tesis: ${facilities}`;
}

export async function runScheduledTick(): Promise<void> {
  try {
    const clock = getTashkentClock();

    // 1) Haftalık Z-Raporu: Her Cumartesi 12:30 (Asia/Tashkent)
    if (clock.dayOfWeek === 6 && clock.hour === 12 && clock.minute >= 30 && clock.minute <= 34) {
      const ok = await claimJobRun('weekly_z_report', clock.dateStr);
      if (ok) {
        const range = getWeeklyReportRange();
        const summary = await summarizeSales(range.startDate, range.endDate);
        await dispatchNotification({
          eventType: 'REPORT',
          title: '📊 Haftalık Z-Raporu (Otomatik)',
          body: summary,
          target: 'BOTH',
        });
      }
    }

    // 2) Aylık Z-Raporu: Ayın son günü 18:00 (Asia/Tashkent)
    if (clock.isLastDayOfMonth && clock.hour === 18 && clock.minute <= 4) {
      const ok = await claimJobRun('monthly_z_report', clock.dateStr);
      if (ok) {
        const range = getMonthlyReportRange();
        const summary = await summarizeSales(range.startDate, range.endDate);
        await dispatchNotification({
          eventType: 'REPORT',
          title: '📊 Aylık Z-Raporu (Otomatik)',
          body: summary,
          target: 'BOTH',
        });
      }
    }

    // 3) 3 Günlük Bekleyen Teklif Hatırlatıcı: Her sabah 09:00 (Asia/Tashkent)
    if (clock.hour === 9 && clock.minute <= 4) {
      const ok = await claimJobRun('pending_quote_reminder', clock.dateStr);
      if (ok) {
        const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
        const staleQuotes = await db
          .select()
          .from(quotes)
          .where(and(eq(quotes.status, 'PENDING'), lt(quotes.createdAt, threeDaysAgo)));

        if (staleQuotes.length > 0) {
          const lines = staleQuotes
            .slice(0, 10)
            .map(
              (q) =>
                `• ${q.referenceNo || 'Kodsuz'} — ${q.customerName} (${q.documentDate})`,
            )
            .join('\n');
          await dispatchNotification({
            eventType: 'REMINDER',
            title: `⏰ Onay Bekleyen Teklif Hatırlatması (${staleQuotes.length})`,
            body: `3 günü aşan bekleyen teklifler:\n${lines}`,
            target: 'BOTH',
          });
        }
      }
    }
  } catch (err) {
    console.error('Zamanlayıcı hatası:', err);
  }
}

let schedulerInterval: NodeJS.Timeout | null = null;

export function startAutomationScheduler(): void {
  if (schedulerInterval) return;
  schedulerInterval = setInterval(() => {
    void runScheduledTick();
  }, 60_000);
}
