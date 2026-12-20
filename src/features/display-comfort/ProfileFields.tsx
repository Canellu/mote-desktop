import { RotateCcw } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import type { Profile } from "./model";

export function ResetSliderButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <RotateCcw size={12} aria-hidden="true" />
    </button>
  );
}

export function ProfileFields({
  title,
  profile,
  saved,
  onChange,
}: {
  title: string;
  profile: Profile;
  saved?: Profile;
  onChange: (profile: Profile) => void;
}) {
  const kelvinChanged = saved !== undefined && profile.kelvin !== saved.kelvin;
  const brightnessChanged =
    saved !== undefined && profile.brightness !== saved.brightness;

  return (
    <div className="grid gap-4 sm:grid-cols-2 @md:grid-cols-2">
      <div className="grid gap-2">
        <span className="flex min-h-5 items-center justify-between gap-2 text-sm">
          <span>Warmth</span>
          <span className="inline-flex items-center gap-1.5 text-muted-foreground tabular-nums">
            {kelvinChanged && (
              <ResetSliderButton
                label={`Reset ${title.toLowerCase()} warmth to ${saved.kelvin} K`}
                onClick={() => onChange({ ...profile, kelvin: saved.kelvin })}
              />
            )}
            <span>{profile.kelvin} K</span>
          </span>
        </span>
        <Slider
          aria-label={`${title} warmth`}
          getAriaValueText={(value) => `${value} kelvin`}
          value={[profile.kelvin]}
          min={3000}
          max={6500}
          step={50}
          onValueChange={(value) =>
            onChange({
              ...profile,
              kelvin: typeof value === "number" ? value : value[0],
            })
          }
        />
      </div>
      <div className="grid gap-2">
        <span className="flex min-h-5 items-center justify-between gap-2 text-sm">
          <span>Brightness</span>
          <span className="inline-flex items-center gap-1.5 text-muted-foreground tabular-nums">
            {brightnessChanged && (
              <ResetSliderButton
                label={`Reset ${title.toLowerCase()} brightness to ${saved.brightness}%`}
                onClick={() =>
                  onChange({ ...profile, brightness: saved.brightness })
                }
              />
            )}
            <span>{profile.brightness}%</span>
          </span>
        </span>
        <Slider
          aria-label={`${title} brightness`}
          getAriaValueText={(value) => `${value} percent`}
          value={[profile.brightness]}
          min={0}
          max={100}
          onValueChange={(value) =>
            onChange({
              ...profile,
              brightness: typeof value === "number" ? value : value[0],
            })
          }
        />
      </div>
    </div>
  );
}
