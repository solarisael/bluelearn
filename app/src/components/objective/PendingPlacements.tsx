import { useEffect, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { PlacementDescription } from "./PlacementDescription";
import type { ObjectivePlacementListResponse } from "@bluelearn/schemas";
import { Button } from "@/components/ui/button";
import {
  acceptObjectivePlacement,
  listObjectivePlacements,
} from "@/lib/api/objectives";

export function PendingPlacements({ slug }: { slug: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [placements, setPlacements] = useState<
    ObjectivePlacementListResponse["placements"]
  >([]);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    listObjectivePlacements(slug, { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setPlacements(data.placements);
      },
      (error: Error) => {
        if (!controller.signal.aborted) setMessage(error.message);
      }
    );
    return () => controller.abort();
  }, [slug, refresh]);

  async function accept(id: string) {
    setBusy(true);
    try {
      await acceptObjectivePlacement(slug, id);
      setMessage("Guide added to this objective.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not accept placement."
      );
    } finally {
      setRefresh((value) => value + 1);
      try {
        await router.invalidate();
      } finally {
        setBusy(false);
      }
    }
  }

  return (
    <>
      {placements.length > 0 && (
        <section
          className="my-4 space-y-3 rounded-md border p-3"
          aria-label="Proposed placements"
        >
          <h2 className="text-sm font-semibold">Proposed placements</h2>
          {placements.map((item) => (
            <div
              key={item.guide_revision_id}
              className="flex flex-wrap items-center justify-between gap-2 text-sm"
            >
              <PlacementDescription
                title={item.guide.title ?? item.guide.slug ?? "Untitled guide"}
                placement={item}
              />
              {item.is_stale ? (
                <span>This objective has changed since the proposal.</span>
              ) : (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => accept(item.guide_revision_id)}
                >
                  Accept placement
                </Button>
              )}
            </div>
          ))}
        </section>
      )}
      {message && (
        <p role="status" className="my-2 text-sm">
          {message}
        </p>
      )}
    </>
  );
}
