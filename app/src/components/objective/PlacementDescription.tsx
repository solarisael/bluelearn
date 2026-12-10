import type { ObjectivePlacementView } from "@bluelearn/schemas";

export function PlacementDescription({
  title,
  placement,
}: {
  title: string;
  placement: Pick<ObjectivePlacementView, "after" | "before">;
}) {
  const after =
    placement.after &&
    (placement.after.title ?? placement.after.slug ?? "the preceding guide");
  const before =
    placement.before &&
    (placement.before.title ?? placement.before.slug ?? "the following guide");
  return (
    <p>
      <strong>{title}</strong>
      {after && before
        ? ` between ${after} and ${before}`
        : after
          ? ` after ${after}`
          : " as a new starting point"}
    </p>
  );
}
