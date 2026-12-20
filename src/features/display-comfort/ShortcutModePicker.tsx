import { shortcutModes, type DisplaySettings } from "./model";

type ShortcutMode = DisplaySettings["shortcutMode"];

const MODES: ShortcutMode[] = ["offset", "transition", "hold"];

export function ShortcutModePicker({
  value,
  onValueChange,
}: {
  value: ShortcutMode;
  onValueChange: (value: ShortcutMode) => void;
}) {
  return (
    <fieldset className="grid gap-3">
      <legend className="contents">
        <span className="text-sm font-medium">After you press a shortcut</span>
      </legend>
      <div className="grid gap-2 @lg:grid-cols-3">
        {MODES.map((mode) => {
          const { title, description } = shortcutModes[mode];
          return (
            <label
              key={mode}
              className="relative flex cursor-pointer flex-col gap-1 rounded-xl border border-border/60 p-3 transition-colors hover:bg-foreground/5 has-checked:border-foreground/50 has-checked:bg-foreground/8 has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="display-shortcut-mode"
                value={mode}
                checked={mode === value}
                onChange={() => onValueChange(mode)}
                aria-labelledby={`shortcut-mode-${mode}`}
                aria-describedby={`shortcut-mode-${mode}-description`}
                className="sr-only"
              />
              <span
                id={`shortcut-mode-${mode}`}
                className="text-sm font-medium"
              >
                {title}
              </span>
              <span
                id={`shortcut-mode-${mode}-description`}
                className="text-xs leading-4.5 text-pretty text-muted-foreground"
              >
                {description}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
