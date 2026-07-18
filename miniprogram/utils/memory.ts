import type { ItemRecord, TrackingMode } from '../types/index';
import { getExpiryMeta } from './expiry';

export type MemoryFreshness = 'fresh' | 'aging' | 'stale';

export interface MemoryMeta {
  level: MemoryFreshness;
  label: string;
  description: string;
  needsReview: boolean;
  daysSinceConfirmed: number;
  windowDays: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WINDOWS: Record<TrackingMode, number> = {
  memory: 180,
  stock: 30,
  expiry: 14
};

function wholeDaysSince(timestamp: number, now: number): number {
  return Math.max(0, Math.floor((now - timestamp) / DAY_MS));
}

export function getFreshnessWindowDays(
  item: Pick<
    ItemRecord,
    'trackingMode' | 'freshnessWindowDays' | 'expiryDate' | 'remindDays' | 'expiryPrecision'
  >,
  now = new Date()
): number {
  if (
    item.freshnessWindowDays !== null &&
    Number.isInteger(item.freshnessWindowDays) &&
    item.freshnessWindowDays > 0
  ) {
    return item.freshnessWindowDays;
  }

  const defaultWindow = DEFAULT_WINDOWS[item.trackingMode];
  if (item.trackingMode !== 'expiry' || !item.expiryDate) return defaultWindow;

  const expiry = getExpiryMeta(
    item.expiryDate,
    item.remindDays,
    now,
    item.expiryPrecision
  );
  if (expiry.daysLeft === null) return defaultWindow;
  return Math.max(1, Math.min(defaultWindow, expiry.daysLeft));
}

export function getMemoryMeta(
  item: Pick<
    ItemRecord,
    | 'trackingMode'
    | 'freshnessWindowDays'
    | 'expiryDate'
    | 'remindDays'
    | 'expiryPrecision'
    | 'lastConfirmedAt'
    | 'status'
  >,
  nowTimestamp = Date.now()
): MemoryMeta {
  const now = new Date(nowTimestamp);
  const windowDays = getFreshnessWindowDays(item, now);
  const daysSinceConfirmed = wholeDaysSince(item.lastConfirmedAt, nowTimestamp);
  const active = item.status === 'active';

  if (daysSinceConfirmed <= windowDays) {
    return {
      level: 'fresh',
      label: '近期确认',
      description:
        daysSinceConfirmed === 0
          ? '今天确认过'
          : `${daysSinceConfirmed} 天前确认过`,
      needsReview: false,
      daysSinceConfirmed,
      windowDays
    };
  }

  if (daysSinceConfirmed <= windowDays * 2) {
    return {
      level: 'aging',
      label: '建议确认',
      description: `${daysSinceConfirmed} 天未确认`,
      needsReview: active,
      daysSinceConfirmed,
      windowDays
    };
  }

  return {
    level: 'stale',
    label: '记忆较旧',
    description: `${daysSinceConfirmed} 天未确认，位置可能有变化`,
    needsReview: active,
    daysSinceConfirmed,
    windowDays
  };
}

export function buildMemoryStatement(
  item: Pick<ItemRecord, 'name' | 'status'>,
  locationPath: string,
  meta: Pick<MemoryMeta, 'description'>
): string {
  if (item.status !== 'active') {
    return `${item.name}此前记录在${locationPath || '未知位置'}，当前已结束记录`;
  }
  return `${item.name}记得放在${locationPath || '未知位置'} · ${meta.description}`;
}
