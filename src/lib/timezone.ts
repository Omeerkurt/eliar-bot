export const TIMEZONE = 'Asia/Tashkent';

/**
 * Verilen Date veya ISO string için Asia/Tashkent (UTC+5) takvim gününü (YYYY-MM-DD) döndürür.
 */
export function getTashkentDateString(date: Date | string = new Date()): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) {
    return getTashkentDateString(new Date());
  }
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(d);
}

/**
 * Asia/Tashkent takvim gününden N gün öncesini/sonrasını YYYY-MM-DD olarak döndürür.
 */
export function shiftTashkentDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0);
  return getTashkentDateString(new Date(utc));
}

/**
 * Asia/Tashkent saat diliminde tarih/saat formatlar (örn. 18.12.2026 14:35).
 */
export function formatTashkentDateTime(date: Date | string | null | undefined): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('tr-TR', {
    timeZone: TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function formatTashkentDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

/**
 * Verilen YYYY-MM-DD (Asia/Tashkent, UTC+5) gününün UTC başlangıç ve bitiş timestamp aralığını döndürür.
 */
export function getTashkentDayBoundsUtc(startDateStr: string, endDateStr: string): {
  startUtc: Date;
  endUtc: Date;
} {
  const startUtc = new Date(`${startDateStr}T00:00:00+05:00`);
  const endUtc = new Date(`${endDateStr}T23:59:59.999+05:00`);
  return { startUtc, endUtc };
}

export function getWeeklyReportRange(): { startDate: string; endDate: string } {
  const today = getTashkentDateString();
  const [y, m, d] = today.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
  // Pazartesi başlangıçlı hafta
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  return {
    startDate: shiftTashkentDate(today, diffToMonday),
    endDate: today,
  };
}

export function getMonthlyReportRange(): { startDate: string; endDate: string } {
  const today = getTashkentDateString();
  const [y, m] = today.split('-');
  return {
    startDate: `${y}-${m}-01`,
    endDate: today,
  };
}

export function formatDurationSeconds(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDurationTurkish(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (hours > 0 && mins > 0) return `${hours} saat ${mins} dakika`;
  if (hours > 0) return `${hours} saat`;
  if (mins > 0) return `${mins} dakika`;
  return `${s} saniye`;
}
