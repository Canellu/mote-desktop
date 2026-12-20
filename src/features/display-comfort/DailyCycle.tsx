import {
  Moon,
  Pause,
  Play,
  RotateCcw,
  Square,
  Sun,
  Sunrise,
  Sunset,
} from "lucide-react";
import { animate, motion, useReducedMotion } from "motion/react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from "react";
import { TimeField } from "@/components/TimeField";
import { Button } from "@/components/ui/button";
import {
  formatClock,
  useFormatPreferences,
  type TimeFormat,
} from "@/stores/FormatPreferencesStore";
import {
  brightnessToY,
  buildBrightnessPath,
  buildSolarPaths,
  buildTemperaturePath,
  eveningFade,
  HORIZON_Y,
  kelvinToY,
  MAX_KELVIN,
  MIN_KELVIN,
  MINUTES_PER_DAY,
  onClock,
  VIEW_HEIGHT,
  VIEW_WIDTH,
  yRatioToBrightness,
  yRatioToKelvin,
} from "./cycleGeometry";
import type { DisplaySettings, Profile } from "./model";

function localMinute(at: number) {
  const time = new Date(at);
  return time.getHours() * 60 + time.getMinutes();
}

function to24hValue(minutes: number) {
  return formatClock(Math.floor(minutes / 60), minutes % 60, "24h");
}

function from24hValue(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

function axisTicks(format: TimeFormat): readonly string[] {
  if (format === "12h") return ["12 AM", "6 AM", "12 PM", "6 PM", "12 AM"];
  return ["00:00", "06:00", "12:00", "18:00", "24:00"];
}

function useStickyOrder(dayValue: number, nightValue: number): boolean {
  const [dayAbove, setDayAbove] = useState(() => dayValue >= nightValue);
  if (dayValue > nightValue && !dayAbove) setDayAbove(true);
  if (dayValue < nightValue && dayAbove) setDayAbove(false);
  return dayAbove;
}

type ChartControl = {
  metric: "warmth" | "brightness";
  period: "day" | "night";
};

function isSameControl(
  a: ChartControl | null,
  metric: ChartControl["metric"],
  period: ChartControl["period"],
): boolean {
  return a !== null && a.metric === metric && a.period === period;
}

const BADGE_CLASS =
  "absolute inline-flex -translate-y-1/2 cursor-ns-resize touch-none items-center gap-1 rounded-md border bg-(--settings-surface) px-1.5 py-0.5 text-[11px] leading-none transition-colors hover:bg-(--settings-raised) focus-visible:z-30 focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing";

function AxisLabelPair({
  side,
  metric,
  min,
  max,
  step,
  plotRef,
  dayAbove,
  dayValue,
  nightValue,
  dayPercent,
  nightPercent,
  dayText,
  nightText,
  dayColorClass,
  nightColorClass,
  activeControl,
  hoveredControl,
  onActiveChange,
  onHoverChange,
  valueFromRatio,
  onChange,
}: {
  side: "left" | "right";
  metric: "warmth" | "brightness";
  min: number;
  max: number;
  step: number;
  plotRef: RefObject<HTMLDivElement | null>;
  dayAbove: boolean;
  dayValue: number;
  nightValue: number;
  dayPercent: number;
  nightPercent: number;
  dayText: string;
  nightText: string;
  dayColorClass: string;
  nightColorClass: string;
  activeControl: ChartControl | null;
  hoveredControl: ChartControl | null;
  onActiveChange: (control: ChartControl | null) => void;
  onHoverChange: (control: ChartControl | null) => void;
  valueFromRatio: (ratio: number) => number;
  onChange: (period: "day" | "night", value: number) => void;
}) {
  const reducedMotion = Boolean(useReducedMotion());
  const dayRef = useRef<HTMLButtonElement>(null);
  const nightRef = useRef<HTMLButtonElement>(null);
  const prevDayAboveRef = useRef(dayAbove);
  const dragStartRef = useRef<{ y: number; moved: boolean } | null>(null);

  useEffect(() => {
    if (prevDayAboveRef.current === dayAbove) return;
    prevDayAboveRef.current = dayAbove;
    if (reducedMotion) return;

    const frontEl = dayAbove ? dayRef.current : nightRef.current;
    const backEl = dayAbove ? nightRef.current : dayRef.current;
    const inward = side === "left" ? 10 : -10;
    const ease = [0.22, 1, 0.36, 1] as const;

    if (frontEl) {
      animate(
        frontEl,
        { x: [0, inward, 0], scale: [1, 1.06, 1] },
        { duration: 0.28, ease },
      );
    }
    if (backEl) {
      animate(
        backEl,
        { scale: [1, 0.9, 1], opacity: [1, 0.55, 1] },
        { duration: 0.28, ease },
      );
    }
  }, [dayAbove, reducedMotion, side]);

  const spring = reducedMotion
    ? { duration: 0 }
    : { type: "spring" as const, stiffness: 460, damping: 32, mass: 0.7 };
  const alignClass = side === "left" ? "right-0" : "left-0";

  const renderPill = (period: "day" | "night") => {
    const isDay = period === "day";
    const value = isDay ? dayValue : nightValue;
    const percent = isDay ? dayPercent : nightPercent;
    const text = isDay ? dayText : nightText;
    const colorClass = isDay ? dayColorClass : nightColorClass;
    const ref = isDay ? dayRef : nightRef;
    const isFront = isDay ? dayAbove : !dayAbove;
    const isDragging = isSameControl(activeControl, metric, period);
    const isHighlighted =
      isDragging || isSameControl(hoveredControl, metric, period);
    const zClass = isDragging ? "z-30" : isFront ? "z-20" : "z-10";
    const label = `${isDay ? "Day" : "Night"} ${metric} on chart`;

    return (
      <motion.button
        key={period}
        ref={ref}
        type="button"
        role="slider"
        aria-label={label}
        aria-orientation="vertical"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={text}
        title={`Drag to adjust ${isDay ? "day" : "night"} ${metric}`}
        initial={false}
        animate={{ top: `${percent}%` }}
        transition={spring}
        className={`${BADGE_CLASS} ${alignClass} ${colorClass} ${zClass} ${isHighlighted ? "bg-(--settings-raised) shadow-xs" : ""}`}
        onPointerEnter={() => onHoverChange({ metric, period })}
        onPointerLeave={() => {
          if (isSameControl(hoveredControl, metric, period)) {
            onHoverChange(null);
          }
        }}
        onPointerDown={(event: PointerEvent<HTMLButtonElement>) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          dragStartRef.current = { y: event.clientY, moved: false };
          onActiveChange({ metric, period });
        }}
        onPointerMove={(event: PointerEvent<HTMLButtonElement>) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const start = dragStartRef.current;
          if (start && !start.moved) {
            if (Math.abs(event.clientY - start.y) < 2) return;
            start.moved = true;
          }
          const bounds = plotRef.current?.getBoundingClientRect();
          if (!bounds || bounds.height <= 0) return;
          const ratio = (event.clientY - bounds.top) / bounds.height;
          const next = valueFromRatio(ratio);
          if (next !== value) onChange(period, next);
        }}
        onPointerUp={(event: PointerEvent<HTMLButtonElement>) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
          dragStartRef.current = null;
          onActiveChange(null);
        }}
        onPointerCancel={() => {
          dragStartRef.current = null;
          onActiveChange(null);
        }}
        onKeyDown={(event) => {
          const steps = {
            ArrowUp: step,
            ArrowRight: step,
            ArrowDown: -step,
            ArrowLeft: -step,
            PageUp: step * 5,
            PageDown: -step * 5,
          };
          const delta = Object.entries(steps).find(
            ([key]) => key === event.key,
          )?.[1];
          if (delta === undefined) return;
          event.preventDefault();
          const next = Math.min(max, Math.max(min, value + delta));
          if (next !== value) onChange(period, next);
        }}
      >
        {isDay ? <Sun size={11} /> : <Moon size={11} />}
        {text}
      </motion.button>
    );
  };

  return (
    <>
      {renderPill("day")}
      {renderPill("night")}
    </>
  );
}

