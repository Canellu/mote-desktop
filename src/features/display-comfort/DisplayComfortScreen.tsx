import { LocateFixed, Moon, Sun } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { usePageActionsSlot } from "@/stores/PageActionsSlot";
import {
  SettingsReveal,
  SettingsRow,
  SettingsSection,
  SettingsStack,
} from "@/features/settings-screen/components/SettingsList";
import { SegmentedControl } from "@/features/settings-screen/components/SegmentedControl";
import { describeCommandError } from "@/lib/entitlement-errors";
import {
  automationLabels,
  automationSources,
  shortcutModes,
  type DisplaySettings,
  type Profile,
  useDisplayComfort,
} from "./model";
import { CollapsibleSection, CollapsibleSections } from "./CollapsibleSection";
import { DailyCycle } from "./DailyCycle";
import { DisplayByHand } from "./DisplayByHand";
import { DisplayPower, type DisplayViewProps } from "./DisplayPower";
import { DisplayShortcuts } from "./DisplayShortcuts";
import { ProfileFields, ResetSliderButton } from "./ProfileFields";

type Coordinates = { latitude: number; longitude: number };
type SolarTimes = {
  sunrise: number | null;
  sunset: number | null;
  twilightMinutes: number | null;
};

function isCoordinates(value: unknown): value is Coordinates {
  return (
    !!value &&
    typeof value === "object" &&
    "latitude" in value &&
    "longitude" in value &&
    typeof value.latitude === "number" &&
    typeof value.longitude === "number" &&
    Math.abs(value.latitude) <= 90 &&
    Math.abs(value.longitude) <= 180
  );
}

/** "59.94, 10.83" → numbers; anything unreadable fails `isCoordinates`. */
function parseLocation(text: string) {
  if (!text.trim()) return { latitude: null, longitude: null };
  const parts = text.split(",").map((part) => part.trim());
  return parts.length === 2 && parts.every(Boolean)
    ? { latitude: Number(parts[0]), longitude: Number(parts[1]) }
    : { latitude: Number.NaN, longitude: Number.NaN };
}

function formatLocation(latitude: number, longitude: number) {
  return `${latitude.toFixed(2)}, ${longitude.toFixed(2)}`;
}

// Matches PREVIEW_FADE and its smoothstep easing in display_comfort/mod.rs.
const PREVIEW_FADE_MS = 800;

function LabeledSlider({
  label,
  valueText,
  resetLabel,
  onReset,
  ...slider
}: {
  label: string;
  valueText: string;
  resetLabel?: string;
  onReset?: () => void;
} & React.ComponentProps<typeof Slider>) {
  return (
    <div className="grid gap-3">
      <span className="flex min-h-5 items-center justify-between gap-2 text-sm font-medium">
        {label}
        <span className="inline-flex items-center gap-1.5 font-normal text-muted-foreground tabular-nums">
          {onReset && resetLabel && (
            <ResetSliderButton label={resetLabel} onClick={onReset} />
          )}
          <span>{valueText}</span>
        </span>
      </span>
      <Slider aria-label={label} {...slider} />
    </div>
  );
}

function isNullableFinite(value: unknown): value is number | null {
  return (
    value === null || (typeof value === "number" && Number.isFinite(value))
  );
}

function parseSolarTimes(value: unknown): SolarTimes | null {
  if (
    !value ||
    typeof value !== "object" ||
    !("sunrise" in value) ||
    !("sunset" in value)
  )
    return null;
  const twilightMinutes =
    "twilightMinutes" in value ? value.twilightMinutes : null;
  if (
    !isNullableFinite(value.sunrise) ||
    !isNullableFinite(value.sunset) ||
    !isNullableFinite(twilightMinutes)
  )
    return null;
  return {
    sunrise: value.sunrise,
    sunset: value.sunset,
    twilightMinutes,
  };
}

export function DisplayComfortScreen() {
  const display = useDisplayComfort();
  const { settings, status, error, native } = display;

  if (!native)
    return (
      <p className="text-muted-foreground">
        Open Mote Desktop to control your display.
      </p>
    );
  if (!settings || !status)
    return (
      <p role="status" className="text-muted-foreground">
        {error ?? "Loading display controls…"}
      </p>
    );
  const View = status.scheduled ? DisplaySchedule : DisplayByHand;
  return (
    <div className="@container mx-auto w-full max-w-3xl pb-6 dark:[--settings-surface:var(--card)]">
      <View display={display} settings={settings} status={status} />
    </div>
  );
}

