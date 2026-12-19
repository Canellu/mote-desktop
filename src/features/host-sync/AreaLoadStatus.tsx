import { Button } from "@/components/ui/button";
import { useEntertainmentStore } from "@/stores/EntertainmentStore";
import { Loader2 } from "lucide-react";

export function AreaLoadStatus({ state }: { state: "loading" | "failed" }) {
  const load = useEntertainmentStore((store) => store.load);

  if (state === "failed") {
    return (
      <div
        role="alert"
        className="mx-auto flex max-w-2xl items-center justify-between gap-4 rounded-2xl bg-destructive/10 p-4 text-sm text-(--destructive-text)"
      >
        <span>Couldn’t load entertainment areas. Check your bridge connection.</span>
        <Button variant="outline" onClick={() => void load()}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-label="Loading entertainment areas"
      className="flex min-h-64 items-center justify-center"
    >
      <Loader2 aria-hidden className="size-8 animate-spin text-muted-foreground" />
    </div>
  );
}
