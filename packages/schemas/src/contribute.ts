import { z } from "zod";

// GET /contribute/title-matches: what already exists under a title being
// written. Titles shorter than the minimum, once trimmed, match nothing.
export const TITLE_MATCH_MIN_LENGTH = 4;
export const TITLE_MATCH_LIMIT = 3;

export const titleMatchesQuerySchema = z.object({
  title: z.string().trim().max(100),
});

export const titleMatchGuideSchema = z.object({
  slug: z.string(),
  variant_slug: z.string(),
  title: z.string(),
  summary: z.string().nullable(),
});

export const titleMatchRequestSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  summary: z.string(),
  objective_slug: z.string().nullable(),
  objective_title: z.string().nullable(),
});

export const titleMatchesResponseSchema = z.strictObject({
  guides: z.array(titleMatchGuideSchema).max(TITLE_MATCH_LIMIT),
  requests: z.array(titleMatchRequestSchema).max(TITLE_MATCH_LIMIT),
});

export type TitleMatchGuide = z.infer<typeof titleMatchGuideSchema>;
export type TitleMatchRequest = z.infer<typeof titleMatchRequestSchema>;
export type TitleMatches = z.infer<typeof titleMatchesResponseSchema>;
