export const MINUTES_PER_DAY = 24 * 60;
export const VIEW_WIDTH = 1000;
export const VIEW_HEIGHT = 112;
export const HORIZON_Y = 74;
export const DAY_AMP = 50;
export const NIGHT_AMP = 22;
export const MIN_KELVIN = 3000;
export const MAX_KELVIN = 6500;
export const TEMP_TOP_Y = 30;
export const TEMP_BOTTOM_Y = 96;
export const BRIGHTNESS_TOP_Y = 16;
export const BRIGHTNESS_BOTTOM_Y = 100;
const MIN_LABEL_GAP_PERCENT = 15;

export function onClock(minute: number): number {
  return ((minute % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

export function minuteToX(minute: number): number {
  return (minute / MINUTES_PER_DAY) * VIEW_WIDTH;
}

export function kelvinToY(kelvin: number): number {
  const clamped = Math.min(MAX_KELVIN, Math.max(MIN_KELVIN, kelvin));
  const ratio = (clamped - MIN_KELVIN) / (MAX_KELVIN - MIN_KELVIN);
  return TEMP_BOTTOM_Y - ratio * (TEMP_BOTTOM_Y - TEMP_TOP_Y);
}

export function brightnessToY(brightness: number): number {
  const clamped = Math.min(100, Math.max(0, brightness));
  return (
    BRIGHTNESS_BOTTOM_Y -
    (clamped / 100) * (BRIGHTNESS_BOTTOM_Y - BRIGHTNESS_TOP_Y)
  );
}

export function yRatioToKelvin(ratio: number): number {
  const y = ratio * VIEW_HEIGHT;
  const t = (TEMP_BOTTOM_Y - y) / (TEMP_BOTTOM_Y - TEMP_TOP_Y);
  const raw =
    MIN_KELVIN + Math.min(1, Math.max(0, t)) * (MAX_KELVIN - MIN_KELVIN);
  return Math.round(raw / 50) * 50;
}

export function yRatioToBrightness(ratio: number): number {
  const y = ratio * VIEW_HEIGHT;
  const t =
    (BRIGHTNESS_BOTTOM_Y - y) / (BRIGHTNESS_BOTTOM_Y - BRIGHTNESS_TOP_Y);
  return Math.round(Math.min(1, Math.max(0, t)) * 100);
}

/**
 * Evaluates a C1-continuous solar altitude curve in SVG y-coordinates:
 * a smooth sine arch above HORIZON_Y between morning and evening, easing into
 * a flat night baseline below HORIZON_Y with matching slope at both crossings.
 */
export function solarYAt({
  minute,
  morning,
  evening,
}: {
  minute: number;
  morning: number;
  evening: number;
}): number {
  const daySpan = onClock(evening - morning);
  if (daySpan === 0) return HORIZON_Y + NIGHT_AMP;
  const nightSpan = MINUTES_PER_DAY - daySpan;
  const sinceMorning = onClock(minute - morning);

  if (sinceMorning <= daySpan) {
    const u = sinceMorning / daySpan;
    return HORIZON_Y - DAY_AMP * Math.sin(Math.PI * u);
  }

  const distFromCrossing = Math.min(
    sinceMorning - daySpan,
    MINUTES_PER_DAY - sinceMorning,
  );
  const slopePerMin = (DAY_AMP * Math.PI) / Math.max(daySpan, 120);
  const decay = Math.max(
    slopePerMin / NIGHT_AMP,
    2.2 / Math.max(nightSpan / 2, 30),
  );
  // Sin-remapping keeps slope = 1 near crossings and 0 at solar midnight so
  // even very short summer nights round smoothly at the bottom.
  const effectiveDist =
    (nightSpan / Math.PI) * Math.sin((Math.PI * distFromCrossing) / nightSpan);
  return HORIZON_Y + NIGHT_AMP * Math.tanh(decay * effectiveDist);
}

export function buildSolarPaths({
  morning,
  evening,
}: {
  morning: number;
  evening: number;
}): { strokePath: string; areaPath: string } {
  const sampleMinutes = new Set<number>([0, MINUTES_PER_DAY, morning, evening]);
  for (let m = 10; m < MINUTES_PER_DAY; m += 10) {
    sampleMinutes.add(m);
  }
  const sorted = [...sampleMinutes].sort((a, b) => a - b);
  const commands = sorted.map((minute, index) => {
    const x = minuteToX(minute).toFixed(1);
    const y = solarYAt({ minute, morning, evening }).toFixed(1);
    return `${index === 0 ? "M" : "L"} ${x},${y}`;
  });
  const strokePath = commands.join(" ");
  const areaPath = `M 0,${HORIZON_Y} ${commands.map((cmd) => cmd.replace(/^M/, "L")).join(" ")} L ${VIEW_WIDTH},${HORIZON_Y} Z`;
  return { strokePath, areaPath };
}

/**
 * Both fades sit inside daylight: the morning fade starts at dayStart and the
 * evening fade ends at nightStart, so night values are reached as the day ends.
 */
export function eveningFade({
  dayStart,
  nightStart,
  transition,
}: {
  dayStart: number;
  nightStart: number;
  transition: number;
}): { eveningStart: number; fade: number } {
  const fade = Math.min(
    transition,
    Math.floor(onClock(nightStart - dayStart) / 2),
  );
  return { eveningStart: onClock(nightStart - fade), fade };
}

export function plannedValueAt({
  minute,
  dayStart,
  nightStart,
  transition,
  curve = false,
  dayValue,
  nightValue,
}: {
  minute: number;
  dayStart: number;
  nightStart: number;
  transition: number;
  curve?: boolean;
  dayValue: number;
  nightValue: number;
}): number {
  const daySpan = onClock(nightStart - dayStart);
  if (daySpan === 0) return nightValue;
  if (curve) {
    const sinceDay = onClock(minute - dayStart);
    if (sinceDay >= daySpan) return nightValue;
    const progress = Math.sin((Math.PI * sinceDay) / daySpan);
    return nightValue + (dayValue - nightValue) * progress;
  }
  const { eveningStart, fade: clampedTransition } = eveningFade({
    dayStart,
    nightStart,
    transition,
  });
  const dayLength = onClock(eveningStart - dayStart);
  const sinceDay = onClock(minute - dayStart);
  const daytime = sinceDay < dayLength;
  const from = daytime ? nightValue : dayValue;
  const to = daytime ? dayValue : nightValue;
  const elapsed = daytime ? sinceDay : sinceDay - dayLength;
  const progress =
    clampedTransition === 0 ? 1 : Math.min(1, elapsed / clampedTransition);
  return from + (to - from) * progress;
}

export interface ScheduleCurve {
  path: string;
  dayValue: number;
  nightValue: number;
  dayLabelPercent: number;
  nightLabelPercent: number;
  daySegments: string[];
  nightSegments: string[];
  dayRamps: string[];
  nightRamps: string[];
}

function linePath(x1: number, y1: number, x2: number, y2: number): string {
  return `M ${x1.toFixed(1)},${y1.toFixed(1)} L ${x2.toFixed(1)},${y2.toFixed(1)}`;
}

function wrapRampPaths(
  startMinute: number,
  duration: number,
  fromY: number,
  toY: number,
): string[] {
  const start = onClock(startMinute);
  if (duration <= 0) {
    const x = minuteToX(start);
    return [linePath(x, fromY, x, toY)];
  }
  if (start + duration <= MINUTES_PER_DAY) {
    return [
      linePath(minuteToX(start), fromY, minuteToX(start + duration), toY),
    ];
  }
  const splitFraction = (MINUTES_PER_DAY - start) / duration;
  const midY = fromY + (toY - fromY) * splitFraction;
  return [
    linePath(minuteToX(start), fromY, VIEW_WIDTH, midY),
    linePath(0, midY, minuteToX(start + duration - MINUTES_PER_DAY), toY),
  ];
}

function wrapFlatPaths(
  startMinute: number,
  duration: number,
  y: number,
): string[] {
  if (duration <= 0) return [];
  const clampedStart = onClock(startMinute);
  if (clampedStart + duration <= MINUTES_PER_DAY) {
    return [
      linePath(
        minuteToX(clampedStart),
        y,
        minuteToX(clampedStart + duration),
        y,
      ),
    ];
  }
  return [
    linePath(minuteToX(clampedStart), y, VIEW_WIDTH, y),
    linePath(0, y, minuteToX(clampedStart + duration - MINUTES_PER_DAY), y),
  ];
}

function wrapSampledPaths(
  startMinute: number,
  duration: number,
  evalY: (minute: number) => number,
): string[] {
  if (duration <= 0) return [];
  const start = onClock(startMinute);
  const intervals: [number, number][] =
    start + duration <= MINUTES_PER_DAY
      ? [[start, start + duration]]
      : [
          [start, MINUTES_PER_DAY],
          [0, start + duration - MINUTES_PER_DAY],
        ];
  return intervals
    .filter(([a, b]) => b - a > 1e-6)
    .map(([a, b]) => {
      const steps = Math.max(2, Math.ceil((b - a) / 10));
      const commands: string[] = [];
      for (let i = 0; i <= steps; i++) {
        const minute = a + ((b - a) * i) / steps;
        const sample = minute === MINUTES_PER_DAY ? 0 : minute;
        commands.push(
          `${i === 0 ? "M" : "L"} ${minuteToX(minute).toFixed(1)},${evalY(sample).toFixed(1)}`,
        );
      }
      return commands.join(" ");
    });
}

function buildScheduleCurve({
  dayStart,
  nightStart,
  transition,
  curve = false,
  dayValue,
  nightValue,
  valueToY,
  preferDayAbove = true,
}: {
  dayStart: number;
  nightStart: number;
  transition: number;
  curve?: boolean;
  dayValue: number;
  nightValue: number;
  valueToY: (value: number) => number;
  preferDayAbove?: boolean;
}): ScheduleCurve {
  const daySpan = onClock(nightStart - dayStart);
  const hasDay = daySpan !== 0;
  const { eveningStart, fade: clampedTransition } = eveningFade({
    dayStart,
    nightStart,
    transition,
  });
  const dayLength = onClock(eveningStart - dayStart);

  const points: { minute: number; value: number }[] = [];
  if (!hasDay) {
    points.push({ minute: 0, value: nightValue });
    points.push({ minute: MINUTES_PER_DAY, value: nightValue });
  } else if (curve) {
    const sampleMinutes = new Set<number>([
      0,
      MINUTES_PER_DAY,
      dayStart,
      nightStart,
      onClock(dayStart + daySpan / 2),
    ]);
    for (let m = 10; m < MINUTES_PER_DAY; m += 10) {
      sampleMinutes.add(m);
    }
    for (const minute of [...sampleMinutes].sort((a, b) => a - b)) {
      const sampleMinute = minute === MINUTES_PER_DAY ? 0 : minute;
      points.push({
        minute,
        value: plannedValueAt({
          minute: sampleMinute,
          dayStart,
          nightStart,
          transition,
          curve: true,
          dayValue,
          nightValue,
        }),
      });
    }
  } else if (clampedTransition === 0) {
    const edges = [dayStart, nightStart].sort((a, b) => a - b);
    const evalAt = (minute: number) =>
      plannedValueAt({
        minute,
        dayStart,
        nightStart,
        transition: 0,
        dayValue,
        nightValue,
      });
    points.push({ minute: 0, value: evalAt(0) });
    for (const edge of edges) {
      if (edge > 0) {
        points.push({ minute: edge, value: evalAt(edge - 0.001) });
        points.push({ minute: edge, value: evalAt(edge) });
      }
    }
    points.push({
      minute: MINUTES_PER_DAY,
      value: evalAt(MINUTES_PER_DAY - 0.001),
    });
  } else {
    const breaks = new Set<number>([
      0,
      MINUTES_PER_DAY,
      dayStart,
      onClock(dayStart + clampedTransition),
      eveningStart,
      nightStart,
    ]);
    for (const minute of [...breaks].sort((a, b) => a - b)) {
      const sampleMinute = minute === MINUTES_PER_DAY ? 0 : minute;
      points.push({
        minute,
        value: plannedValueAt({
          minute: sampleMinute,
          dayStart,
          nightStart,
          transition: clampedTransition,
          dayValue,
          nightValue,
        }),
      });
    }
  }

  const path = points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"} ${minuteToX(point.minute).toFixed(1)},${valueToY(point.value).toFixed(1)}`,
    )
    .join(" ");

  const dayY = valueToY(dayValue);
  const nightY = valueToY(nightValue);
  const evalCurveY = (minute: number) =>
    valueToY(
      plannedValueAt({
        minute,
        dayStart,
        nightStart,
        transition,
        curve: true,
        dayValue,
        nightValue,
      }),
    );

  const daySegments = !hasDay
    ? []
    : curve
      ? wrapSampledPaths(dayStart + daySpan * 0.25, daySpan * 0.5, evalCurveY)
      : wrapFlatPaths(
          dayStart + clampedTransition,
          dayLength - clampedTransition,
          dayY,
        );
  const nightSegments = !hasDay
    ? [linePath(0, nightY, VIEW_WIDTH, nightY)]
    : curve
      ? wrapFlatPaths(nightStart, MINUTES_PER_DAY - daySpan, nightY)
      : wrapFlatPaths(
          nightStart,
          MINUTES_PER_DAY - dayLength - clampedTransition,
          nightY,
        );
  const dayRamps = !hasDay
    ? []
    : curve
      ? wrapSampledPaths(dayStart, daySpan * 0.25, evalCurveY)
      : wrapRampPaths(dayStart, clampedTransition, nightY, dayY);
  const nightRamps = !hasDay
    ? []
    : curve
      ? wrapSampledPaths(dayStart + daySpan * 0.75, daySpan * 0.25, evalCurveY)
      : wrapRampPaths(eveningStart, clampedTransition, dayY, nightY);

  let dayLabelPercent = (dayY / VIEW_HEIGHT) * 100;
  let nightLabelPercent = (nightY / VIEW_HEIGHT) * 100;
  const dayIsAbove =
    dayValue > nightValue
      ? true
      : dayValue < nightValue
        ? false
        : preferDayAbove;
  if (Math.abs(nightLabelPercent - dayLabelPercent) < MIN_LABEL_GAP_PERCENT) {
    const mid = (dayLabelPercent + nightLabelPercent) / 2;
    const top = Math.max(
      8,
      Math.min(92 - MIN_LABEL_GAP_PERCENT, mid - MIN_LABEL_GAP_PERCENT / 2),
    );
    const bottom = top + MIN_LABEL_GAP_PERCENT;
    if (dayIsAbove) {
      dayLabelPercent = top;
      nightLabelPercent = bottom;
    } else {
      nightLabelPercent = top;
      dayLabelPercent = bottom;
    }
  }

  return {
    path,
    dayValue,
    nightValue,
    dayLabelPercent,
    nightLabelPercent,
    daySegments,
    nightSegments,
    dayRamps,
    nightRamps,
  };
}

export function buildTemperaturePath({
  dayStart,
  nightStart,
  transition,
  curve = false,
  dayKelvin,
  nightKelvin,
  preferDayAbove,
}: {
  dayStart: number;
  nightStart: number;
  transition: number;
  curve?: boolean;
  dayKelvin: number;
  nightKelvin: number;
  preferDayAbove?: boolean;
}): ScheduleCurve {
  return buildScheduleCurve({
    dayStart,
    nightStart,
    transition,
    curve,
    dayValue: dayKelvin,
    nightValue: nightKelvin,
    valueToY: kelvinToY,
    preferDayAbove,
  });
}

export function buildBrightnessPath({
  dayStart,
  nightStart,
  transition,
  curve = false,
  dayBrightness,
  nightBrightness,
  preferDayAbove,
}: {
  dayStart: number;
  nightStart: number;
  transition: number;
  curve?: boolean;
  dayBrightness: number;
  nightBrightness: number;
  preferDayAbove?: boolean;
}): ScheduleCurve {
  return buildScheduleCurve({
    dayStart,
    nightStart,
    transition,
    curve,
    dayValue: dayBrightness,
    nightValue: nightBrightness,
    valueToY: brightnessToY,
    preferDayAbove,
  });
}
