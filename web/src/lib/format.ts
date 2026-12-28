export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

let seqCounter = 0;

/**
 * Plain-HTTP LAN safe unique ID generator (NEVER uses crypto.randomUUID()).
 */
export function uid(prefix = 'gc'): string {
  seqCounter = (seqCounter + 1) % 1_000_000;
  const rnd = Math.floor(Math.random() * 0x1000000).toString(36);
  return `${prefix}-${Date.now().toString(36)}-${seqCounter.toString(36)}-${rnd}`;
}

export function uploadUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (path.startsWith('http://') || path.startsWith('https://') || path.startsWith('/') || path.startsWith('blob:') || path.startsWith('data:')) {
    return path;
  }
  return `/api/uploads/${path}`;
}

export function formatCents(cents: number | null | undefined): string {
  if (cents == null || Number.isNaN(cents)) return '0';
  const yuan = cents / 100;
  if (Number.isInteger(yuan)) return String(yuan);
  const fixed1 = Math.round(yuan * 10) / 10;
  if (Math.abs(yuan - fixed1) < 0.001) return fixed1.toFixed(1);
  return yuan.toFixed(2);
}

export function formatScoreX10(scoreX10: number | null | undefined): string {
  if (scoreX10 == null || Number.isNaN(scoreX10)) return '0.0';
  return (scoreX10 / 10).toFixed(1);
}

export function formatTimeHHMM(unixSec: number, timezone?: string): string {
  try {
    const d = new Date(unixSec * 1000);
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(d);
  } catch {
    const d = new Date(unixSec * 1000);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }
}

export function shiftDateYMD(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export type TranslateFn = (key: string, vars?: Record<string, string | number>) => string;

export function formatDateLabel(
  dateStr: string,
  todayStr: string,
  t: TranslateFn,
): string {
  if (dateStr === todayStr) return t('date.today');
  if (dateStr === shiftDateYMD(todayStr, 1)) return t('date.tomorrow');
  if (dateStr === shiftDateYMD(todayStr, -1)) return t('date.yesterday');
  const parts = dateStr.split('-').map(Number);
  if (parts.length === 3 && parts[1] && parts[2]) {
    return t('date.md', { m: parts[1], d: parts[2] });
  }
  return dateStr;
}

export function formatDeadlineCountdown(
  deadlineSec: number,
  t: TranslateFn,
  timezone?: string,
  todayStr?: string,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const diff = deadlineSec - nowSec;
  if (diff <= 0) return t('deadline.ended');
  if (diff < 3600) {
    return t('deadline.minutes', { n: Math.max(1, Math.ceil(diff / 60)) });
  }
  if (diff < 6 * 3600) {
    return t('deadline.hours', { n: Math.round(diff / 3600) });
  }
  return formatOrderDeadline(deadlineSec, t, timezone, todayStr);
}

export function formatOrderDeadline(
  deadlineSec: number,
  t: TranslateFn,
  timezone?: string,
  todayStr?: string,
): string {
  const time = formatTimeHHMM(deadlineSec, timezone);
  let dateLabel = '';
  try {
    const d = new Date(deadlineSec * 1000);
    const parts = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(d);
    dateLabel = todayStr ? formatDateLabel(parts, todayStr, t) : parts;
  } catch {
    dateLabel = '';
  }
  return t('deadline.at', { date: dateLabel, time }).trim();
}
