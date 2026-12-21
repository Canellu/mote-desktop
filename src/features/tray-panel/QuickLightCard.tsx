import { HueSyncIcon } from "@/components/HueSyncIcon";
import { PacedSlider } from "@/components/PacedSlider";
import { Switch } from "@/components/ui/switch";
import { UnreachableHint } from "@/components/UnreachableHint";
import { lightColorHex } from "@/features/space-screen/utils/color-state";
import { getLightIcon } from "@/features/space-screen/utils/light-icons";
import { TILE_BRIGHTNESS_SLIDER_CLASS } from "@/lib/tile-theme";
import { cn } from "@/lib/utils";
import type { HueLight } from "@/types/hue";
import { CardHeader, CardIcon, CardTitle } from "./TrayCardParts";
import {
  litTile,
  TRAY_CARD_CLASS,
  TRAY_POWER_MS,
  TRAY_SWITCH_CLASS,
} from "./trayStyles";

interface QuickLightCardProps {
  light: HueLight;
  synced: boolean;
  showBrightness: boolean;
  hueEventRevision: number;
  onTogglePower: (nextOn: boolean) => void;
  onBrightness: (pct: number, phase: "live" | "final") => void;
}

/** One light listed under its room or zone in the taskbar fly-in. */
export const QuickLightCard = ({
  light,
  synced,
  showBrightness,
  hueEventRevision,
  onTogglePower,
  onBrightness,
}: QuickLightCardProps) => {
  const Icon = getLightIcon(light.typeName);
  const dimmable = light.brightness != null;
  const pct = light.brightness ?? 0;
  const color = light.isOn && !synced ? lightColorHex(light) : null;
  const status = synced
    ? "Synced"
    : !light.isOn
      ? "Off"
      : dimmable
        ? `${Math.round(pct)}%`
        : "On";

  return (
    <div className={cn("shrink-0 overflow-hidden", TRAY_CARD_CLASS)}>
      <CardHeader
        name={light.name}
        lit={
          color ? litTile(color, color, light.brightness ?? undefined) : null
        }
      >
        <div className="flex items-center gap-2.5">
          <CardIcon
            lit={color != null}
            className={
              !color && light.isOn && !synced
                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                : undefined
            }
          >
            {synced ? (
              <HueSyncIcon spin className="size-4" />
            ) : (
              <Icon className="size-4" />
            )}
          </CardIcon>
          <CardTitle
            name={light.name}
            status={
              light.reachable ? (
                status
              ) : (
                <UnreachableHint
                  className={cn(
                    "max-w-full text-[11px] leading-tight",
                    color && "text-foreground/80",
                  )}
                />
              )
            }
            lit={color != null}
          />
          <Switch
            checked={synced || light.isOn}
            disabled={synced}
            onCheckedChange={onTogglePower}
            aria-label={`Toggle ${light.name}`}
            className={TRAY_SWITCH_CLASS}
          />
        </div>

        {showBrightness && dimmable && !synced && (
          <PacedSlider
            value={light.isOn ? Math.max(1, pct) : 1}
            min={1}
            max={100}
            ariaLabel={`${light.name} brightness`}
            className={cn(
              TILE_BRIGHTNESS_SLIDER_CLASS,
              !light.isOn && "tile-brightness-slider-off",
            )}
            easeMs={TRAY_POWER_MS}
            animateKey={hueEventRevision}
            isGroup={false}
            onCommit={onBrightness}
          />
        )}
      </CardHeader>
    </div>
  );
};
