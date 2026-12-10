import { z } from "zod";

export const objectiveStatusSchema = z.enum(["draft", "published", "archived"]);

export const objectiveRevisionStatusSchema = z.enum(["draft", "published"]);

// proposed until a curator acts; stale when the objective moved on first.
export const objectivePlacementStatusSchema = z.enum([
  "proposed",
  "accepted",
  "stale",
]);

export type ObjectiveStatus = z.infer<typeof objectiveStatusSchema>;
export type ObjectiveRevisionStatus = z.infer<
  typeof objectiveRevisionStatusSchema
>;
export type ObjectivePlacementStatus = z.infer<
  typeof objectivePlacementStatusSchema
>;
