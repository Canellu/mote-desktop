import { TRIAL_REMINDER_DAYS } from "@/features/pro/trial";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long Mote has been set up before it asks. */
const MIN_AGE_DAYS = 7;
/** On how many separate days Mote has been opened before it asks. */
const MIN_DAYS_USED = 3;
const MAX_ASKS = 2;
/** How long it waits before asking the second and last time. */
const ASK_AGAIN_DAYS = 30;

export const STORE_REVIEW_URL =
  "ms-windows-store://review/?ProductId=9P910JMMP9SZ";

export interface RatingRecord {
  daysUsed: number;
  /** Local calendar day last counted, so a day counts once. */
  lastDay: string | null;
  asks: number;
  lastAskedAt: number | null;
}

export const NEW_RATING_RECORD: RatingRecord = {
  daysUsed: 0,
  lastDay: null,
  asks: 0,
  lastAskedAt: null,
};

export function countDay(record: RatingRecord, now: Date): RatingRecord {
  const today = now.toDateString();
  if (record.lastDay === today) return record;
  return { ...record, daysUsed: record.daysUsed + 1, lastDay: today };
}

export const recordAsk = (record: RatingRecord, now: number): RatingRecord => ({
  ...record,
  asks: record.asks + 1,
  lastAskedAt: now,
});

/** Somebody who went to rate Mote is not asked again. */
export const stopAsking = (record: RatingRecord): RatingRecord => ({
  ...record,
  asks: MAX_ASKS,
});

interface RatingMoment {
  record: RatingRecord;
  now: number;
  /** When the first bridge was paired, or null when that is unknown. */
  pairedAt: number | null;
  trialDaysLeft: number | null;
}

export function isRatingDue({
  record,
  now,
  pairedAt,
  trialDaysLeft,
}: RatingMoment): boolean {
  if (record.asks >= MAX_ASKS || pairedAt === null) return false;
  if (
    record.lastAskedAt !== null &&
    now - record.lastAskedAt < ASK_AGAIN_DAYS * DAY_MS
  )
    return false;
  // The end of the trial has its own reminders; one request at a time.
  if (
    trialDaysLeft !== null &&
    trialDaysLeft <= Math.max(...TRIAL_REMINDER_DAYS)
  )
    return false;
  return (
    now - pairedAt >= MIN_AGE_DAYS * DAY_MS && record.daysUsed >= MIN_DAYS_USED
  );
}

const STORAGE_KEY = "mote-rating";

/** Null when storage cannot be read, since asking could then repeat forever. */
export function readRatingRecord(): RatingRecord | null {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "null",
    );
    if (typeof saved !== "object" || saved === null) return NEW_RATING_RECORD;
    return {
      daysUsed:
        "daysUsed" in saved && typeof saved.daysUsed === "number"
          ? saved.daysUsed
          : 0,
      lastDay:
        "lastDay" in saved && typeof saved.lastDay === "string"
          ? saved.lastDay
          : null,
      asks: "asks" in saved && typeof saved.asks === "number" ? saved.asks : 0,
      lastAskedAt:
        "lastAskedAt" in saved && typeof saved.lastAskedAt === "number"
          ? saved.lastAskedAt
          : null,
    };
  } catch {
    return null;
  }
}

/** Whether the record was kept. */
export function saveRatingRecord(record: RatingRecord): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}
