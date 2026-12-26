import { Button } from "@/components/ui/button";
import { MascotSprite } from "@/features/widget-screen/MascotSprite";
import { motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { openStoreReview } from "./openStoreReview";

/** A short note from the developer, with Lumi glowing on top of it. */
export const RatingNote = ({ onClose }: { onClose: () => void }) => {
  const reduceMotion = useReducedMotion();
  const [hovering, setHovering] = useState(false);
  const [landed, setLanded] = useState(false);

  const rate = () => {
    void openStoreReview();
    onClose();
  };

  return (
    <div
      className="relative w-72 rounded-2xl border border-border bg-popover px-4 pt-12 pb-3.5 text-center font-sans text-popover-foreground shadow-xl"
      onPointerEnter={() => setHovering(true)}
      onPointerLeave={() => setHovering(false)}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -top-10 left-1/2 size-24 -translate-x-1/2"
      >
        <motion.div
          className="absolute -inset-6 rounded-full bg-[radial-gradient(circle,rgb(255_184_71/0.45),transparent_68%)]"
          initial={{ opacity: 0, scale: 0.6 }}
          animate={{ opacity: 1, scale: hovering ? 1.2 : 1 }}
          transition={{ duration: 0.5, ease: "easeOut" }}
        />
        <motion.div
          className="relative size-full"
          initial={reduceMotion ? false : { x: -260, y: -200, rotate: -14 }}
          animate={{
            x: [null, -90, 24, 0],
            y: [null, -30, -36, 0],
            rotate: [null, 10, -6, 0],
          }}
          transition={{ duration: reduceMotion ? 0 : 1.5, ease: "easeInOut" }}
          onAnimationComplete={() => setLanded(true)}
        >
          <MascotSprite
            style="celShaded"
            hovering={hovering || !landed}
            pressed={false}
          />
        </motion.div>
      </div>
      <p className="text-sm font-semibold">Could you rate Mote?</p>
      <p className="mt-0.5 text-xs text-pretty text-muted-foreground">
        I make Mote on my own, and a rating helps other people find it.
      </p>
      <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">
        Anton
      </p>
      <div className="mt-2.5 flex justify-center gap-2">
        <Button size="sm" variant="ghost" onClick={onClose}>
          Not now
        </Button>
        <Button size="sm" onClick={rate}>
          Rate Mote
        </Button>
      </div>
    </div>
  );
};
