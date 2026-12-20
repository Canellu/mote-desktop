import { Notice } from "@/components/Notice";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SettingsRow } from "@/features/settings-screen/components/SettingsList";
import {
  describeDisplay,
  isBlockingDisplayControl,
  type DisplayComfortState,
  type DisplaySettings,
  type DisplayStatus,
} from "./model";

export interface DisplayViewProps {
  display: DisplayComfortState;
  settings: DisplaySettings;
  status: DisplayStatus;
}

function blockTitle(status: DisplayStatus) {
  switch (status.control) {
    case "otherApp":
      return `${status.competingApp ?? "Another app"} is changing your screen`;
    case "windows":
      return "Windows Night light is on";
    case "unknown":
      return "Is Windows Night light off?";
    default:
      return null;
  }
}

/** On, off and pause, with whatever keeps Mote from changing the display. */
export function DisplayPower({
  display,
  settings,
  status,
  offDescription,
  onBeforeChange,
}: DisplayViewProps & {
  offDescription: string;
  /** Drops a level still being dragged, so it can’t undo the change. */
  onBeforeChange: () => void;
}) {
  const { busy, error } = display;
  const blocked = isBlockingDisplayControl(status.control);
  const title = blockTitle(status);

  return (
    <div className="grid gap-3">
      <SettingsRow
        keepControlInline
        title="Display comfort"
        description={
          settings.enabled ? (
            <>
              {describeDisplay(status)}
              {!blocked && status.message && (
                <span className="block">{status.message}</span>
              )}
            </>
          ) : (
            offDescription
          )
        }
      >
        <div className="flex items-center gap-3">
          {settings.enabled && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                onBeforeChange();
                void display.control({
                  kind: status.paused ? "resume" : "pause",
                });
              }}
            >
              {status.paused ? "Resume" : "Pause"}
            </Button>
          )}
          <Switch
            aria-label="Display comfort"
            checked={settings.enabled}
            disabled={busy}
            onCheckedChange={(enabled) => {
              onBeforeChange();
              void display.save({ ...settings, enabled });
            }}
          />
        </div>
      </SettingsRow>
      {(blocked || error) && (
        <Notice tone="warn" className="rounded-xl">
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3"
          >
            <div className="grid min-w-0 gap-0.5">
              {title && <p className="font-medium">{title}</p>}
              <p className={title ? "opacity-90" : "font-medium"}>
                {error ?? status.message}
              </p>
            </div>
            {(status.control === "windows" || status.control === "unknown") && (
              <div className="flex flex-wrap items-center gap-2">
                {status.control === "unknown" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void display.save({
                        ...settings,
                        confirmNightLightOff: true,
                      })
                    }
                  >
                    It’s off
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void display.openNightLight()}
                >
                  Open Windows settings
                </Button>
              </div>
            )}
          </div>
        </Notice>
      )}
    </div>
  );
}
