import { z } from "zod";
import { reviewCaseTypeSchema } from "../review/enums";

export const userStatusSchema = z.enum(["active", "inactive", "suspended"]);

export const userRoleSchema = z.enum([
  "verifier",
  "moderator",
  "curator",
  "admin",
  "official",
]);

// Only the verifier case types have a panel size an admin can change.
export const reviewSettingCaseTypeSchema = reviewCaseTypeSchema.extract([
  "guide_publish",
  "guide_edit",
]);

export type ReviewSettingCaseType = z.infer<typeof reviewSettingCaseTypeSchema>;
