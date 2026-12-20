import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { describeCommandError } from "@/lib/entitlement-errors";

export const automationLabels = {
  onAir: "On-air light",
  away: "PC lock",
  focus: "Focus",
  calendar: "Calendar rules",
  presence: "Household away",
};

type Automation = keyof typeof automationLabels;

export const shortcutModes = {
  offset: {
    title: "Shift the schedule",
    description:
      "Day and night still change on time, but both stay warmer or dimmer by what you pressed.",
  },
  transition: {
    title: "Until the next change",
    description:
      "The screen stays at your level until day or night starts. Then the schedule takes over.",
  },
  hold: {
    title: "Until I reset it",
    description:
      "The screen stays at your level, day and night, until you use Back to schedule.",
  },
};

export interface Profile {
  kelvin: number;
  brightness: number;
}

export type TransitionMode = "custom" | "twilight" | "curve";

export interface DisplaySettings {
  enabled: boolean;
  /** The level held while there is no schedule, which is all Free has. */
  byHand: Profile;
  timing: "sun" | "fixed";
  day: Profile;
  night: Profile;
  dayMinute: number;
  nightMinute: number;
  latitude: number | null;
  longitude: number | null;
  offsetMinutes: number;
  transitionMode: TransitionMode;
  transitionMinutes: number;
  fadeMillis: number;
  warmthStep: number;
  brightnessStep: number;
  shortcutMode: keyof typeof shortcutModes;
  confirmNightLightOff: boolean;
  links: { source: Automation; profile: Profile }[];
}

const controlLabels = {
  off: "Off",
  paused: "Paused",
  windows: "Windows Night light is on",
  unknown: "Windows Night light status is unavailable",
  otherApp: "Another display app is running",
  schedule: "Following schedule",
  manual: "Manual adjustment",
  offset: "Shifted by shortcuts",
  preview: "Previewing display",
  automation: "Controlled by automation",
  unavailable: "Display adjustment unavailable",
};

export interface DisplayStatus {
  control: keyof typeof controlLabels;
  enabled: boolean;
  paused: boolean;
  /** False on Free, where the display holds the level set by hand. */
  scheduled: boolean;
  profile: Profile | null;
  previewMinute: number | null;
  nextChange: number | null;
  sunrise: number | null;
  sunset: number | null;
  twilightMinutes: number | null;
  usingFixedHours: boolean;
  automation: Automation | null;
  competingApp: string | null;
  message: string | null;
}

interface DisplayData {
  settings: DisplaySettings;
  status: DisplayStatus;
}

export type DisplayAdjustment = "brighter" | "dimmer" | "warmer" | "cooler";

type Action =
  | { kind: "pause" | "resume" | "endPreview" }
  | { kind: "previewCycle"; settings: DisplaySettings }
  | { kind: "adjust"; adjustment: DisplayAdjustment }
  | { kind: "manual" | "preview"; profile: Profile };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || isNumber(value);
}

function isProfile(value: unknown): value is Profile {
  return (
    isRecord(value) && isNumber(value.kelvin) && isNumber(value.brightness)
  );
}

function isAutomation(value: unknown): value is Automation {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(automationLabels, value)
  );
}

function isLink(value: unknown): value is DisplaySettings["links"][number] {
  return (
    isRecord(value) && isAutomation(value.source) && isProfile(value.profile)
  );
}

function isTransitionMode(value: unknown): value is TransitionMode {
  return value === "custom" || value === "twilight" || value === "curve";
}

function isSettings(value: unknown): value is DisplaySettings {
  return (
    isRecord(value) &&
    typeof value.enabled === "boolean" &&
    isProfile(value.byHand) &&
    (value.timing === "sun" || value.timing === "fixed") &&
    isProfile(value.day) &&
    isProfile(value.night) &&
    isNumber(value.dayMinute) &&
    isNumber(value.nightMinute) &&
    isNullableNumber(value.latitude) &&
    isNullableNumber(value.longitude) &&
    isNumber(value.offsetMinutes) &&
    isTransitionMode(value.transitionMode) &&
    isNumber(value.transitionMinutes) &&
    isNumber(value.fadeMillis) &&
    isNumber(value.warmthStep) &&
    isNumber(value.brightnessStep) &&
    typeof value.shortcutMode === "string" &&
    Object.prototype.hasOwnProperty.call(shortcutModes, value.shortcutMode) &&
    typeof value.confirmNightLightOff === "boolean" &&
    Array.isArray(value.links) &&
    value.links.every(isLink)
  );
}

function isControl(value: unknown): value is DisplayStatus["control"] {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(controlLabels, value)
  );
}

