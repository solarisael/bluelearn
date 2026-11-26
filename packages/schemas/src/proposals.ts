import { z } from "zod";

// POST /guide-proposals body: the guide as written so far. Either part may
// still be empty.
export const guideProposalsRequestSchema = z.object({
  title: z.string().max(100),
  body: z.string().max(20_000),
});

// Which search answered: "hybrid" (text and vector match), "keyword" (text
// match only, after the hybrid query failed), or "none" (no search answered:
// both failed, or there was no text to compare).
export const proposalEngineSchema = z.enum(["hybrid", "keyword", "none"]);

export const MAX_PROPOSED_SUBJECTS = 3;

export const proposedSubjectSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  // 1 when all the similar guides asked for carry the subject.
  score: z.number().min(0).max(1),
});

export const guideProposalsResponseSchema = z.strictObject({
  // Best first; empty when the similar guides do not agree.
  subjects: z.array(proposedSubjectSchema).max(MAX_PROPOSED_SUBJECTS),
  summary: z.string(),
  engine: proposalEngineSchema,
});

export type GuideProposalsInput = z.infer<typeof guideProposalsRequestSchema>;
export type ProposalEngine = z.infer<typeof proposalEngineSchema>;
export type ProposedSubject = z.infer<typeof proposedSubjectSchema>;
export type GuideProposals = z.infer<typeof guideProposalsResponseSchema>;
