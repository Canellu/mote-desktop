import { cn } from "@/lib/utils";
import type { SVGProps } from "react";

interface HueSyncIconProps extends SVGProps<SVGSVGElement> {
  /** Slowly rotate the sync emblem while an entertainment stream is active. */
  spin?: boolean;
}

/**
 * Circular sync emblem (center dot with two rounded-cap orbiting arcs),
 * used to indicate lights currently driven by an entertainment sync stream.
 */
export const HueSyncIcon = ({
  spin = false,
  className,
  ...props
}: HueSyncIconProps) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={cn(
      "size-4",
      spin && "motion-safe:animate-[spin_6s_linear_infinite]",
      className,
    )}
    {...props}
  >
    <circle cx="12" cy="12" r="3.4" fill="currentColor" />
    <path
      d="M5.87 6.86A8 8 0 0 1 19.06 15.76"
      stroke="currentColor"
      strokeWidth="2.8"
      strokeLinecap="round"
    />
    <path
      d="M14.07 19.73A8 8 0 0 1 4.01 12.28"
      stroke="currentColor"
      strokeWidth="2.8"
      strokeLinecap="round"
    />
  </svg>
);
