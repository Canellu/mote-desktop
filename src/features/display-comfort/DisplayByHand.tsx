import { ProSetupBanner } from "@/features/settings-screen/components/ProSetupBanner";
import {
  SettingsSection,
  SettingsStack,
} from "@/features/settings-screen/components/SettingsList";
import { DisplayPower, type DisplayViewProps } from "./DisplayPower";
import { isBlockingDisplayControl, useLiveProfile } from "./model";
import { ProfileFields } from "./ProfileFields";

/** Display comfort on Free: one level, set by hand, that stays. */
export function DisplayByHand({ display, settings, status }: DisplayViewProps) {
  const live = useLiveProfile(display.control);

  return (
    <SettingsStack>
      <SettingsSection title="Display">
        <DisplayPower
          display={display}
          settings={settings}
          status={status}
          offDescription="Set how warm and how bright your screen looks."
          onBeforeChange={live.clear}
        />
        {settings.enabled && !isBlockingDisplayControl(status.control) && (
          <ProfileFields
            title="Display"
            profile={live.draft ?? settings.byHand}
            onChange={(profile) => void live.change(profile)}
          />
        )}
      </SettingsSection>
      <ProSetupBanner feature="display_comfort">
        With Mote Pro, your screen changes by itself: at set times or with the
        sun, from keyboard shortcuts, and along with your automations.
      </ProSetupBanner>
    </SettingsStack>
  );
}
