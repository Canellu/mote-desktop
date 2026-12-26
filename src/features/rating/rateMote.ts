import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import {
  readRatingRecord,
  saveRatingRecord,
  STORE_REVIEW_URL,
  stopAsking,
} from "./rating";

type StoreRatingOutcome = "rated" | "canceled";

let ratingOpen = false;

const neverAskAgain = () => {
  const record = readRatingRecord();
  if (record) saveRatingRecord(stopAsking(record));
};

const openStorePage = async () => {
  try {
    await openUrl(STORE_REVIEW_URL);
    // The Store never says whether they rated, so opening it has to count.
    neverAskAgain();
  } catch {
    toast.error("Couldn't open the Microsoft Store.");
  }
};

/** Opens Microsoft's rating window over Mote, or the Store's page if it can't. */
export const rateMote = async () => {
  if (ratingOpen) return;
  ratingOpen = true;
  try {
    const outcome = await invoke<StoreRatingOutcome>("request-store-rating");
    if (outcome === "rated") {
      neverAskAgain();
      toast.success("Thanks for rating Mote!");
    }
  } catch {
    await openStorePage();
  } finally {
    ratingOpen = false;
  }
};
