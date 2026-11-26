import { z } from "zod";
import { todoListItemSchema } from "./graph/responses";
import { guideTitleSchema } from "./guides/fields";

// GET /contribute/title-matches: what already exists under a title being
// written. Titles shorter than the minimum, once trimmed, match nothing.
export const TITLE_MATCH_MIN_LENGTH = 4;
export const TITLE_MATCH_LIMIT = 3;

export const titleMatchesQuerySchema = z.object({
  // As long as a guide's title may be.
  title: z.string().trim().max(guideTitleSchema.maxLength!),
});

export const titleMatchGuideSchema = z.object({
  slug: z.string(),
  variant_slug: z.string(),
  title: z.string(),
  summary: z.string().nullable(),
});

export const titleMatchRequestSchema = todoListItemSchema.pick({
  id: true,
  title: true,
  summary: true,
  objective_slug: true,
  objective_title: true,
});

export const titleMatchesResponseSchema = z.strictObject({
  guides: z.array(titleMatchGuideSchema).max(TITLE_MATCH_LIMIT),
  requests: z.array(titleMatchRequestSchema).max(TITLE_MATCH_LIMIT),
});

export type TitleMatchGuide = z.infer<typeof titleMatchGuideSchema>;
export type TitleMatchRequest = z.infer<typeof titleMatchRequestSchema>;
export type TitleMatches = z.infer<typeof titleMatchesResponseSchema>;
