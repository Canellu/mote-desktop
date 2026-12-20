import { Moon, Pause, Play, Square, Sun, Sunrise, Sunset } from "lucide-react";
import { useEffect, useId, useState } from "react";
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
  MINUTES_PER_DAY,
  onClock,
  VIEW_HEIGHT,
  VIEW_WIDTH,
} from "./cycleGeometry";
import type { DisplaySettings, Profile } from "./model";

function localMinute(at: number) {
  const time = new Date(at);
  return time.getHours() * 60 + time.getMinutes();
}

function axisTicks(format: TimeFormat): readonly string[] {
  if (format === "12h") return ["12 AM", "6 AM", "12 PM", "6 PM", "12 AM"];
  return ["00:00", "06:00", "12:00", "18:00", "24:00"];
}

export function TrayDailyCycle({
  settings,
  sunrise,
  sunset,
  twilightMinutes,
  current,
  paused,
  previewMinute,
  previewing,
  busy,
  onPreview,
}: {
  settings: DisplaySettings;
  sunrise: number | null;
  sunset: number | null;
  twilightMinutes: number | null;
  current: Profile | null;
  paused: boolean;
  previewMinute: number | null;
  previewing: boolean;
  busy: boolean;
  onPreview: () => void;
}) {
  const clockFormat = useFormatPreferences((state) => state.timeFormat);
  const [now, setNow] = useState(() => localMinute(Date.now()));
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
    preferDayAbove: settings.day.kelvin >= settings.night.kelvin,
  });
  const brightnessCurve = buildBrightnessPath({
    dayStart,
    nightStart,
    transition,
    curve: isCurve,
    dayBrightness: settings.day.brightness,
    nightBrightness: settings.night.brightness,
    preferDayAbove: settings.day.brightness >= settings.night.brightness,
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

  const ticks = axisTicks(clockFormat);
  const fadeSummary = isCurve
    ? "sun curve"
    : transition === 0
      ? "instant"
      : usingTwilight
        ? `${transition} min twilight`
        : `${transition} min fade`;
  const chartDescription = `${hasSolar ? `Daylight runs from ${format(sunRiseMinute!)} to ${format(sunSetMinute!)}. ` : ""}Scheduled screen warmth shifts between ${settings.day.kelvin} K in the day and ${settings.night.kelvin} K at night, and brightness shifts between ${settings.day.brightness}% and ${settings.night.brightness}% with a ${fadeSummary}.`;

  const startLabel = followSun ? "Sunrise" : "Day";
  const endLabel = followSun ? "Sunset" : "Night";
  const StartIcon = followSun ? Sunrise : Sun;
  const EndIcon = followSun ? Sunset : Moon;

  return (
    <div
      aria-label="Daylight and screen schedule"
      className="flex flex-col gap-2.5 border-t border-border/50 pt-2.5 tabular-nums [--cycle-brightness:oklch(0.36_0_0)] [--cycle-day-text:oklch(0.48_0.12_72)] [--cycle-day:oklch(0.66_0.15_74)] [--cycle-night:oklch(0.52_0.13_258)] [--cycle-temp:oklch(0.46_0.13_250)] dark:[--cycle-brightness:oklch(0.88_0_0)] dark:[--cycle-day-text:oklch(0.83_0.1_77)] dark:[--cycle-day:oklch(0.76_0.13_77)] dark:[--cycle-night:oklch(0.54_0.12_260)] dark:[--cycle-temp:oklch(0.82_0.09_248)]"
    >
      <div className="flex items-baseline justify-between gap-2 text-muted-foreground">
        <div className="flex items-baseline gap-1.5" aria-live="polite">
          {current ? (
            <>
              <span className="text-xl leading-none font-semibold text-foreground">
                {current.kelvin} K
              </span>
              <span className="text-xs">{current.brightness}% brightness</span>
            </>
          ) : (
            <span className="text-xs font-medium text-foreground">
              {paused
                ? "Original display settings"
                : "Display outside Mote control"}
            </span>
          )}
        </div>
        <span className="text-[11px]">
          {previewing ? "Preview" : "Now"} · {format(Math.floor(minute))}
        </span>
      </div>

      <figure className="flex flex-col gap-1.5" aria-label={chartDescription}>
        <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 text-[10px]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {hasSolar && (
              <span className="inline-flex items-center gap-1 text-(--cycle-day-text)">
                <span
                  aria-hidden="true"
                  className="h-0.5 w-3 rounded-full bg-current"
                />
                Daylight
              </span>
            )}
            <span className="inline-flex items-center gap-1 text-(--cycle-temp)">
              <span
                aria-hidden="true"
                className="h-0.5 w-3.5"
                style={{
                  background:
                    "repeating-linear-gradient(to right, currentColor 0 4px, transparent 4px 6px)",
                }}
              />
              Warmth · {fadeSummary}
            </span>
            <span className="inline-flex items-center gap-1 text-(--cycle-brightness)">
              <span
                aria-hidden="true"
                className="h-0.5 w-3"
                style={{
                  background:
                    "repeating-linear-gradient(to right, currentColor 0 2px, transparent 2px 4px)",
                }}
              />
              Brightness
            </span>
          </div>
        </div>

        <div className="relative h-28 w-full">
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
          </svg>

          {sunRisePercent !== null && sunSetPercent !== null && (
            <>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-(--cycle-day) bg-card"
                style={{
                  left: `${sunRisePercent}%`,
                  top: `${horizonPercent}%`,
                }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[1.5px] border-(--cycle-night) bg-card"
                style={{
                  left: `${sunSetPercent}%`,
                  top: `${horizonPercent}%`,
                }}
              />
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
                className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-sm border-2 border-card bg-(--cycle-brightness)"
                style={{
                  left: `${nowXPercent}%`,
                  top: `${(brightnessToY(current.brightness) / VIEW_HEIGHT) * 100}%`,
                }}
              />
              <span
                aria-hidden="true"
                data-current-profile="warmth"
                className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-(--cycle-temp)"
                style={{
                  left: `${nowXPercent}%`,
                  top: `${(kelvinToY(current.kelvin) / VIEW_HEIGHT) * 100}%`,
                }}
              />
            </>
          ) : paused ? (
            <span
              className="pointer-events-none absolute bottom-1 inline-flex -translate-x-1/2 items-center gap-1 rounded-md border border-border bg-card px-1.5 py-0.5 text-[10px] leading-none text-muted-foreground"
              style={{
                left: `clamp(2rem, ${nowXPercent}%, calc(100% - 2rem))`,
              }}
            >
              <Pause size={9} aria-hidden="true" />
              Paused
            </span>
          ) : null}
        </div>

        <div
          aria-hidden="true"
          className="relative h-3.5 text-[10px] leading-3.5 text-muted-foreground/80"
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

        <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Sun size={11} aria-hidden="true" className="text-(--cycle-day)" />
            Day {settings.day.kelvin} K · {settings.day.brightness}%
          </span>
          <span className="inline-flex items-center gap-1">
            <Moon
              size={11}
              aria-hidden="true"
              className="text-(--cycle-temp)"
            />
            Night {settings.night.kelvin} K · {settings.night.brightness}%
          </span>
        </div>
      </figure>

      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-t border-border/50 pt-2.5">
        <dl className="grid justify-items-start gap-0.5">
          <dt className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <StartIcon size={13} aria-hidden="true" />
            {startLabel}
          </dt>
          <dd className="text-sm leading-tight font-semibold">
            {format(followSun ? sunRiseMinute! : dayStart)}
          </dd>
        </dl>

        <Button
          variant="outline"
          size="sm"
          type="button"
          disabled={busy || dayLength === 0}
          onClick={onPreview}
        >
          {previewing ? (
            <Square className="size-3" />
          ) : (
            <Play className="size-3" />
          )}
          {previewing ? "Stop" : "Preview"}
        </Button>

        <dl className="grid justify-items-end gap-0.5 text-right">
          <dt className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <EndIcon size={13} aria-hidden="true" />
            {endLabel}
          </dt>
          <dd className="text-sm leading-tight font-semibold">
            {format(followSun ? sunSetMinute! : nightStart)}
          </dd>
        </dl>
      </div>
    </div>
  );
}
