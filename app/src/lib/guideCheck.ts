import { z } from "zod";
import { guideProposalsRequestSchema } from "@bluelearn/schemas";
import type { GuideProposals } from "@bluelearn/schemas";
import type { GuideContribution } from "@/types/contributions";
import { guideContributionSchema } from "@/types/contributions";

// The fields the site proposes on Check.
export type ProposedField = "subjects" | "summary";

const fieldSourceSchema = z.enum(["proposal", "writer"]);

// A guide with, for each proposed field, whether it holds the site's proposal
// or her own choice, and a digest of the text its last answer was about. The
// draft in this browser keeps both, so a proposal stays marked and the same
// text is not asked about again after a reload and the sign-in trip.
export const checkedGuideSchema = guideContributionSchema.extend({
  sources: z
    .object({
      subjects: fieldSourceSchema.optional(),
      summary: fieldSourceSchema.optional(),
    })
    .optional(),
  proposalsFor: z.string().optional(),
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

// A short digest of what POST /guide-proposals is asked about, kept with the
// draft in place of a second copy of the text.
export function proposalDigest(
  guide: Pick<GuideContribution, "title" | "body">
) {
  const { title, body } = proposalText(guide);
  const text = `${title.length}:${title}${body}`;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}

// An answer fills a field she left empty, and replaces one still marked as a
// proposal only when her text changed since the answer that filled it. It
// never empties a field, and what she chose herself stays.
export function withProposals<T extends CheckedGuide>(
  guide: T,
  { subjects, summary }: GuideProposals
): T {
  const asked = proposalDigest(guide);
  // A draft stored before the digest was kept cannot tell; its marks stay.
  const textChanged =
    guide.proposalsFor !== undefined && guide.proposalsFor !== asked;
  const next = { ...guide, sources: { ...guide.sources }, proposalsFor: asked };
  const takes = (field: ProposedField, empty: boolean, proposed: boolean) =>
    proposed &&
    (next.sources[field] === "proposal"
      ? textChanged
      : next.sources[field] === undefined && empty);

  if (
    takes(
      "subjects",
      !guide.subjects.length && !guide.newSubjects.length,
      subjects.length > 0
    )
  ) {
    next.subjects = subjects.map((subject) => subject.id);
    next.sources.subjects = "proposal";
  }

  if (takes("summary", !guide.summary.trim(), summary !== "")) {
    next.summary = summary;
    next.sources.summary = "proposal";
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