export function DailyCycle({
  settings,
  savedDayMinute,
  savedNightMinute,
  sunrise,
  sunset,
  twilightMinutes,
  current,
  paused,
  previewMinute,
  previewing,
  onPreview,
  onChangeTime,
  onChangeOffset,
  onChangeProfile,
  busy,
}: {
  settings: DisplaySettings;
  savedDayMinute: number;
  savedNightMinute: number;
  sunrise: number | null;
  sunset: number | null;
  twilightMinutes: number | null;
  current: Profile | null;
  paused: boolean;
  previewMinute: number | null;
  previewing: boolean;
  onPreview: () => void;
  onChangeTime: (period: "day" | "night", minute: number) => void;
  onChangeOffset: (offsetMinutes: number) => void;
  onChangeProfile: (period: "day" | "night", profile: Profile) => void;
  busy: boolean;
}) {
  const clockFormat = useFormatPreferences((state) => state.timeFormat);
  const [now, setNow] = useState(() => localMinute(Date.now()));
  const [activeControl, setActiveControl] = useState<ChartControl | null>(null);
  const [hoveredControl, setHoveredControl] = useState<ChartControl | null>(
    null,
  );
  const [activeRamp, setActiveRamp] = useState<"day" | "night" | null>(null);
  const [hoveredRamp, setHoveredRamp] = useState<"day" | "night" | null>(null);
  const lineDragStartRef = useRef<{ y: number; moved: boolean } | null>(null);
  const rampDragStartRef = useRef<{
    x: number;
    startValue: number;
    moved: boolean;
  } | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const idPrefix = useId();

  useEffect(() => {
    const timer = window.setInterval(
      () => setNow(localMinute(Date.now())),
      10_000,
    );
    return () => window.clearInterval(timer);
  }, []);

  const format = (minute: number) =>
    formatClock(Math.floor(minute / 60), minute % 60, clockFormat);
  const hasSolar = sunrise !== null && sunset !== null;
  const sunRiseMinute = hasSolar ? localMinute(sunrise) : null;
  const sunSetMinute = hasSolar ? localMinute(sunset) : null;
  const followSun = settings.timing === "sun" && hasSolar;
  const morning = followSun ? sunRiseMinute! : settings.dayMinute;
  const evening = followSun ? sunSetMinute! : settings.nightMinute;
  const offset = followSun ? settings.offsetMinutes : 0;
  const dayStart = onClock(morning + offset);
  const nightStart = onClock(evening + offset);
  const isCurve = settings.transitionMode === "curve";
  const usingTwilight =
    settings.transitionMode === "twilight" && twilightMinutes !== null;
  const { fade: transition } = eveningFade({
    dayStart,
    nightStart,
    transition: usingTwilight ? twilightMinutes : settings.transitionMinutes,
  });

  const dayLength = onClock(nightStart - dayStart);

  const minute = previewMinute ?? now;

  const tempDayAbove = useStickyOrder(
    settings.day.kelvin,
    settings.night.kelvin,
  );
  const brightnessDayAbove = useStickyOrder(
    settings.day.brightness,
    settings.night.brightness,
  );

  const solarPaths = hasSolar
    ? buildSolarPaths({ morning: sunRiseMinute!, evening: sunSetMinute! })
    : null;
  const tempCurve = buildTemperaturePath({
    dayStart,
    nightStart,
    transition,
    curve: isCurve,
    dayKelvin: settings.day.kelvin,
    nightKelvin: settings.night.kelvin,
    preferDayAbove: tempDayAbove,
  });
  const brightnessCurve = buildBrightnessPath({
    dayStart,
    nightStart,
    transition,
    curve: isCurve,
    dayBrightness: settings.day.brightness,
    nightBrightness: settings.night.brightness,
    preferDayAbove: brightnessDayAbove,
  });

  const nowXPercent = (onClock(minute) / MINUTES_PER_DAY) * 100;

  const horizonPercent = (HORIZON_Y / VIEW_HEIGHT) * 100;
  const sunRisePercent =
    sunRiseMinute !== null ? (sunRiseMinute / MINUTES_PER_DAY) * 100 : null;
  const sunSetPercent =
    sunSetMinute !== null ? (sunSetMinute / MINUTES_PER_DAY) * 100 : null;

  const ids = {
    dayFill: `${idPrefix}-day-fill`,
    nightFill: `${idPrefix}-night-fill`,
    dayClip: `${idPrefix}-day-clip`,
    nightClip: `${idPrefix}-night-clip`,
    arcStroke: `${idPrefix}-arc-stroke`,
    horizonStroke: `${idPrefix}-horizon-stroke`,
  };

  const renderHandle = (period: "day" | "night", at: number) => {
    const drag = (event: PointerEvent<HTMLButtonElement>) => {
      const bounds = plotRef.current?.getBoundingClientRect();
      if (!bounds || bounds.width <= 0) return;
      const ratio = Math.min(
        1,
        Math.max(0, (event.clientX - bounds.left) / bounds.width),
      );
      const raw = Math.round((ratio * MINUTES_PER_DAY) / 5) * 5;
      const next = onClock(raw === MINUTES_PER_DAY ? MINUTES_PER_DAY - 5 : raw);
      onChangeTime(period, next);
    };

    return (
      <button
        key={period}
        type="button"
        role="slider"
        aria-label={period === "day" ? "Day starts" : "Night starts"}
        aria-valuemin={0}
        aria-valuemax={MINUTES_PER_DAY - 1}
        aria-valuenow={at}
        aria-valuetext={format(at)}
        title={format(at)}
        className="absolute z-20 grid size-6 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize touch-none place-items-center rounded-full border-2 border-(--settings-surface) bg-foreground text-(--settings-surface) shadow-sm focus:z-30 focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
        style={{
          left: `${(at / MINUTES_PER_DAY) * 100}%`,
          top: `${horizonPercent}%`,
        }}
        onPointerEnter={() => setHoveredRamp(period)}
        onPointerLeave={() => {
          if (hoveredRamp === period) setHoveredRamp(null);
        }}
        onPointerDown={(event) => {
          if (event.button === 0) {
            event.currentTarget.setPointerCapture(event.pointerId);
            setActiveRamp(period);
          }
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            drag(event);
        }}
        onPointerUp={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
          setActiveRamp(null);
        }}
        onPointerCancel={() => setActiveRamp(null)}
        onKeyDown={(event) => {
          const steps = {
            ArrowRight: 1,
            ArrowUp: 1,
            ArrowLeft: -1,
            ArrowDown: -1,
            PageUp: 15,
            PageDown: -15,
          };
          const step = Object.entries(steps).find(
            ([key]) => key === event.key,
          )?.[1];
          if (step === undefined) return;
          event.preventDefault();
          const other = period === "day" ? nightStart : dayStart;
          const next = onClock(at + step);
          onChangeTime(
            period,
            next === other ? onClock(next + Math.sign(step)) : next,
          );
        }}
      >
        {period === "day" ? <Sunrise size={13} /> : <Sunset size={13} />}
      </button>
    );
  };

  const renderLineSegments = ({
    metric,
    period,
    segments,
    stroke,
    dashArray,
    currentValue,
    valueFromRatio,
  }: {
    metric: ChartControl["metric"];
    period: ChartControl["period"];
    segments: readonly string[];
    stroke: string;
    dashArray: string;
    currentValue: number;
    valueFromRatio: (ratio: number) => number;
  }) => {
    const highlighted =
      isSameControl(activeControl, metric, period) ||
      isSameControl(hoveredControl, metric, period);

    return segments.map((d, index) => (
      <g key={`${metric}-${period}-${index}`}>
        {highlighted && (
          <path
            d={d}
            fill="none"
            stroke={stroke}
            strokeWidth="2.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={dashArray}
            vectorEffect="non-scaling-stroke"
            className="pointer-events-none"
          />
        )}
        <path
          d={d}
          fill="none"
          stroke="transparent"
          strokeWidth="14"
          vectorEffect="non-scaling-stroke"
          pointerEvents="stroke"
          data-chart-segment={`${metric}-${period}`}
          className="cursor-ns-resize touch-none active:cursor-grabbing"
          onPointerEnter={() => setHoveredControl({ metric, period })}
          onPointerLeave={() => {
            if (isSameControl(hoveredControl, metric, period)) {
              setHoveredControl(null);
            }
          }}
          onPointerDown={(event: PointerEvent<SVGPathElement>) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            lineDragStartRef.current = { y: event.clientY, moved: false };
            setActiveControl({ metric, period });
          }}
          onPointerMove={(event: PointerEvent<SVGPathElement>) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const start = lineDragStartRef.current;
            if (start && !start.moved) {
              if (Math.abs(event.clientY - start.y) < 2) return;
              start.moved = true;
            }
            const bounds = plotRef.current?.getBoundingClientRect();
            if (!bounds || bounds.height <= 0) return;
            const ratio = (event.clientY - bounds.top) / bounds.height;
            const next = valueFromRatio(ratio);
            if (next !== currentValue) {
              onChangeProfile(
                period,
                metric === "warmth"
                  ? { ...settings[period], kelvin: next }
                  : { ...settings[period], brightness: next },
              );
            }
          }}
          onPointerUp={(event: PointerEvent<SVGPathElement>) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId);
            }
            lineDragStartRef.current = null;
            setActiveControl(null);
          }}
          onPointerCancel={() => {
            lineDragStartRef.current = null;
            setActiveControl(null);
          }}
        />
      </g>
    ));
  };

  const canDragRamp = settings.timing === "fixed" || followSun;

  const isRampHighlighted = (period: "day" | "night") => {
    const active = activeRamp ?? hoveredRamp;
    if (active === null) return false;
    // In Sun mode, dragging either transition shifts Solar offset for both.
    return followSun ? true : active === period;
  };

  const renderRampSegments = ({
    period,
    warmthRamps,
    brightnessRamps,
  }: {
    period: "day" | "night";
    warmthRamps: readonly string[];
    brightnessRamps: readonly string[];
  }) => {
    if (!canDragRamp) return null;
    const highlighted = isRampHighlighted(period);
    const hitPaths = [
      ...warmthRamps.map((d, i) => ({ d, key: `w-${i}` })),
      ...brightnessRamps.map((d, i) => ({ d, key: `b-${i}` })),
    ];

    const onDown = (event: PointerEvent<SVGPathElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      rampDragStartRef.current = {
        x: event.clientX,
        startValue: followSun
          ? settings.offsetMinutes
          : period === "day"
            ? dayStart
            : nightStart,
        moved: false,
      };
      setActiveRamp(period);
    };

    const onMove = (event: PointerEvent<SVGPathElement>) => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const start = rampDragStartRef.current;
      if (!start) return;
      if (!start.moved) {
        if (Math.abs(event.clientX - start.x) < 2) return;
        start.moved = true;
      }
      const bounds = plotRef.current?.getBoundingClientRect();
      if (!bounds || bounds.width <= 0) return;
      const deltaMinutes =
        ((event.clientX - start.x) / bounds.width) * MINUTES_PER_DAY;
      if (followSun) {
        const nextOffset = Math.max(
          -180,
          Math.min(180, Math.round((start.startValue + deltaMinutes) / 5) * 5),
        );
        if (nextOffset !== settings.offsetMinutes) onChangeOffset(nextOffset);
      } else {
        const other = period === "day" ? nightStart : dayStart;
        const nextMinute = onClock(
          Math.round((start.startValue + deltaMinutes) / 5) * 5,
        );
        if (
          nextMinute !== other &&
          nextMinute !== (period === "day" ? dayStart : nightStart)
        ) {
          onChangeTime(period, nextMinute);
        }
      }
    };

    const onEnd = (event: PointerEvent<SVGPathElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      rampDragStartRef.current = null;
      setActiveRamp(null);
    };

    return (
      <g key={`ramps-${period}`}>
        {highlighted &&
          brightnessRamps.map((d, i) => (
            <path
              key={`hb-${i}`}
              d={d}
              fill="none"
              stroke="var(--cycle-brightness)"
              strokeWidth="2.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="2 3.5"
              vectorEffect="non-scaling-stroke"
              className="pointer-events-none"
            />
          ))}
        {highlighted &&
          warmthRamps.map((d, i) => (
            <path
              key={`hw-${i}`}
              d={d}
              fill="none"
              stroke="var(--cycle-temp)"
              strokeWidth="2.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="5 4"
              vectorEffect="non-scaling-stroke"
              className="pointer-events-none"
            />
          ))}
        {hitPaths.map(({ d, key }) => (
          <path
            key={key}
            d={d}
            fill="none"
            stroke="transparent"
            strokeWidth="16"
            vectorEffect="non-scaling-stroke"
            pointerEvents="stroke"
            data-chart-ramp={period}
            className="cursor-ew-resize touch-none active:cursor-grabbing"
            onPointerEnter={() => setHoveredRamp(period)}
            onPointerLeave={() => {
              if (hoveredRamp === period) setHoveredRamp(null);
            }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onEnd}
            onPointerCancel={() => {
              rampDragStartRef.current = null;
              setActiveRamp(null);
            }}
          />
        ))}
      </g>
    );
  };

  const times = [
    {
      period: "day" as const,
      title: followSun ? "Sunrise" : "Day starts",
      icon: Sunrise,
      at: morning,
      savedAt: savedDayMinute,
      subtext:
        followSun && offset !== 0
          ? `Transition at ${format(dayStart)}`
          : settings.timing === "fixed" && sunRiseMinute !== null
            ? `Sunrise ${format(sunRiseMinute)}`
            : null,
    },
    {
      period: "night" as const,
      title: followSun ? "Sunset" : "Night starts",
      icon: Sunset,
      at: evening,
      savedAt: savedNightMinute,
      subtext:
        followSun && offset !== 0
          ? `Transition at ${format(nightStart)}`
          : settings.timing === "fixed" && sunSetMinute !== null
            ? `Sunset ${format(sunSetMinute)}`
            : null,
    },
  ];

  const ticks = axisTicks(clockFormat);
  const fadeSummary = isCurve
    ? "sun curve"
    : transition === 0
      ? "instant"
      : usingTwilight
        ? `${transition} min twilight`
        : `${transition} min fade`;
  const chartDescription = `${hasSolar ? `Daylight runs from ${format(sunRiseMinute!)} to ${format(sunSetMinute!)}. ` : ""}Scheduled screen warmth shifts between ${settings.day.kelvin} K in the day and ${settings.night.kelvin} K at night, and brightness shifts between ${settings.day.brightness}% and ${settings.night.brightness}% with a ${fadeSummary}.`;
  const hasSubtext = times.some((entry) => entry.subtext !== null);

  return (
    <section
      aria-label="Daylight and screen schedule"
      className="grid gap-4 pt-1 tabular-nums [--cycle-brightness:oklch(0.36_0_0)] [--cycle-day-text:oklch(0.48_0.12_72)] [--cycle-day:oklch(0.66_0.15_74)] [--cycle-night:oklch(0.52_0.13_258)] [--cycle-temp:oklch(0.46_0.13_250)] dark:[--cycle-brightness:oklch(0.88_0_0)] dark:[--cycle-day-text:oklch(0.83_0.1_77)] dark:[--cycle-day:oklch(0.76_0.13_77)] dark:[--cycle-night:oklch(0.54_0.12_260)] dark:[--cycle-temp:oklch(0.82_0.09_248)]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-muted-foreground">
        <div className="flex items-baseline gap-2" aria-live="polite">
          {current ? (
            <>
              <span className="text-2xl leading-tight font-semibold text-foreground">
                {current.kelvin} K
              </span>
              <span className="text-sm">{current.brightness}% brightness</span>
            </>
          ) : (
            <span className="text-base font-medium text-foreground">
              {paused
                ? "Original display settings"
                : "Display outside Mote control"}
            </span>
          )}
        </div>
        <span className="text-xs">
          {previewing ? "Preview" : "Now"} · {format(Math.floor(minute))}
        </span>
      </div>

      <figure className="grid gap-2" aria-label={chartDescription}>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 pb-1 text-xs">
          {hasSolar && (
            <span className="inline-flex items-center gap-1.5 text-(--cycle-day-text)">
              <span
                aria-hidden="true"
                className="h-0.5 w-4 rounded-full bg-current"
              />
              Daylight
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 text-(--cycle-temp)">
            <span
              aria-hidden="true"
              className="h-0.5 w-[18px]"
              style={{
                background:
                  "repeating-linear-gradient(to right, currentColor 0 5px, transparent 5px 8px)",
              }}
            />
            Warmth · {fadeSummary}
          </span>
          <span className="inline-flex items-center gap-1.5 text-(--cycle-brightness)">
            <span
              aria-hidden="true"
              className="h-0.5 w-4"
              style={{
                background:
                  "repeating-linear-gradient(to right, currentColor 0 2px, transparent 2px 5px)",
              }}
            />
            Brightness
          </span>
        </div>

        <div className="grid grid-cols-[3.5rem_minmax(0,1fr)_4.25rem] items-stretch gap-x-2">
          <div className="relative h-[clamp(144px,24vw,164px)]">
            <AxisLabelPair
              side="left"
              metric="brightness"
              min={0}
              max={100}
              step={1}
              plotRef={plotRef}
              dayAbove={brightnessDayAbove}
              dayValue={brightnessCurve.dayValue}
              nightValue={brightnessCurve.nightValue}
              dayPercent={brightnessCurve.dayLabelPercent}
              nightPercent={brightnessCurve.nightLabelPercent}
              dayText={`${brightnessCurve.dayValue}%`}
              nightText={`${brightnessCurve.nightValue}%`}
              dayColorClass="border-(--cycle-brightness)/25 text-(--cycle-brightness) hover:border-(--cycle-brightness)/50"
              nightColorClass="border-(--cycle-brightness)/25 text-(--cycle-brightness) hover:border-(--cycle-brightness)/50"
              activeControl={activeControl}
              hoveredControl={hoveredControl}
              onActiveChange={setActiveControl}
              onHoverChange={setHoveredControl}
              valueFromRatio={yRatioToBrightness}
              onChange={(period, brightness) =>
                onChangeProfile(period, { ...settings[period], brightness })
              }
            />
          </div>

          <div
            ref={plotRef}
            data-chart-plot
            className="relative h-[clamp(144px,24vw,164px)] w-full"
          >
            <svg
              viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
              preserveAspectRatio="none"
              aria-hidden="true"
              className="block size-full overflow-visible"
            >
              <defs>
                <clipPath id={ids.dayClip}>
                  <rect x="0" y="0" width={VIEW_WIDTH} height={HORIZON_Y} />
                </clipPath>
                <clipPath id={ids.nightClip}>
                  <rect
                    x="0"
                    y={HORIZON_Y}
                    width={VIEW_WIDTH}
                    height={VIEW_HEIGHT - HORIZON_Y}
                  />
                </clipPath>

                <linearGradient
                  id={ids.dayFill}
                  x1="0"
                  y1="24"
                  x2="0"
                  y2={HORIZON_Y}
                  gradientUnits="userSpaceOnUse"
                >
                  <stop
                    offset="0%"
                    stopColor="var(--cycle-day)"
                    stopOpacity="0.24"
                  />
                  <stop
                    offset="72%"
                    stopColor="var(--cycle-day)"
                    stopOpacity="0.06"
                  />
                  <stop
                    offset="100%"
                    stopColor="var(--cycle-day)"
                    stopOpacity="0"
                  />
                </linearGradient>

                <linearGradient
                  id={ids.nightFill}
                  x1="0"
                  y1={HORIZON_Y}
                  x2="0"
                  y2="96"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop
                    offset="0%"
                    stopColor="var(--cycle-night)"
                    stopOpacity="0.02"
                  />
                  <stop
                    offset="100%"
                    stopColor="var(--cycle-night)"
                    stopOpacity="0.16"
                  />
                </linearGradient>

                <linearGradient
                  id={ids.arcStroke}
                  x1="0"
                  y1={HORIZON_Y - 8}
                  x2="0"
                  y2={HORIZON_Y + 6}
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="var(--cycle-day)" />
                  <stop offset="100%" stopColor="var(--cycle-night)" />
                </linearGradient>

                <linearGradient
                  id={ids.horizonStroke}
                  x1="0%"
                  y1="0%"
                  x2="100%"
                  y2="0%"
                >
                  <stop
                    offset="0%"
                    stopColor="var(--foreground)"
                    stopOpacity="0.05"
                  />
                  <stop
                    offset="18%"
                    stopColor="var(--foreground)"
                    stopOpacity="0.14"
                  />
                  <stop
                    offset="50%"
                    stopColor="var(--foreground)"
                    stopOpacity="0.18"
                  />
                  <stop
                    offset="82%"
                    stopColor="var(--foreground)"
                    stopOpacity="0.14"
                  />
                  <stop
                    offset="100%"
                    stopColor="var(--foreground)"
                    stopOpacity="0.05"
                  />
                </linearGradient>
              </defs>

              {[
                [250, 0.05],
                [500, 0.065],
                [750, 0.05],
              ].map(([x, opacity]) => (
                <line
                  key={x}
                  x1={x}
                  y1="14"
                  x2={x}
                  y2="104"
                  stroke="var(--foreground)"
                  strokeOpacity={opacity}
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
              ))}

              {solarPaths && (
                <>
                  <path
                    d={solarPaths.areaPath}
                    fill={`url(#${ids.nightFill})`}
                    clipPath={`url(#${ids.nightClip})`}
                    className="pointer-events-none"
                  />
                  <path
                    d={solarPaths.areaPath}
                    fill={`url(#${ids.dayFill})`}
                    clipPath={`url(#${ids.dayClip})`}
                    className="pointer-events-none"
                  />
                </>
              )}

              <line
                x1="0"
                y1={HORIZON_Y}
                x2={VIEW_WIDTH}
                y2={HORIZON_Y}
                stroke={`url(#${ids.horizonStroke})`}
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
                className="pointer-events-none"
              />

              {solarPaths && (
                <path
                  d={solarPaths.strokePath}
                  fill="none"
                  stroke={`url(#${ids.arcStroke})`}
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                  className="pointer-events-none"
                />
              )}

              <path
                d={brightnessCurve.path}
                fill="none"
                stroke="var(--cycle-brightness)"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray="2 3.5"
                vectorEffect="non-scaling-stroke"
                className="pointer-events-none"
              />

              <path
                d={tempCurve.path}
                fill="none"
                stroke="var(--cycle-temp)"
                strokeWidth="1.5"
                strokeLinejoin="round"
                strokeDasharray="5 4"
                vectorEffect="non-scaling-stroke"
                className="pointer-events-none"
              />

              {renderLineSegments({
                metric: "brightness",
                period: "day",
                segments: brightnessCurve.daySegments,
                stroke: "var(--cycle-brightness)",
                dashArray: "2 3.5",
                currentValue: settings.day.brightness,
                valueFromRatio: yRatioToBrightness,
              })}
              {renderLineSegments({
                metric: "brightness",
                period: "night",
                segments: brightnessCurve.nightSegments,
                stroke: "var(--cycle-brightness)",
                dashArray: "2 3.5",
                currentValue: settings.night.brightness,
                valueFromRatio: yRatioToBrightness,
              })}
              {renderLineSegments({
                metric: "warmth",
                period: "day",
                segments: tempCurve.daySegments,
                stroke: "var(--cycle-temp)",
                dashArray: "5 4",
                currentValue: settings.day.kelvin,
                valueFromRatio: yRatioToKelvin,
              })}
              {renderLineSegments({
                metric: "warmth",
                period: "night",
                segments: tempCurve.nightSegments,
                stroke: "var(--cycle-temp)",
                dashArray: "5 4",
                currentValue: settings.night.kelvin,
                valueFromRatio: yRatioToKelvin,
              })}

              {renderRampSegments({
                period: "day",
                warmthRamps: tempCurve.dayRamps,
                brightnessRamps: brightnessCurve.dayRamps,
              })}
              {renderRampSegments({
                period: "night",
                warmthRamps: tempCurve.nightRamps,
                brightnessRamps: brightnessCurve.nightRamps,
              })}
            </svg>

            {sunRisePercent !== null && sunSetPercent !== null && (
              <>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-(--cycle-day) bg-(--settings-surface)"
                  style={{
                    left: `${sunRisePercent}%`,
                    top: `${horizonPercent}%`,
                  }}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-(--cycle-night) bg-(--settings-surface)"
                  style={{
                    left: `${sunSetPercent}%`,
                    top: `${horizonPercent}%`,
                  }}
                />
              </>
            )}

            {settings.timing === "fixed" && (
              <>
                {renderHandle("day", dayStart)}
                {renderHandle("night", nightStart)}
              </>
            )}

            <div
              aria-hidden="true"
              className={`pointer-events-none absolute top-[6%] bottom-[4%] -translate-x-1/2 border-l border-muted-foreground/50 ${current ? "" : "border-dashed"}`}
              style={{ left: `${nowXPercent}%` }}
            />
            {current ? (
              <>
                <span
                  aria-hidden="true"
                  data-current-profile="brightness"
                  className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-sm border-2 border-(--settings-surface) bg-(--cycle-brightness)"
                  style={{
                    left: `${nowXPercent}%`,
                    top: `${(brightnessToY(current.brightness) / VIEW_HEIGHT) * 100}%`,
                  }}
                />
                <span
                  aria-hidden="true"
                  data-current-profile="warmth"
                  className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-(--settings-surface) bg-(--cycle-temp)"
                  style={{
                    left: `${nowXPercent}%`,
                    top: `${(kelvinToY(current.kelvin) / VIEW_HEIGHT) * 100}%`,
                  }}
                />
              </>
            ) : paused ? (
              <span
                className="pointer-events-none absolute bottom-1 inline-flex -translate-x-1/2 items-center gap-1 rounded-md border border-border bg-(--settings-surface) px-1.5 py-0.5 text-[11px] leading-none text-muted-foreground"
                style={{
                  left: `clamp(2rem, ${nowXPercent}%, calc(100% - 2rem))`,
                }}
              >
                <Pause size={10} aria-hidden="true" />
                Paused
              </span>
            ) : null}
          </div>

          <div className="relative h-[clamp(144px,24vw,164px)]">
            <AxisLabelPair
              side="right"
              metric="warmth"
              min={MIN_KELVIN}
              max={MAX_KELVIN}
              step={50}
              plotRef={plotRef}
              dayAbove={tempDayAbove}
              dayValue={tempCurve.dayValue}
              nightValue={tempCurve.nightValue}
              dayPercent={tempCurve.dayLabelPercent}
              nightPercent={tempCurve.nightLabelPercent}
              dayText={`${tempCurve.dayValue} K`}
              nightText={`${tempCurve.nightValue} K`}
              dayColorClass="border-(--cycle-temp)/30 text-(--cycle-temp) hover:border-(--cycle-temp)/60"
              nightColorClass="border-(--cycle-temp)/30 text-(--cycle-temp) hover:border-(--cycle-temp)/60"
              activeControl={activeControl}
              hoveredControl={hoveredControl}
              onActiveChange={setActiveControl}
              onHoverChange={setHoveredControl}
              valueFromRatio={yRatioToKelvin}
              onChange={(period, kelvin) =>
                onChangeProfile(period, { ...settings[period], kelvin })
              }
            />
          </div>
        </div>

        <div className="grid grid-cols-[3.5rem_minmax(0,1fr)_4.25rem] gap-x-2">
          <div
            aria-hidden="true"
            className="relative col-start-2 h-4 text-[11px] leading-4 text-muted-foreground/80"
          >
            <span className="absolute top-0 left-0">{ticks[0]}</span>
            <span className="absolute top-0 left-1/4 -translate-x-1/2">
              {ticks[1]}
            </span>
            <span className="absolute top-0 left-1/2 -translate-x-1/2">
              {ticks[2]}
            </span>
            <span className="absolute top-0 left-3/4 -translate-x-1/2">
              {ticks[3]}
            </span>
            <span className="absolute top-0 right-0">{ticks[4]}</span>
          </div>
        </div>
      </figure>

      <div className="grid gap-2 border-t border-border/60 pt-3.5">
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
          {times.map(({ period, title, icon: Icon, at, savedAt }, index) => {
            const canReset = settings.timing === "fixed" && at !== savedAt;
            return (
              <dl
                key={period}
                className={
                  index === 1
                    ? "col-start-3 row-start-1 grid justify-items-end gap-1.5 text-right"
                    : "col-start-1 row-start-1 grid justify-items-start gap-1.5"
                }
              >
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Icon size={15} aria-hidden="true" />
                  {title}
                </dt>
                <dd className="flex h-8 items-center gap-1.5 text-lg leading-tight font-semibold">
                  {index === 1 && canReset && (
                    <button
                      type="button"
                      aria-label={`Reset ${title.toLowerCase()} to ${format(savedAt)}`}
                      title={`Reset to ${format(savedAt)}`}
                      onClick={() => onChangeTime(period, savedAt)}
                      className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <RotateCcw size={12} aria-hidden="true" />
                    </button>
                  )}
                  {settings.timing === "fixed" ? (
                    <TimeField
                      variant="inline"
                      align={index === 1 ? "end" : "start"}
                      ariaLabel={title}
                      minuteStep={1}
                      value={to24hValue(at)}
                      onChange={(value) =>
                        onChangeTime(period, from24hValue(value))
                      }
                    />
                  ) : (
                    format(at)
                  )}
                  {index === 0 && canReset && (
                    <button
                      type="button"
                      aria-label={`Reset ${title.toLowerCase()} to ${format(savedAt)}`}
                      title={`Reset to ${format(savedAt)}`}
                      onClick={() => onChangeTime(period, savedAt)}
                      className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <RotateCcw size={12} aria-hidden="true" />
                    </button>
                  )}
                </dd>
              </dl>
            );
          })}

          <div className="col-start-2 row-start-1 grid justify-items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={busy || dayLength === 0}
              onClick={onPreview}
            >
              {previewing ? <Square /> : <Play />}
              {previewing ? "Stop" : "Preview"}
            </Button>
            {settings.timing === "sun" && !followSun && (
              <p className="text-xs text-muted-foreground">
                Using fallback hours
              </p>
            )}
          </div>
        </div>

        <div
          aria-hidden={!hasSubtext}
          className={`flex h-4 items-center justify-between gap-4 text-xs leading-4 text-muted-foreground transition-opacity duration-150 ${hasSubtext ? "opacity-100" : "pointer-events-none opacity-0 select-none"}`}
        >
          <span>{times[0].subtext ?? "\u00A0"}</span>
          <span>{times[1].subtext ?? "\u00A0"}</span>
        </div>
      </div>
    </section>
  );
}
