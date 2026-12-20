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
import { cn } from "@/lib/utils";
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
  const usable = automationSources.filter(
    (source) => automationsOn[source] !== false,
  );
  const unusable = automationSources.filter(
    (source) => automationsOn[source] === false,
  );

  const row = (source: Source) => {
    const link = config.links.find((entry) => entry.source === source);
    const others = config.links.filter((entry) => entry.source !== source);
    const label = automationLabels[source];
    const off = automationsOn[source] === false;
    return (
      <div key={source} className={cn("grid gap-3", off && "opacity-50")}>
        <SettingsRow
          keepControlInline
          title={label}
          description={DESCRIPTIONS[source]}
        >
          <Switch
            aria-label={`Change the screen with ${label}`}
            checked={Boolean(link)}
            // One switched on earlier can still be switched off.
            disabled={off && !link}
            onCheckedChange={(linked) =>
              onChange(
                linked
                  ? [...others, { source, profile: config.night }]
                  : others,
              )
            }
          />
        </SettingsRow>
        {link && !off && (
          <ProfileFields
            title={label}
            profile={link.profile}
            onChange={(profile) => onChange([...others, { source, profile }])}
          />
        )}
      </div>
    );
  };

  return (
    <>
      <p className="text-sm leading-5 text-muted-foreground">
        Pick a different warmth and brightness for your screen while an
        automation runs. Your schedule takes over again when it ends.
      </p>
      {usable.map(row)}
      {unusable.length > 0 && (
        <p className="border-t border-border/50 pt-4 text-sm leading-5 text-muted-foreground">
          To use these, turn them on in{" "}
          <Link
            to="/automations"
            className="font-medium text-foreground underline underline-offset-4"
          >
            Automations
          </Link>{" "}
          first.
        </p>
      )}
      {unusable.map(row)}
    </>
  );
}
