import { describe, expect, test } from "bun:test";
import {
  countDay,
  isRatingDue,
  NEW_RATING_RECORD,
  recordAsk,
  stopAsking,
} from "../src/features/rating/rating";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_789_000_000_000;
const regular = { ...NEW_RATING_RECORD, daysUsed: 3 };
const moment = {
  record: regular,
  now: NOW,
  pairedAt: NOW - 7 * DAY,
  trialDaysLeft: 7,
};

describe("rating request", () => {
  test("asks after a week, once Mote was opened on three days", () => {
    expect(isRatingDue(moment)).toBe(true);
    expect(isRatingDue({ ...moment, pairedAt: NOW - 7 * DAY + 1 })).toBe(false);
    expect(
      isRatingDue({ ...moment, record: { ...regular, daysUsed: 2 } }),
    ).toBe(false);
  });

  test("asks once more after 30 days, then never again", () => {
    const once = recordAsk(regular, NOW);
    const later = NOW + 30 * DAY;
    expect(isRatingDue({ ...moment, record: once, now: later - 1 })).toBe(
      false,
    );
    expect(isRatingDue({ ...moment, record: once, now: later })).toBe(true);
    const twice = recordAsk(once, later);
    expect(
      isRatingDue({ ...moment, record: twice, now: later + 365 * DAY }),
    ).toBe(false);
  });

  test("never asks somebody who went to rate it", () => {
    const rated = stopAsking(recordAsk(regular, NOW));
    expect(
      isRatingDue({ ...moment, record: rated, now: NOW + 365 * DAY }),
    ).toBe(false);
  });

  test("waits until a bridge was paired", () => {
    expect(isRatingDue({ ...moment, pairedAt: null })).toBe(false);
  });

  test("stays out of the trial's last days, and asks after it", () => {
    expect(isRatingDue({ ...moment, trialDaysLeft: 3 })).toBe(false);
    expect(isRatingDue({ ...moment, trialDaysLeft: null })).toBe(true);
  });

  test("counts a day once", () => {
    const once = countDay(NEW_RATING_RECORD, new Date(2026, 11, 25, 9));
    expect(countDay(once, new Date(2026, 11, 25, 23)).daysUsed).toBe(1);
    expect(countDay(once, new Date(2026, 11, 26, 0)).daysUsed).toBe(2);
  });
});
