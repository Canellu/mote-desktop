import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { Switch } from "@/components/ui/switch";
import {
  loadCalendar,
  useCalendarStore,
} from "@/features/automations/calendar";
import {
  loadPresence,
  usePresenceStore,
} from "@/features/automations/presence";
import {
  loadAutomations,
  useAutomationStore,
} from "@/features/automations/store";
import { SettingsRow } from "@/features/settings-screen/components/SettingsList";
import {
  automationLabels,
  automationSources,
  type DisplaySettings,
} from "./model";
import { ProfileFields } from "./ProfileFields";

type Source = (typeof automationSources)[number];

const DESCRIPTIONS: Record<Source, string> = {
  onAir: "While an app uses your microphone or camera.",
  away: "While this PC is locked.",
  focus: "During a Focus session.",
  calendar: "During events that match one of your calendar rules.",
  presence: "While everyone’s phone is away from home.",
};

/** Whether each automation is on; undefined until its settings have loaded. */
function useAutomationsOn(): Record<Source, boolean | undefined> {
  useEffect(() => {
    void loadAutomations();
    void loadPresence();
    void loadCalendar();
  }, []);
  const automations = useAutomationStore((state) => state.settings);
  const presence = usePresenceStore((state) => state.settings);
  const calendar = useCalendarStore((state) => state.settings);
  return {
    onAir: automations?.onAir.enabled,
    away: automations?.away.enabled,
    focus: true,
    calendar: calendar?.rules.some((rule) => rule.enabled),
    presence: presence?.enabled,
  };
}

export function AutomationLevels({
  config,
  onChange,
}: {
  config: DisplaySettings;
  onChange: (links: DisplaySettings["links"]) => void;
}) {
  const automationsOn = useAutomationsOn();
  return (
    <>
      <p className="text-sm leading-5 text-muted-foreground">
        Give your screen its own warmth and brightness while an automation runs.
        When it ends, the screen goes back to the schedule.
      </p>
      {automationSources.map((source) => {
        const link = config.links.find((entry) => entry.source === source);
        const others = config.links.filter((entry) => entry.source !== source);
        const label = automationLabels[source];
        return (
          <div key={source} className="grid gap-3">
            <SettingsRow
              keepControlInline
              title={label}
              description={
                <>
                  {DESCRIPTIONS[source]}
                  {automationsOn[source] === false && (
                    <>
                      {" "}
                      This automation is off, so it won’t change your screen
                      yet.{" "}
                      <Link
                        to="/automations"
                        className="font-medium text-foreground underline underline-offset-4"
                      >
                        Open Automations
                      </Link>
                    </>
                  )}
                </>
              }
            >
              <Switch
                aria-label={`Change the screen with ${label}`}
                checked={Boolean(link)}
                onCheckedChange={(linked) =>
                  onChange(
                    linked
                      ? [...others, { source, profile: config.night }]
                      : others,
                  )
                }
              />
            </SettingsRow>
            {link && (
              <ProfileFields
                title={label}
                profile={link.profile}
                onChange={(profile) =>
                  onChange([...others, { source, profile }])
                }
              />
            )}
          </div>
        );
      })}
    </>
  );
}
