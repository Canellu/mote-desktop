import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { SettingsRow } from "@/features/settings-screen/components/SettingsList";
import { CollapsibleSection } from "./CollapsibleSection";
import { displayAdjustments, shortcutLabel } from "@/features/shortcuts/model";
import {
  initializeShortcuts,
  saveShortcut,
  useShortcutStore,
} from "@/features/shortcuts/store";

type Adjustment = keyof typeof displayAdjustments;

const rows: { id: Adjustment; label: string }[] = [
  { id: "warmer", label: "Warmer" },
  { id: "cooler", label: "Cooler" },
  { id: "brighter", label: "Brighter" },
  { id: "dimmer", label: "Dimmer" },
  { id: "reset", label: "Back to schedule" },
];

function acceleratorFrom(event: React.KeyboardEvent) {
  return [
    event.ctrlKey && "Control",
    event.altKey && "Alt",
    event.shiftKey && "Shift",
    event.metaKey && "Super",
    event.code,
  ]
    .filter(Boolean)
    .join("+");
}

export function DisplayShortcuts({ children }: { children: React.ReactNode }) {
  const shortcuts = useShortcutStore((s) => s.shortcuts);
  const busy = useShortcutStore((s) => s.busy);
  const [recording, setRecording] = useState<Adjustment | null>(null);
  const [error, setError] = useState<{ id: Adjustment; message: string }>();
  const native = isTauri();

  useEffect(() => {
    void initializeShortcuts();
  }, []);

  // A combination that is already registered never reaches the webview as a
  // keydown, so the store hands it over through this event instead.
  useEffect(() => {
    useShortcutStore.setState({ recording: recording !== null });
    if (!recording) return;
    const capture = (event: Event) => {
      if (event instanceof CustomEvent && typeof event.detail === "string")
        void assign(recording, event.detail);
    };
    window.addEventListener("mote-shortcut-recorded", capture);
    return () => {
      window.removeEventListener("mote-shortcut-recorded", capture);
      useShortcutStore.setState({ recording: false });
    };
  });

  async function assign(id: Adjustment, accelerator: string | null) {
    setRecording(null);
    setError(undefined);
    const existing = shortcuts.find(
      (s) => s.targetKind === "display" && s.targetId === id,
    );
    try {
      await saveShortcut(
        accelerator
          ? {
              id: existing?.id ?? crypto.randomUUID(),
              accelerator,
              bridgeId: "display",
              targetKind: "display",
              targetId: id,
              targetName: displayAdjustments[id],
              action: "activate",
              brightness: 100,
              enabled: true,
            }
          : null,
        existing?.id ?? "",
      );
    } catch (cause) {
      setError({
        id,
        message: cause instanceof Error ? cause.message : String(cause),
      });
    }
  }

  return (
    <CollapsibleSection title="Keyboard shortcuts">
      <p className="text-sm leading-5 text-muted-foreground">
        {native
          ? "Click a shortcut, then press the keys. Hold a key to keep stepping. Backspace clears it."
          : "Open Mote Desktop to set shortcuts."}
      </p>
      {children}
      {rows.map(({ id, label }) => {
        const saved = shortcuts.find(
          (s) => s.targetKind === "display" && s.targetId === id,
        );
        const active = recording === id;
        return (
          <SettingsRow
            key={id}
            keepControlInline
            title={label}
            description={
              error?.id === id && (
                <span role="alert" className="text-(--destructive-text)">
                  {error.message}
                </span>
              )
            }
          >
            <Input
              readOnly
              aria-label={`${label} shortcut`}
              disabled={!native || busy}
              value={
                active
                  ? "Press keys…"
                  : saved
                    ? shortcutLabel(saved.accelerator)
                    : "None"
              }
              onClick={() => setRecording(id)}
              onBlur={() => setRecording(null)}
              onKeyDown={(event) => {
                if (event.key === "Tab") return;
                event.preventDefault();
                if (
                  ["Backspace", "Delete"].includes(event.key) &&
                  !event.ctrlKey &&
                  !event.altKey &&
                  !event.metaKey
                )
                  return void (saved && assign(id, null));
                if (!active) {
                  if (event.key === "Enter" || event.key === " ")
                    setRecording(id);
                  return;
                }
                if (event.key === "Escape") return setRecording(null);
                if (
                  event.repeat ||
                  ["Control", "Alt", "Shift", "Meta"].includes(event.key)
                )
                  return;
                void assign(id, acceleratorFrom(event));
              }}
              className={cn(
                "w-44 cursor-pointer text-center caret-transparent tabular-nums",
                active && "ring-[3px] ring-ring/50",
                !saved && !active && "text-muted-foreground",
              )}
            />
          </SettingsRow>
        );
      })}
    </CollapsibleSection>
  );
}
