import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState, type CSSProperties } from "react";
import {
  Flame,
  Keyboard,
  type LucideIcon,
  Monitor,
  RotateCcw,
  Snowflake,
  Sparkles,
  Sun,
  SunDim,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { displayAdjustments, shortcutLabel } from "@/features/shortcuts/model";
import {
  readSavedShortcuts,
  SHORTCUTS_STORAGE_KEY,
} from "@/features/shortcuts/store";
import { TRAY_CARD_CLASS } from "@/features/tray-panel/trayStyles";
import { useOpenOnDoubleClick } from "@/features/tray-panel/useOpenOnDoubleClick";
import { cn } from "@/lib/utils";
import { temperatureWheelColor } from "@/features/space-screen/utils/wheel-color";
import { MAX_KELVIN, MIN_KELVIN } from "./cycleGeometry";
import {
  controlLabel,
  isBlockingDisplayControl,
  type DisplayAdjustment,
  type DisplayComfortState,
  type Profile,
  useLiveProfile,
} from "./model";
import { TrayDailyCycle } from "./TrayDailyCycle";

const NEUTRAL_PROFILE: Profile = { kelvin: MAX_KELVIN, brightness: 100 };

const WARMTH_GRADIENT_STOPS = [0, 0.12, 0.26, 0.44, 0.62, 0.82, 0.92, 0.97, 1];

const WARMTH_ON_DARK = WARMTH_GRADIENT_STOPS.map((stop) => {
  const { r, g, b } = temperatureWheelColor(stop);
  return `rgb(${r} ${g} ${b}) ${Math.round(stop * 100)}%`;
}).join(", ");

// The wheel's near-white upper half vanishes on a light card, so light mode
// uses deeper versions of the same hues.
const WARMTH_ON_LIGHT =
  "rgb(232 140 40), rgb(240 168 48) 12%, rgb(246 196 92) 26%, rgb(250 218 140) 44%, rgb(252 232 180) 62%, rgb(240 240 232) 82%, rgb(206 232 244) 92%, rgb(176 220 244)";

const WARMTH_SLIDER_STYLE: CSSProperties & Record<`--${string}`, string> = {
  "--warmth-on-light": `linear-gradient(to right, ${WARMTH_ON_LIGHT})`,
  "--warmth-on-dark": `linear-gradient(to right, ${WARMTH_ON_DARK})`,
  "--slider-range-background": "transparent",
};

const WARMTH_SLIDER_CLASS =
  "[--slider-track-background:var(--warmth-on-light)] dark:[--slider-track-background:var(--warmth-on-dark)] [&_[data-slot=slider-track]]:inset-ring [&_[data-slot=slider-track]]:inset-ring-foreground/18 dark:[&_[data-slot=slider-track]]:inset-ring-0";

type ShortcutId = keyof typeof displayAdjustments;

const SHORTCUT_BUTTONS: ReadonlyArray<{
  id: ShortcutId;
  label: string;
  adjustment: DisplayAdjustment;
  Icon: LucideIcon;
  iconClass: string;
}> = [
  {
    id: "warmer",
    label: "Warmer",
    adjustment: "warmer",
    Icon: Flame,
    iconClass: "text-orange-600 dark:text-orange-400",
  },
  {
    id: "cooler",
    label: "Cooler",
    adjustment: "cooler",
    Icon: Snowflake,
    iconClass: "text-sky-600 dark:text-sky-400",
  },
  {
    id: "brighter",
    label: "Brighter",
    adjustment: "brighter",
    Icon: Sun,
    iconClass: "text-foreground",
  },
  {
    id: "dimmer",
    label: "Dimmer",
    adjustment: "dimmer",
    Icon: SunDim,
    iconClass: "text-muted-foreground",
  },
];

const SHORT_KEY_NAMES: Readonly<Record<string, string>> = {
  PAGEDOWN: "PgDn",
  PAGEUP: "PgUp",
  HOME: "Home",
  END: "End",
  INSERT: "Ins",
  DELETE: "Del",
};

function compactShortcutLabel(accelerator: string) {
  return shortcutLabel(accelerator)
    .split(" + ")
    .map((key) => SHORT_KEY_NAMES[key] ?? key)
    .join(" + ");
}

function singleValue(value: number | readonly number[]) {
  return typeof value === "number" ? value : value[0];
}

function openDisplaySettings() {
  void invoke("open-tray-panel-target", {
    kind: "display",
    id: "display-comfort",
  }).catch(() => undefined);
}

function useDisplayShortcutBindings(refreshKey: boolean) {
  const [bindings, setBindings] = useState<Partial<Record<ShortcutId, string>>>(
    () => readBindings(),
  );

  useEffect(() => {
    setBindings(readBindings());
  }, [refreshKey]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === SHORTCUTS_STORAGE_KEY) {
        setBindings(readBindings());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return bindings;
}

function isShortcutId(value: string): value is ShortcutId {
  return Object.prototype.hasOwnProperty.call(displayAdjustments, value);
}

function readBindings(): Partial<Record<ShortcutId, string>> {
  const map: Partial<Record<ShortcutId, string>> = {};
  for (const shortcut of readSavedShortcuts()) {
    if (shortcut.targetKind !== "display" || !shortcut.enabled) continue;
    if (isShortcutId(shortcut.targetId)) {
      map[shortcut.targetId] = compactShortcutLabel(shortcut.accelerator);
    }
  }
  return map;
}

export function TrayDisplayComfort({
  display,
  active = true,
}: {
  display: DisplayComfortState;
  active?: boolean;
}) {
  const { settings, status, busy, error, control, openNightLight } = display;
  const { draft, change, clear: clearPending } = useLiveProfile(control);
  const shortcutBindings = useDisplayShortcutBindings(active);
  const openOnDoubleClick = useOpenOnDoubleClick(openDisplaySettings);

  if (!status?.enabled) return null;

  const blocking = isBlockingDisplayControl(status.control);
  const previewing = status.control === "preview";
  const lit = !status.paused && !blocking;
  const profile =
    draft ??
    status.profile ??
    (status.scheduled ? null : settings?.byHand) ??
    NEUTRAL_PROFILE;
  const chartCurrent = blocking
    ? null
    : status.paused && draft === null
      ? null
      : (draft ?? status.profile);
  const isOverridden =
    status.scheduled &&
    !status.paused &&
    (status.control === "manual" || status.control === "offset");

  return (
    <div className="flex flex-col gap-2.5">
      <section
        aria-label="Screen comfort"
        {...openOnDoubleClick}
        className={cn(
          "flex select-none flex-col gap-3 px-3 py-3",
          TRAY_CARD_CLASS,
        )}
      >
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-lg",
              lit
                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                : "bg-muted text-muted-foreground",
            )}
          >
            <Monitor className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-medium leading-tight">
              Screen comfort
            </h2>
            <p className="truncate text-[11px] leading-tight text-muted-foreground">
              {controlLabel(status)}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            aria-label={
              status.paused ? "Resume screen comfort" : "Pause screen comfort"
            }
            disabled={busy}
            onClick={() => {
              clearPending();
              void control({ kind: status.paused ? "resume" : "pause" });
            }}
          >
            {status.paused ? "Resume" : "Pause"}
          </Button>
        </div>

        {settings && status.scheduled && (
          <TrayDailyCycle
            settings={settings}
            sunrise={status.sunrise}
            sunset={status.sunset}
            twilightMinutes={status.twilightMinutes}
            current={chartCurrent}
            paused={status.paused && draft === null}
            previewMinute={status.previewMinute}
            previewing={previewing}
            busy={busy || blocking}
            onPreview={() => {
              clearPending();
              void control(
                previewing
                  ? { kind: "endPreview" }
                  : { kind: "previewCycle", settings },
              );
            }}
          />
        )}

        {blocking ? (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-xs"
          >
            <p className="leading-snug text-foreground">
              {status.message ?? controlLabel(status)}
            </p>
            {(status.control === "windows" || status.control === "unknown") && (
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void openNightLight()}
                >
                  Open Windows settings
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3 border-t border-border/50 pt-3">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">Warmth</span>
                <span className="font-medium text-muted-foreground tabular-nums">
                  {profile.kelvin} K
                </span>
              </div>
              <Slider
                aria-label="Screen warmth"
                getAriaValueText={(value) => `${value} kelvin`}
                value={[profile.kelvin]}
                min={MIN_KELVIN}
                max={MAX_KELVIN}
                step={50}
                className={WARMTH_SLIDER_CLASS}
                style={WARMTH_SLIDER_STYLE}
                onValueChange={(value) =>
                  void change({ ...profile, kelvin: singleValue(value) })
                }
              />
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">Brightness</span>
                <span className="font-medium text-muted-foreground tabular-nums">
                  {profile.brightness}%
                </span>
              </div>
              <Slider
                aria-label="Screen brightness"
                getAriaValueText={(value) => `${value} percent`}
                value={[profile.brightness]}
                min={0}
                max={100}
                step={1}
                onValueChange={(value) =>
                  void change({ ...profile, brightness: singleValue(value) })
                }
              />
            </div>

            {isOverridden && (
              <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-2.5">
                <span className="text-[11px] text-muted-foreground">
                  {status.control === "manual"
                    ? "Your schedule is on hold"
                    : "Day and night are both changed"}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    clearPending();
                    void control({ kind: "resume" });
                  }}
                >
                  <RotateCcw className="size-3" />
                  Back to schedule
                </Button>
              </div>
            )}

            {status.message && (
              <p className="text-[11px] leading-snug text-muted-foreground">
                {status.message}
              </p>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="text-[11px] text-(--destructive-text)">
            {error}
          </p>
        )}
      </section>

      {!status.scheduled && (
        <div
          className={cn(
            "flex items-center justify-between gap-2 px-3 py-2",
            TRAY_CARD_CLASS,
          )}
        >
          <span className="text-[11px] text-muted-foreground">
            Mote Pro changes it by time of day
          </span>
          <button
            type="button"
            onClick={() =>
              void invoke("open-main-from-tray-panel", {
                proFeature: "display_comfort",
              }).catch(() => undefined)
            }
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-foreground/10"
          >
            <Sparkles className="size-3" />
            <span>Upgrade</span>
          </button>
        </div>
      )}

      {status.scheduled && (
        <section
          aria-label="Screen shortcuts"
          {...openOnDoubleClick}
          className={cn(
            "flex select-none flex-col gap-1.5 px-3 py-2.5",
            TRAY_CARD_CLASS,
          )}
        >
          <div className="flex items-center justify-between gap-2 pb-0.5">
            <div className="flex items-center gap-1.5">
              <Keyboard
                className="size-3.5 text-muted-foreground"
                aria-hidden="true"
              />
              <h3 className="text-xs font-medium text-foreground">Shortcuts</h3>
              {settings && (
                <span className="text-[10px] text-muted-foreground tabular-nums">
                  ±{settings.warmthStep} K · ±{settings.brightnessStep}%
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={openDisplaySettings}
              className="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
            >
              Edit
            </button>
          </div>

          <div className="grid auto-cols-fr grid-flow-col gap-1.5">
            {SHORTCUT_BUTTONS.map(
              ({ id, label, adjustment, Icon, iconClass }) => (
                <button
                  key={id}
                  type="button"
                  disabled={busy || blocking}
                  onClick={() => {
                    clearPending();
                    void control({ kind: "adjust", adjustment });
                  }}
                  className="flex min-h-14 min-w-0 flex-col items-center justify-center gap-1.5 rounded-lg bg-foreground/5 px-1 py-2 text-xs transition-colors hover:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45"
                >
                  <Icon
                    className={cn("size-4.5", iconClass)}
                    aria-hidden="true"
                  />
                  <span className="font-medium leading-none text-foreground">
                    {label}
                  </span>
                  <kbd className="text-center font-mono text-[10px] leading-tight text-muted-foreground">
                    {shortcutBindings[id] ?? "Not set"}
                  </kbd>
                </button>
              ),
            )}
          </div>
        </section>
      )}
    </div>
  );
}
