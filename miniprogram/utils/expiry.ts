export type ExpiryState = 'none' | 'expired' | 'today' | 'warning' | 'future';
export type ExpiryPrecision = 'none' | 'month' | 'day';

export interface ExpiryMeta {
  state: ExpiryState;
  daysLeft: number | null;
  label: string;
  badgeClass: string;
  shouldRemind: boolean;
  sortValue: number;
}

const MONTH_PATTERN = /^(\d{4})-(\d{2})$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export function isValidExpiryDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const monthMatch = value.match(MONTH_PATTERN);
  if (monthMatch) {
    const month = Number(monthMatch[2]);
    return Number(monthMatch[1]) >= 1970 && month >= 1 && month <= 12;
  }
  const match = value.match(DATE_PATTERN);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

export function inferExpiryPrecision(value: unknown): ExpiryPrecision {
  if (typeof value !== 'string' || !value) return 'none';
  if (MONTH_PATTERN.test(value) && isValidExpiryDate(value)) return 'month';
  if (DATE_PATTERN.test(value) && isValidExpiryDate(value)) return 'day';
  return 'none';
}

export function normalizeExpiryPrecision(
  value: unknown,
  expiryDate: string
): ExpiryPrecision {
  const inferred = inferExpiryPrecision(expiryDate);
  if (value === inferred) return value as ExpiryPrecision;
  return inferred;
}

export function normalizeRemindDays(value: unknown): number {
  const days = Math.floor(Number(value));
  if (!Number.isFinite(days)) return 7;
  return Math.min(365, Math.max(0, days));
}

function utcDayValue(value: string): number {
  const match = value.match(DATE_PATTERN) || value.match(MONTH_PATTERN);
  if (!match) return 0;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3] || 1));
}

function todayUtcValue(now = new Date()): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

export function getExpiryMeta(
  expiryDate: string,
  remindDays: number,
  now = new Date(),
  precisionValue?: ExpiryPrecision
): ExpiryMeta {
  if (!isValidExpiryDate(expiryDate)) {
    return {
      state: 'none',
      daysLeft: null,
      label: '',
      badgeClass: '',
      shouldRemind: false,
      sortValue: Number.MAX_SAFE_INTEGER
    };
  }

  const precision = precisionValue || inferExpiryPrecision(expiryDate);
  const sortValue = utcDayValue(expiryDate);
  if (precision === 'month') {
    const match = expiryDate.match(MONTH_PATTERN) as RegExpMatchArray;
    const expiryYear = Number(match[1]);
    const expiryMonth = Number(match[2]);
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;
    const monthDifference =
      (expiryYear - currentYear) * 12 + (expiryMonth - currentMonth);
    if (monthDifference < 0) {
      return {
        state: 'expired',
        daysLeft: null,
        label: `已过期 ${Math.abs(monthDifference)} 个月`,
        badgeClass: 'expiry-expired',
        shouldRemind: true,
        sortValue
      };
    }
    if (monthDifference === 0) {
      return {
        state: 'today',
        daysLeft: null,
        label: '本月到期',
        badgeClass: 'expiry-today',
        shouldRemind: true,
        sortValue
      };
    }
    const daysUntilMonth = Math.round(
      (sortValue - todayUtcValue(now)) / DAY_MS
    );
    const shouldRemind = daysUntilMonth <= normalizeRemindDays(remindDays);
    return {
      state: shouldRemind ? 'warning' : 'future',
      daysLeft: daysUntilMonth,
      label: `${expiryYear} 年 ${expiryMonth} 月到期`,
      badgeClass: shouldRemind ? 'expiry-warning' : 'expiry-future',
      shouldRemind,
      sortValue
    };
  }

  const daysLeft = Math.round((sortValue - todayUtcValue(now)) / DAY_MS);
  if (daysLeft < 0) {
    const overdueDays = Math.abs(daysLeft);
    return {
      state: 'expired',
      daysLeft,
      label: `已过期 ${overdueDays} 天`,
      badgeClass: 'expiry-expired',
      shouldRemind: true,
      sortValue
    };
  }
  if (daysLeft === 0) {
    return {
      state: 'today',
      daysLeft,
      label: '今天过期',
      badgeClass: 'expiry-today',
      shouldRemind: true,
      sortValue
    };
  }
  if (daysLeft <= normalizeRemindDays(remindDays)) {
    return {
      state: 'warning',
      daysLeft,
      label: `${daysLeft} 天后过期`,
      badgeClass: 'expiry-warning',
      shouldRemind: true,
      sortValue
    };
  }
  return {
    state: 'future',
    daysLeft,
    label: `${expiryDate} 过期`,
    badgeClass: 'expiry-future',
    shouldRemind: false,
    sortValue
  };
}

export function formatRemindDays(days: number): string {
  const normalized = normalizeRemindDays(days);
  return normalized === 0 ? '过期当天提醒' : `提前 ${normalized} 天提醒`;
}
