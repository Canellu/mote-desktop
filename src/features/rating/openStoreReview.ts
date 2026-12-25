import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { STORE_REVIEW_URL } from "./rating";

export const openStoreReview = () =>
  void openUrl(STORE_REVIEW_URL).catch(() =>
    toast.error("Couldn't open the Microsoft Store."),
  );
