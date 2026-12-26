import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import {
  readRatingRecord,
  saveRatingRecord,
  STORE_REVIEW_URL,
  stopAsking,
} from "./rating";

export const openStoreReview = async () => {
  try {
    await openUrl(STORE_REVIEW_URL);
  } catch {
    toast.error("Couldn't open the Microsoft Store.");
    return;
  }
  const record = readRatingRecord();
  if (record) saveRatingRecord(stopAsking(record));
};