function parseStatus(value: unknown): DisplayStatus {
  if (
    !isRecord(value) ||
    !isControl(value.control) ||
    typeof value.enabled !== "boolean" ||
    typeof value.paused !== "boolean" ||
    typeof value.scheduled !== "boolean" ||
    (value.profile !== null && !isProfile(value.profile)) ||
    (value.previewMinute !== undefined &&
      !isNullableNumber(value.previewMinute)) ||
    !isNullableNumber(value.nextChange) ||
    !isNullableNumber(value.sunrise) ||
    !isNullableNumber(value.sunset) ||
    (value.twilightMinutes !== undefined &&
      !isNullableNumber(value.twilightMinutes)) ||
    typeof value.usingFixedHours !== "boolean" ||
    (value.automation !== null && !isAutomation(value.automation)) ||
    (value.competingApp !== undefined &&
      value.competingApp !== null &&
      typeof value.competingApp !== "string") ||
    (value.message !== null && typeof value.message !== "string")
  ) {
    throw new Error("Mote returned an invalid display status.");
  }
  const {
    control,
    enabled,
    paused,
    scheduled,
    profile,
    previewMinute,
    nextChange,
    sunrise,
    sunset,
    twilightMinutes,
    usingFixedHours,
    automation,
    competingApp,
    message,
  } = value;
  return {
    control,
    enabled,
    paused,
    scheduled,
    profile,
    previewMinute: previewMinute ?? null,
    nextChange,
    sunrise,
    sunset,
    twilightMinutes: twilightMinutes ?? null,
    usingFixedHours,
    automation,
    competingApp: competingApp ?? null,
    message,
  };
}

function parseData(value: unknown): DisplayData {
  if (!isRecord(value) || !isSettings(value.settings)) {
    throw new Error("Mote returned invalid display settings.");
  }
  return { settings: value.settings, status: parseStatus(value.status) };
}

export function controlLabel(status: DisplayStatus) {
  if (status.control === "manual" && !status.scheduled) return "Set by hand";
  return status.automation
    ? automationLabels[status.automation]
    : controlLabels[status.control];
}

export function isBlockingDisplayControl(control: DisplayStatus["control"]) {
  return (
    control === "otherApp" ||
    control === "windows" ||
    control === "unknown" ||
    control === "unavailable"
  );
}

export function describeDisplay(status: DisplayStatus) {
  const label = controlLabel(status);
  return status.profile
    ? `${label} · ${status.profile.kelvin} K · ${status.profile.brightness}%`
    : label;
}

export const automationSources =
  Object.keys(automationLabels).filter(isAutomation);

export function useDisplayComfort() {
  const [settings, setSettings] = useState<DisplaySettings | null>(null);
  const [status, setStatus] = useState<DisplayStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const native = isTauri();

  // A level set by hand in either window arrives as a status, and the next
  // save must not put the old one back.
  const applyStatus = useCallback((next: DisplayStatus) => {
    setStatus(next);
    const { scheduled, profile } = next;
    if (!scheduled && profile)
      setSettings((previous) => previous && { ...previous, byHand: profile });
  }, []);

  useEffect(() => {
    if (!native) return;
    let mounted = true;
    let receivedStatus = false;
    const listener = listen<unknown>(
      "display-comfort-status",
      ({ payload }) => {
        if (!mounted) return;
        try {
          applyStatus(parseStatus(payload));
          receivedStatus = true;
        } catch (cause) {
          setError(describeCommandError(cause));
        }
      },
    );
    void listener
      .then(async () => {
        const data = parseData(await invoke<unknown>("get-display-comfort"));
        if (!mounted) return;
        setSettings(data.settings);
        if (!receivedStatus) setStatus(data.status);
      })
      .catch((cause: unknown) => {
        if (mounted) setError(describeCommandError(cause));
      });
    return () => {
      mounted = false;
      void listener.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [native, applyStatus]);

  async function run(task: () => Promise<void>, quiet = false) {
    if (!quiet) setBusy(true);
    setError(null);
    try {
      await task();
      return true;
    } catch (cause) {
      setError(describeCommandError(cause));
      return false;
    } finally {
      if (!quiet) setBusy(false);
    }
  }

  const save = (next: DisplaySettings) =>
    run(async () => {
      const data = parseData(
        await invoke<unknown>("set-display-comfort", { settings: next }),
      );
      setSettings(data.settings);
      setStatus(data.status);
    });

  const control = (action: Action, options?: { quiet?: boolean }) =>
    run(async () => {
      applyStatus(
        parseStatus(
          await invoke<unknown>("control-display-comfort", { action }),
        ),
      );
    }, options?.quiet);

  const openNightLight = () =>
    run(async () => {
      await invoke("open-night-light-settings");
    });

  const reload = useCallback(async () => {
    if (!native) return;
    try {
      const data = parseData(await invoke<unknown>("get-display-comfort"));
      setSettings(data.settings);
      setStatus(data.status);
    } catch (cause) {
      setError(describeCommandError(cause));
    }
  }, [native]);

  return {
    native,
    settings,
    status,
    error,
    busy,
    save,
    control,
    reload,
    openNightLight,
  };
}

export type DisplayComfortState = ReturnType<typeof useDisplayComfort>;

const SEND_PACE_MS = 50;

/**
 * Sends a dragged level to the display at a steady pace. `draft` is what the
 * sliders show until the display has caught up.
 */
export function useLiveProfile(control: DisplayComfortState["control"]) {
  const [draft, setDraft] = useState<Profile | null>(null);
  const queue = useRef<{ pending: Profile | null; sending: boolean }>({
    pending: null,
    sending: false,
  });

  const change = async (profile: Profile) => {
    setDraft(profile);
    queue.current.pending = profile;
    if (queue.current.sending) return;
    queue.current.sending = true;
    while (queue.current.pending) {
      const next = queue.current.pending;
      queue.current.pending = null;
      await control({ kind: "manual", profile: next }, { quiet: true });
      await new Promise((resolve) => window.setTimeout(resolve, SEND_PACE_MS));
    }
    queue.current.sending = false;
    setDraft(null);
  };

  const clear = () => {
    queue.current.pending = null;
    setDraft(null);
  };

  return { draft, change, clear };
}
