import { Accordion } from "@base-ui/react/accordion";
import { ChevronDown } from "lucide-react";
import { SettingsRows } from "@/features/settings-screen/components/SettingsList";

/** Holds CollapsibleSections; one is open at a time. */
export const CollapsibleSections = ({
  children,
}: {
  children: React.ReactNode;
}) => <Accordion.Root className="grid gap-3">{children}</Accordion.Root>;

export const CollapsibleSection = ({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) => (
  <Accordion.Item value={title} className="rounded-2xl bg-(--settings-surface)">
    <Accordion.Header>
      <Accordion.Trigger className="group flex w-full cursor-pointer items-center justify-between gap-4 rounded-2xl p-4 text-left text-base font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 @3xl:px-5">
        {title}
        <ChevronDown
          aria-hidden="true"
          className="size-5 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[panel-open]:rotate-180"
        />
      </Accordion.Trigger>
    </Accordion.Header>
    <Accordion.Panel className="h-(--accordion-panel-height) overflow-hidden transition-[height] duration-200 ease-out data-[ending-style]:h-0 data-[starting-style]:h-0">
      <SettingsRows className="px-4 pt-1 pb-4 @3xl:px-5 @3xl:pb-5">
        {children}
      </SettingsRows>
    </Accordion.Panel>
  </Accordion.Item>
);
