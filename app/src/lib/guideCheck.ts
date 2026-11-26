import { guideProposalsRequestSchema } from "@bluelearn/schemas";
import type { GuideProposals } from "@bluelearn/schemas";
import type { GuideContribution } from "@/types/contributions";

// The fields the site proposes on Check.
export type ProposedField = "subjects" | "summary";

// Whether a proposed field holds the site's proposal or her own choice.
export type FieldSources = Partial<
  Record<ProposedField, "proposal" | "writer">
>;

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
export function proposalText({ title, body }: GuideContribution) {
  return { title, body: body.slice(0, BODY_LIMIT) };
}

// A field takes the answer while it is empty or still holds an earlier
// proposal; what she chose herself stays.
export function withProposals<
  T extends GuideContribution & { sources?: FieldSources },
>(guide: T, { subjects, summary }: GuideProposals): T {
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