/** Display comfort on Pro: a day and night level that change by themselves. */
function DisplaySchedule({ display, settings, status }: DisplayViewProps) {
  const actionsSlot = usePageActionsSlot((state) => state.slot);
  const [draft, setDraft] = useState<Partial<DisplaySettings>>({});
  const [locationText, setLocationText] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [forecast, setForecast] = useState<{
    position: Coordinates;
    times: SolarTimes;
  } | null>(null);
  const [manual, setManual] = useState<Profile | null>(null);
  // After Cancel the sliders follow the display back to where it was.
  const [settling, setSettling] = useState<{
    from: Profile;
    started: number;
  } | null>(null);
  const [settleProgress, setSettleProgress] = useState(1);
  useEffect(() => {
    if (!settling) return;
    const tick = () => {
      const t = Math.min(
        1,
        (performance.now() - settling.started) / PREVIEW_FADE_MS,
      );
      setSettleProgress(t * t * (3 - 2 * t));
      if (t >= 1) setSettling(null);
    };
    const timer = window.setInterval(tick, 16);
    return () => window.clearInterval(timer);
  }, [settling]);
  const livePreview = useRef<{
    profile: Profile | null;
    timer: number | null;
    inFlight: boolean;
  }>({ profile: null, timer: null, inFlight: false });
  const { busy } = display;
  const cancelLivePreview = () => {
    const queue = livePreview.current;
    if (queue.timer !== null) window.clearTimeout(queue.timer);
    queue.timer = null;
    queue.profile = null;
    setManual(null);
  };
  // The backend drops an unconfirmed preview after ten seconds, so keep an
  // unapplied adjustment on screen while it is still being considered, and
  // fade back when the page closes without applying it.
  useEffect(() => {
    if (!manual) return;
    const action = { kind: "preview", profile: manual };
    const timer = window.setInterval(
      () => void invoke("control-display-comfort", { action }).catch(() => {}),
      5_000,
    );
    return () => window.clearInterval(timer);
  }, [manual]);
  const pendingManual = useRef(manual);
  useEffect(() => {
    pendingManual.current = manual;
  }, [manual]);
  useEffect(
    () => () => {
      if (pendingManual.current)
        void invoke("control-display-comfort", {
          action: { kind: "endPreview" },
        }).catch(() => {});
    },
    [],
  );
  useEffect(() => {
    const queue = livePreview.current;
    return () => {
      if (queue.timer !== null) window.clearTimeout(queue.timer);
      queue.timer = null;
      queue.profile = null;
    };
  }, []);
  const typed = locationText === null ? null : parseLocation(locationText);
  const draftLatitude = typed ? typed.latitude : settings.latitude;
  const draftLongitude = typed ? typed.longitude : settings.longitude;
  const savedLatitude = settings.latitude;
  const savedLongitude = settings.longitude;

  useEffect(() => {
    const position = { latitude: draftLatitude, longitude: draftLongitude };
    if (
      !isCoordinates(position) ||
      (draftLatitude === savedLatitude && draftLongitude === savedLongitude)
    )
      return;
    let active = true;
    void invoke<unknown>("get-display-solar-times", position)
      .then((value) => {
        const parsed = parseSolarTimes(value);
        if (active && parsed) setForecast({ position, times: parsed });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [draftLatitude, draftLongitude, savedLatitude, savedLongitude]);

  const timing = draft.timing ?? settings.timing;
  const config = {
    ...settings,
    ...draft,
    latitude: timing === "sun" ? (draftLatitude ?? null) : settings.latitude,
    longitude: timing === "sun" ? (draftLongitude ?? null) : settings.longitude,
  };
  const invalidLocation =
    (config.latitude !== null || config.longitude !== null) &&
    !isCoordinates(config);
  const changedLocation =
    config.latitude !== settings.latitude ||
    config.longitude !== settings.longitude;
  const matchingForecast =
    forecast?.position.latitude === config.latitude &&
    forecast?.position.longitude === config.longitude
      ? forecast.times
      : null;
  const times = changedLocation ? matchingForecast : status;
  const twilightMinutes = times?.twilightMinutes ?? null;
  const transitionDescription = (() => {
    switch (config.transitionMode) {
      case "custom":
        return config.transitionMinutes === 0
          ? "Switches immediately at day and night."
          : `Fades over ${config.transitionMinutes} min at day and night.`;
      case "twilight":
        return twilightMinutes !== null
          ? `Matches civil twilight (${twilightMinutes} min today).`
          : `Matches civil twilight (using ${config.transitionMinutes} min until a location is set).`;
      case "curve":
        return config.timing === "sun" && times?.sunrise !== null
          ? "Follows the daylight arch from sunrise to sunset."
          : "Follows a smooth arch peaking at midday.";
      default: {
        const exhaustive: never = config.transitionMode;
        return exhaustive;
      }
    }
  })();
  const update = (patch: Partial<DisplaySettings>) =>
    setDraft((previous) => ({ ...previous, ...patch }));
  const changeProfile = (period: "day" | "night", profile: Profile) => {
    update({ [period]: profile });
    showLive(profile);
  };
  const showLive = (profile: Profile) => {
    const queue = livePreview.current;
    queue.profile = profile;
    const send = () => {
      if (queue.timer !== null || queue.inFlight || !queue.profile) return;
      queue.timer = window.setTimeout(() => {
        queue.timer = null;
        const next = queue.profile;
        if (!next) return;
        queue.profile = null;
        queue.inFlight = true;
        void display.control({ kind: "preview", profile: next }).finally(() => {
          queue.inFlight = false;
          send();
        });
      }, 80);
    };
    send();
  };
  const changeTime = (period: "day" | "night", minute: number) => {
    if (period === "day" && minute !== config.nightMinute)
      update({ dayMinute: minute });
    if (period === "night" && minute !== config.dayMinute)
      update({ nightMinute: minute });
  };
  const reset = () => {
    setDraft({});
    setLocationText(null);
    setLocationError(null);
  };
  const save = async () => {
    cancelLivePreview();
    if (await display.save(config)) reset();
  };
  const locate = async () => {
    setLocating(true);
    setLocationError(null);
    try {
      const position = await invoke<unknown>("get-precise-display-location");
      if (!isCoordinates(position))
        throw new Error("Windows returned an invalid location.");
      setLocationText(formatLocation(position.latitude, position.longitude));
    } catch (cause) {
      setLocationError(describeCommandError(cause));
    } finally {
      setLocating(false);
    }
  };
  const previewing = status.control === "preview";
  const changed = JSON.stringify(config) !== JSON.stringify(settings);
  const canAdjust =
    settings.enabled && !status.paused && status.profile !== null;
  const target = status.profile ?? settings.day;
  const eased = (start: number, end: number) =>
    Math.round(start + (end - start) * settleProgress);
  const current =
    manual ??
    (settling
      ? {
          kelvin: eased(settling.from.kelvin, target.kelvin),
          brightness: eased(settling.from.brightness, target.brightness),
        }
      : target);
  const savedLocation =
    settings.latitude !== null && settings.longitude !== null
      ? formatLocation(settings.latitude, settings.longitude)
      : "";
  return (
    <>
      <SettingsStack>
        <SettingsSection title="Display">
          <DisplayPower
            display={display}
            settings={settings}
            status={status}
            offDescription="Warms and dims your screen in the evening."
            onBeforeChange={cancelLivePreview}
          />
          <DailyCycle
            settings={config}
            savedDayMinute={settings.dayMinute}
            savedNightMinute={settings.nightMinute}
            sunrise={times?.sunrise ?? null}
            sunset={times?.sunset ?? null}
            twilightMinutes={twilightMinutes}
            current={status.profile}
            paused={status.control === "paused"}
            previewMinute={status.previewMinute}
            previewing={previewing}
            busy={busy || (!previewing && invalidLocation)}
            onChangeTime={changeTime}
            onChangeOffset={(offsetMinutes) => update({ offsetMinutes })}
            onChangeProfile={changeProfile}
            onPreview={() => {
              cancelLivePreview();
              void display.control(
                previewing
                  ? { kind: "endPreview" }
                  : { kind: "previewCycle", settings: config },
              );
            }}
          />
          <div className="grid">
            <SettingsRow keepControlInline title="Switch at">
              <SegmentedControl
                value={config.timing}
                options={[
                  { value: "sun", label: "Sunrise and sunset" },
                  { value: "fixed", label: "Fixed times" },
                ]}
                ariaLabel="Display schedule"
                layoutId="display-schedule-mode"
                onValueChange={(timing) => update({ timing })}
              />
            </SettingsRow>
            <SettingsReveal
              open={config.timing === "sun"}
              className="-mx-2"
              spacingClassName="px-2 pt-3 pb-2"
            >
              <div className="grid gap-4">
                <SettingsRow
                  title="Your location"
                  description={
                    locationError || invalidLocation ? (
                      <span role="alert" className="text-(--destructive-text)">
                        {locationError ??
                          "Enter latitude and longitude, like 59.94, 10.83."}
                      </span>
                    ) : (
                      "Latitude, longitude. Mote keeps it on this PC."
                    )
                  }
                >
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label="Your location"
                      inputMode="decimal"
                      className="w-44"
                      placeholder="59.94, 10.83"
                      value={locationText ?? savedLocation}
                      onChange={(event) =>
                        setLocationText(event.currentTarget.value)
                      }
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      aria-label="Use my location"
                      title="Use my location"
                      disabled={locating}
                      onClick={() => void locate()}
                    >
                      <LocateFixed />
                    </Button>
                  </div>
                </SettingsRow>
                <LabeledSlider
                  label="Solar offset"
                  valueText={offsetLabel(config.offsetMinutes)}
                  resetLabel={
                    config.offsetMinutes !== settings.offsetMinutes
                      ? `Reset solar offset to ${offsetLabel(settings.offsetMinutes)}`
                      : config.offsetMinutes !== 0
                        ? "Reset solar offset to On time"
                        : undefined
                  }
                  onReset={
                    config.offsetMinutes !== settings.offsetMinutes
                      ? () => update({ offsetMinutes: settings.offsetMinutes })
                      : config.offsetMinutes !== 0
                        ? () => update({ offsetMinutes: 0 })
                        : undefined
                  }
                  value={[config.offsetMinutes]}
                  min={-180}
                  max={180}
                  getAriaValueText={(_, value) => offsetLabel(value)}
                  onValueChange={(value) =>
                    update({
                      offsetMinutes:
                        typeof value === "number" ? value : value[0],
                    })
                  }
                />
              </div>
            </SettingsReveal>
          </div>
          {(
            [
              ["day", "Day", Sun],
              ["night", "Night", Moon],
            ] as const
          ).map(([period, title, Icon]) => (
            <div key={period} className="grid gap-3">
              <p className="flex items-center gap-2 text-sm font-medium">
                <Icon size={16} aria-hidden="true" /> {title}
              </p>
              <ProfileFields
                title={title}
                profile={config[period]}
                saved={settings[period]}
                onChange={(profile) => changeProfile(period, profile)}
              />
            </div>
          ))}
          <div className="grid">
            <SettingsRow
              keepControlInline
              title="Transition"
              description={transitionDescription}
            >
              <SegmentedControl
                value={config.transitionMode}
                options={[
                  { value: "custom", label: "Custom" },
                  { value: "twilight", label: "Twilight" },
                  { value: "curve", label: "Sun curve" },
                ]}
                ariaLabel="Transition style"
                layoutId="display-transition-mode"
                onValueChange={(transitionMode) => update({ transitionMode })}
              />
            </SettingsRow>
            <SettingsReveal
              open={config.transitionMode === "custom"}
              className="-mx-2"
              spacingClassName="px-2 pt-4 pb-2"
            >
              <LabeledSlider
                label="Transition length"
                valueText={`${config.transitionMinutes} min`}
                resetLabel={
                  config.transitionMinutes !== settings.transitionMinutes
                    ? `Reset transition length to ${settings.transitionMinutes} min`
                    : undefined
                }
                onReset={
                  config.transitionMinutes !== settings.transitionMinutes
                    ? () =>
                        update({
                          transitionMinutes: settings.transitionMinutes,
                        })
                    : undefined
                }
                value={[config.transitionMinutes]}
                min={0}
                max={120}
                onValueChange={(value) =>
                  update({
                    transitionMinutes:
                      typeof value === "number" ? value : value[0],
                  })
                }
              />
            </SettingsReveal>
          </div>
        </SettingsSection>

        <SettingsSection title="Adjust now">
          {canAdjust ? (
            <div className="grid gap-4">
              <ProfileFields
                title="Temporary"
                profile={current}
                onChange={(profile) => {
                  setManual(profile);
                  showLive(profile);
                }}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={!manual || busy}
                  onClick={() => {
                    cancelLivePreview();
                    if (manual)
                      void display
                        .control({ kind: "manual", profile: manual })
                        .then((applied) => {
                          if (applied) setManual(null);
                        });
                  }}
                >
                  Apply until next transition
                </Button>
                {manual && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setSettling({ from: manual, started: performance.now() });
                      setSettleProgress(0);
                      cancelLivePreview();
                      void display.control({ kind: "endPreview" });
                    }}
                  >
                    Cancel
                  </Button>
                )}
                {!manual &&
                  (status.control === "manual" ||
                    status.control === "offset") && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void display.control({ kind: "resume" })}
                    >
                      Back to schedule
                    </Button>
                  )}
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {!settings.enabled
                ? "Turn on Display comfort to adjust the display."
                : status.paused
                  ? "Resume Display comfort to adjust the display."
                  : "Adjustments are unavailable right now."}
            </p>
          )}
        </SettingsSection>

        <CollapsibleSections>
          <DisplayShortcuts>
            <div className="grid gap-4 @lg:grid-cols-2">
              <LabeledSlider
                label="Warmth per press"
                valueText={`${config.warmthStep} K`}
                min={50}
                max={1000}
                step={50}
                value={[config.warmthStep]}
                onValueChange={(value) =>
                  update({
                    warmthStep: typeof value === "number" ? value : value[0],
                  })
                }
              />
              <LabeledSlider
                label="Brightness per press"
                valueText={`${config.brightnessStep}%`}
                min={1}
                max={25}
                value={[config.brightnessStep]}
                onValueChange={(value) =>
                  update({
                    brightnessStep:
                      typeof value === "number" ? value : value[0],
                  })
                }
              />
            </div>
          </DisplayShortcuts>

          <CollapsibleSection title="Advanced">
            <SettingsRow
              keepControlInline
              title="Shortcut changes"
              description={
                {
                  offset:
                    "Shortcuts shift the schedule, which keeps changing underneath, until Back to schedule.",
                  transition:
                    "Shortcut changes last until the next scheduled transition.",
                  hold: "Shortcuts set an exact warmth and brightness that stays until Back to schedule.",
                }[config.shortcutMode]
              }
            >
              <Select
                items={shortcutModes}
                value={config.shortcutMode}
                onValueChange={(value) => {
                  if (value) update({ shortcutMode: value });
                }}
              >
                <SelectTrigger className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(shortcutModes).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingsRow>
            <LabeledSlider
              label="On/off fade"
              valueText={
                config.fadeMillis === 0
                  ? "Instant"
                  : `${config.fadeMillis / 1000} s`
              }
              min={0}
              max={10_000}
              step={500}
              value={[config.fadeMillis]}
              getAriaValueText={(_, value) =>
                value === 0 ? "Instant" : `${value / 1000} seconds`
              }
              onValueChange={(value) =>
                update({
                  fadeMillis: typeof value === "number" ? value : value[0],
                })
              }
            />
          </CollapsibleSection>

          <CollapsibleSection title="Automation links">
            {automationSources.map((source) => {
              const link = config.links.find(
                (entry) => entry.source === source,
              );
              const others = config.links.filter(
                (entry) => entry.source !== source,
              );
              const label = automationLabels[source];
              return (
                <div key={source} className="grid gap-3">
                  <SettingsRow keepControlInline title={label}>
                    <Switch
                      aria-label={"Link " + label}
                      checked={Boolean(link)}
                      onCheckedChange={(linked) =>
                        update({
                          links: linked
                            ? [...others, { source, profile: config.night }]
                            : others,
                        })
                      }
                    />
                  </SettingsRow>
                  {link && (
                    <ProfileFields
                      title={label}
                      profile={link.profile}
                      onChange={(profile) =>
                        update({ links: [...others, { source, profile }] })
                      }
                    />
                  )}
                </div>
              );
            })}
          </CollapsibleSection>
        </CollapsibleSections>
      </SettingsStack>
      {changed &&
        actionsSlot &&
        createPortal(
          <>
            <Button
              type="button"
              variant="secondary"
              size="xl"
              disabled={busy}
              onClick={() => {
                cancelLivePreview();
                reset();
                if (previewing) void display.control({ kind: "endPreview" });
              }}
            >
              Discard
            </Button>
            <Button
              type="button"
              size="xl"
              disabled={busy || invalidLocation}
              onClick={() => void save()}
            >
              Save changes
            </Button>
          </>,
          actionsSlot,
        )}
    </>
  );
}

function offsetLabel(minutes: number) {
  return minutes === 0
    ? "On time"
    : [Math.abs(minutes), "min", minutes < 0 ? "earlier" : "later"].join(" ");
}
