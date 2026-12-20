import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  register,
  unregister,
  unregisterAll,
} from "@tauri-apps/plugin-global-shortcut";
import { create } from "zustand";
import { toast } from "sonner";
import {
  describeCommandError,
  parseAuthorizationError,
} from "@/lib/entitlement-errors";
import { openProUpgrade } from "@/features/pro/proUpgrade";
import {
  type LightShortcut,
  validShortcut,
  shortcutLabel,
  normalizeAccelerator,
} from "./model";

export const SHORTCUTS_STORAGE_KEY = "mote-keyboard-shortcuts-v1";

/**
 * Saved shortcuts without registering them. The taskbar panel only shows them,
 * and must not claim the keys a second time.
 */
export function readSavedShortcuts(): LightShortcut[] {
  try {
    const raw: unknown = JSON.parse(
      localStorage.getItem(SHORTCUTS_STORAGE_KEY) ?? "[]",
    );
    if (!Array.isArray(raw)) return [];
    return raw.filter(validShortcut).map((s) => ({
      ...s,
      accelerator: normalizeAccelerator(s.accelerator),
    }));
  } catch {
    return [];
  }
}

interface ShortcutState {
  shortcuts: LightShortcut[];
  errors: Record<string, string>;
  busy: boolean;
  ready: boolean;
  recording: boolean;
  editing: boolean;
  loadError: string | null;
}
export const useShortcutStore = create<ShortcutState>(() => ({
  shortcuts: [],
  errors: {},
  busy: false,
  ready: false,
  recording: false,
  editing: false,
  loadError: null,
}));
const registered = new Set<string>();
let executing = false;
let lastRun = 0;
let initialization: Promise<void> | undefined;

const runShortcut = (s: LightShortcut) =>
  s.targetKind === "display"
    ? invoke("control-display-comfort", {
        action:
          s.targetId === "reset"
            ? { kind: "resume" }
            : { kind: "adjust", adjustment: s.targetId },
      })
    : invoke("execute-shortcut", { ...s });

/** Runs it and reports a failure. Resolves to whether it worked. */
async function fire(current: LightShortcut): Promise<boolean> {
  let message = "";
  try {
    await runShortcut(current);
    return true;
  } catch (error) {
    // Never String(error) here. A refusal from the entitlement gate is
    // structured JSON, and printing it raw put
    // {"code":"pro_required",...} in front of customers.
    message = describeCommandError(error);
    if (parseAuthorizationError(error)?.code === "pro_required") {
      toast.error("Shortcuts are part of Mote Pro", {
        description:
          "Your shortcuts are saved. Unlock Pro and they start working straight away.",
        action: {
          label: "See Pro",
          onClick: () =>
            openProUpgrade(
              current.targetKind === "display"
                ? "display_comfort"
                : "global_shortcuts",
            ),
        },
      });
    } else {
      toast.error(`${current.targetName}: ${message}`);
    }
    return false;
  } finally {
    useShortcutStore.setState((s) => ({
      errors: { ...s.errors, [current.id]: message },
    }));
  }
}

// Display steps repeat while the keys are held. Windows registers hotkeys
// with MOD_NOREPEAT, so the repeat is ours.
const HOLD_DELAY = 350;
const HOLD_INTERVAL = 80;
// Ends the repeat even if Windows never reports the release.
const HOLD_LIMIT = 10_000;
/** Held keys, each with what stops its repeat. */
const holding = new Map<string, () => void>();

function stopHolding(accelerator: string) {
  holding.get(accelerator)?.();
  holding.delete(accelerator);
}

async function repeatWhileHeld(current: LightShortcut, accelerator: string) {
  if (holding.has(accelerator)) return;
  const press = { held: true };
  holding.set(accelerator, () => {
    press.held = false;
  });
  const started = Date.now();
  let delay = HOLD_DELAY;
  while (press.held && Date.now() - started < HOLD_LIMIT) {
    if (!(await fire(current))) break;
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = HOLD_INTERVAL;
  }
  // After a release, a new press may already own the entry.
  if (press.held) stopHolding(accelerator);
}

async function registerShortcut(shortcut: LightShortcut) {
  await register(shortcut.accelerator, (event) => {
    if (event.state === "Released") return stopHolding(shortcut.accelerator);
    if (useShortcutStore.getState().recording) {
      window.dispatchEvent(
        new CustomEvent("mote-shortcut-recorded", {
          detail: shortcut.accelerator,
        }),
      );
      return;
    }
    const state = useShortcutStore.getState();
    const current = state.shortcuts.find((s) => s.id === shortcut.id);
    if (!current?.enabled || state.recording || state.editing || state.busy)
      return;
    if (current.targetKind === "display" && current.targetId !== "reset") {
      void repeatWhileHeld(current, shortcut.accelerator);
      return;
    }
    // A missed release must never swallow later presses, so these ignore
    // releases and guard against double fires by time instead.
    if (executing || Date.now() - lastRun < 500) return;
    executing = true;
    lastRun = Date.now();
    void fire(current).finally(() => {
      executing = false;
    });
  });
  registered.add(shortcut.accelerator);
}

