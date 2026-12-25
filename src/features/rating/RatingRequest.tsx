import { useEntitlements } from "@/context/EntitlementContext";
import { useHue } from "@/context/HueContext";
import { useStoreUpdate } from "@/features/updates/useStoreUpdate";
import { useWhatsNewStore } from "@/features/whats-new/store";
import { useHueResourcesStore } from "@/stores/HueResourcesStore";
import { useEffect } from "react";
import { toast } from "sonner";
import { openStoreReview } from "./openStoreReview";
import {
  countDay,
  isRatingDue,
  readRatingRecord,
  saveRatingRecord,
} from "./rating";

/** Lets somebody finish what they opened Mote for before it asks. */
const ASK_DELAY_MS = 60_000;

/**
 * Asks for a Microsoft Store rating once, ever, after a week of use. Renders
 * nothing. It asks everybody alike: Store ratings may not be steered by first
 * asking who is happy.
 */
export const RatingRequest: React.FC = () => {
  const { snapshot, trialDaysLeft } = useEntitlements();
  const { configured, connected, isAddingBridge } = useHue();
  const resourcesHasLoaded = useHueResourcesStore((state) => state.hasLoaded);
  const { status, phase } = useStoreUpdate();
  const justUpdated = useWhatsNewStore((state) => state.justUpdated);
  const pairedAt = snapshot.trial?.startedAt ?? null;

  const homeShown =
    configured && connected && resourcesHasLoaded && !isAddingBridge;
  const canAsk =
    homeShown &&
    status.supported &&
    !status.available &&
    phase === "idle" &&
    justUpdated === null;

  useEffect(() => {
    if (!homeShown) return;
    let timer: number | undefined;

    const ask = () => {
      const record = readRatingRecord();
      if (!record) return;
      if (!isRatingDue({ record, now: Date.now(), pairedAt, trialDaysLeft }))
        return;
      // Something already has their attention; the next focus tries again.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]'))
        return;
      if (!saveRatingRecord({ ...record, asked: true })) return;
      toast.message("Could you rate Mote?", {
        description:
          "I make Mote on my own, and a rating helps other people find it.",
        action: { label: "Rate Mote", onClick: openStoreReview },
        cancel: { label: "No thanks", onClick: () => {} },
        duration: 30_000,
      });
    };

    const onFocus = () => {
      const record = readRatingRecord();
      if (record && !record.asked)
        saveRatingRecord(countDay(record, new Date()));
      window.clearTimeout(timer);
      if (canAsk) timer = window.setTimeout(ask, ASK_DELAY_MS);
    };
    const onBlur = () => window.clearTimeout(timer);

    if (document.hasFocus()) onFocus();
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, [homeShown, canAsk, pairedAt, trialDaysLeft]);

  return null;
};
