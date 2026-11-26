import { z } from "zod";
import { guideProposalsRequestSchema } from "@bluelearn/schemas";
import type { GuideProposals } from "@bluelearn/schemas";
import type { GuideContribution } from "@/types/contributions";
import { guideContributionSchema } from "@/types/contributions";

// The fields the site proposes on Check.
export type ProposedField = "subjects" | "summary";

const fieldSourceSchema = z.enum(["proposal", "writer"]);

// A guide with, for each proposed field, whether it holds the site's proposal
// or her own choice. The draft in this browser keeps it, so a proposal stays
// marked after a reload and the sign-in trip.
export const checkedGuideSchema = guideContributionSchema.extend({
  sources: z
    .object({
      subjects: fieldSourceSchema.optional(),
      summary: fieldSourceSchema.optional(),
    })
    .optional(),
});

export type CheckedGuide = z.infer<typeof checkedGuideSchema>;

export type FieldSources = NonNullable<CheckedGuide["sources"]>;

// The fields a guide needs before it is sent, in the order Check shows them:
// the title and the body live on Write, above the rest.
export type RequiredGuideField = "title" | "body" | "subjects" | "summary";

// The server refuses to send a guide whose title, summary or body is blank,
// or that has no subject.
export function missingGuideFields(guide: GuideContribution) {
  const missing: Array<RequiredGuideField> = [];

  if (!guide.title.trim()) missing.push("title");
  if (!guide.body.trim()) missing.push("body");
  if (guide.subjects.length === 0 && guide.newSubjects.length === 0) {
    missing.push("subjects");
  }
  if (!guide.summary.trim()) missing.push("summary");

  return missing;
}

const BODY_LIMIT = guideProposalsRequestSchema.shape.body.maxLength ?? Infinity;

// What POST /guide-proposals is asked about: the guide as written, with the
// body cut to the length the endpoint accepts.
export function proposalText({
  title,
  body,
}: Pick<GuideContribution, "title" | "body">) {
  return { title, body: body.slice(0, BODY_LIMIT) };
}

// A field takes the answer while it is empty or still holds an earlier
// proposal; what she chose herself stays.
export function withProposals<T extends CheckedGuide>(
  guide: T,
  { subjects, summary }: GuideProposals
): T {
  const next = { ...guide, sources: { ...guide.sources } };
  const takes = (field: ProposedField, empty: boolean) =>
    next.sources[field] === "proposal" ||
    (next.sources[field] === undefined && empty);

  if (takes("subjects", !guide.subjects.length && !guide.newSubjects.length)) {
    next.subjects = subjects.map((subject) => subject.id);
    next.sources.subjects = subjects.length ? "proposal" : undefined;
  }

  if (takes("summary", !guide.summary.trim())) {
    next.summary = summary;
    next.sources.summary = summary ? "proposal" : undefined;
  }

  return next;
}

// A proposed field she changes is hers from then on.
export function withWriterSources(
  sources: FieldSources | undefined,
  update: Partial<GuideContribution>
): FieldSources {
  const next = { ...sources };

  if ("subjects" in update || "newSubjects" in update) next.subjects = "writer";
  if ("summary" in update) next.summary = "writer";

  return next;
}