const conflictMessage = (s: LightShortcut, error: unknown) =>
  `${shortcutLabel(s.accelerator)} could not be registered. It may be reserved by Windows or another app. Choose another key, or release it in the other app and retry. (${String(error)})`;

export function initializeShortcuts(): Promise<void> {
  return (initialization ??= (async () => {
    try {
      const raw: unknown = JSON.parse(
        localStorage.getItem(SHORTCUTS_STORAGE_KEY) ?? "[]",
      );
      if (
        !Array.isArray(raw) ||
        !raw.every(validShortcut) ||
        new Set(raw.map((s) => s.id)).size !== raw.length ||
        new Set(raw.map((s) => s.accelerator)).size !== raw.length
      ) {
        throw new Error(
          "Saved shortcuts could not be read. Your saved data has been kept.",
        );
      }
      const shortcuts = raw.map((s) => ({
        ...s,
        accelerator: normalizeAccelerator(s.accelerator),
      }));
      useShortcutStore.setState({ shortcuts });
      if (!isTauri()) return;
      // Clear registrations retained by the native process after a webview reload.
      await unregisterAll();
      for (const shortcut of shortcuts.filter((s) => s.enabled)) {
        try {
          await registerShortcut(shortcut);
        } catch (error) {
          const message = conflictMessage(shortcut, error);
          useShortcutStore.setState((s) => ({
            errors: { ...s.errors, [shortcut.id]: message },
          }));
          toast.error(
            `Shortcut unavailable: ${shortcutLabel(shortcut.accelerator)}`,
          );
        }
      }
    } catch (error) {
      useShortcutStore.setState({ loadError: describeCommandError(error) });
    } finally {
      useShortcutStore.setState({ ready: true });
    }
  })());
}

// Register the replacement first: a conflict must not disable a working shortcut.
export async function saveShortcut(next: LightShortcut | null, id: string) {
  await initializeShortcuts();
  const state = useShortcutStore.getState();
  if (state.busy)
    throw new Error("Wait for the current shortcut change to finish.");
  if (state.loadError) throw new Error(state.loadError);
  if (!isTauri())
    throw new Error("Open Mote Desktop to save global shortcuts.");
  if (next && !validShortcut(next))
    throw new Error(
      "Enter a key combination (for example Ctrl+L or F8) and a valid action.",
    );
  if (next)
    next = { ...next, accelerator: normalizeAccelerator(next.accelerator) };
  if (
    next &&
    state.shortcuts.some(
      (s) => s.id !== id && s.accelerator === next.accelerator,
    )
  ) {
    throw new Error(
      "This key combination is already assigned in Mote. Edit that shortcut or choose another key.",
    );
  }
  const old = state.shortcuts.find((s) => s.id === id);
  const list = state.shortcuts.filter((s) => s.id !== id);
  if (next) list.push(next);
  let added = false;
  let removed = false;
  useShortcutStore.setState({ busy: true });
  try {
    if (next?.enabled && !registered.has(next.accelerator)) {
      try {
        await registerShortcut(next);
        added = true;
      } catch (error) {
        throw Object.assign(new Error(conflictMessage(next, error)), {
          cause: error,
        });
      }
    }
    if (
      old &&
      registered.has(old.accelerator) &&
      (!next?.enabled || old.accelerator !== next.accelerator)
    ) {
      stopHolding(old.accelerator);
      await unregister(old.accelerator);
      registered.delete(old.accelerator);
      removed = true;
    }
    localStorage.setItem(SHORTCUTS_STORAGE_KEY, JSON.stringify(list));
    useShortcutStore.setState((s) => ({
      shortcuts: list,
      errors: { ...s.errors, [id]: "" },
    }));
  } catch (error) {
    try {
      if (added && next) {
        await unregister(next.accelerator);
        registered.delete(next.accelerator);
      }
      if (removed && old) await registerShortcut(old);
    } catch (rollbackError) {
      useShortcutStore.setState((s) => ({
        errors: {
          ...s.errors,
          [id]: `Unable to restore shortcut: ${String(rollbackError)}. Retry or restart Mote.`,
        },
      }));
    }
    throw error;
  } finally {
    useShortcutStore.setState({ busy: false });
  }
}
