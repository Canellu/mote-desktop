import { Reveal } from "@/components/ui/expandable-row";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { Children, Fragment } from "react";

/**
 * A setting that only applies while another is set a certain way. It slides
 * open and shut under that setting instead of popping in, and its spacing sits
 * inside the slide, so the gap above it grows with it rather than jumping.
 * Group it with the row it depends on, so a section draws no separator for it.
 */
export const SettingsReveal = ({
  open,
  className,
  spacingClassName = "pt-4",
  children,
}: {
  open: boolean;
  /** Pulls it up over a parent's gap, which would otherwise jump. */
  className?: string;
  spacingClassName?: string;
  children: React.ReactNode;
}) => (
  <Reveal open={open} className={className}>
    <div className={spacingClassName}>{children}</div>
  </Reveal>
);

export const SettingsStack = ({ children }: { children: React.ReactNode }) => (
  <div className="grid min-w-0 grid-cols-1 gap-10">{children}</div>
);

export const SettingsSection = ({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) => (
  <section className="grid grid-cols-1 gap-4">
    <h2 className="text-base font-semibold text-foreground">{title}</h2>
    <SettingsRows className="rounded-2xl bg-(--settings-surface) p-4 @3xl:p-5">
      {children}
    </SettingsRows>
  </section>
);

/** A section's rows with a separator between each pair. */
export const SettingsRows = ({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) => {
  const rows = Children.toArray(children);
  return (
    // A row component can render nothing, which would leave its separator
    // dangling. Hide any separator that no longer sits between two rows.
    <div
      className={cn(
        "grid min-w-0 grid-cols-1 gap-4 [&>[data-slot=separator]:is(:first-child,:last-child,:has(+[data-slot=separator]))]:hidden",
        className,
      )}
    >
      {rows.map((row, index) => (
        <Fragment key={`settings-row-${index}`}>
          {index > 0 && <Separator />}
          {row}
        </Fragment>
      ))}
    </div>
  );
};

export const SettingsRow = ({
  title,
  description,
  alignControlWithDescription = false,
  keepControlInline = false,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  alignControlWithDescription?: boolean;
  keepControlInline?: boolean;
  children: React.ReactNode;
}) => (
  <div
    className={
      keepControlInline
        ? "grid min-h-14 min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2"
        : // Wraps per row: the control drops below the text as soon as the text
          // would get narrower than its basis, however wide the control is.
          "flex min-h-14 min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3"
    }
  >
    <div
      className={cn(
        "grid min-w-0 gap-1",
        !keepControlInline && "flex-1 basis-64",
      )}
    >
      <p className="flex items-center gap-2 text-sm font-medium text-foreground">
        {title}
      </p>
      {description && (
        <div className="max-w-prose text-sm leading-5 text-muted-foreground">
          {description}
        </div>
      )}
    </div>
    <div
      className={cn(
        "flex min-w-0 max-w-full items-center",
        keepControlInline && "shrink-0 justify-end",
        // A wrapped control would otherwise start its own line at the left.
        !keepControlInline && "ml-auto",
        alignControlWithDescription && "self-end",
      )}
    >
      {children}
    </div>
  </div>
);
