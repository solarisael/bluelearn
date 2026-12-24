import {
  literal,
  nearWord,
  normalizeTopic,
} from "./src/features/topic-fuzzy.js";

const fold = (text) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

export const newestFirst = (a, b) =>
  Date.parse(b.created_at) - Date.parse(a.created_at);

export function subjectGroups(subjects) {
  return Map.groupBy(subjects, (s) => s.name.trim().toLowerCase());
}

// List a subject once but resolve every alias in saved links and filters.
function subjectChoices(entries) {
  const subjects = [];
  const bySlug = new Map();

  for (const group of subjectGroups(entries).values()) {
    let subject = group[0];

    if (group.length > 1) {
      const works = (key) => {
        const all = new Map();

        for (const entry of group)
          for (const work of entry[key]) all.set(work.slug, work);

        return [...all.values()];
      };
      const guides = works("guides");
      const paths = works("paths");
      const name = group.find((s) => /^\p{Lu}/u.test(s.name))?.name;

      subject = {
        ...subject,
        name: name ?? subject.name,
        guides,
        paths,
        guides_total: guides.length,
        objectives_total: paths.length,
      };
    }

    subjects.push(subject);
    for (const entry of group) bySlug.set(entry.slug, subject);
  }

  return { subjects, bySlug };
}

let indexed;

export async function catalogueIndex(ctx) {
  if (
    indexed?.guides === ctx.guides &&
    indexed.objectives === ctx.objectives &&
    indexed.subjects === ctx.subjects
  )
    return indexed.result;

  const subjects = ctx.subjects.map((subject) => ({
    ...subject,
    text: fold(subject.name),
    paths: [],
    guides: [],
  }));

  await loadPaths(
    ctx,
    subjects.filter((subject) => subject.objectives_total),
  );

  const result = buildIndex(ctx, subjects);
  indexed = {
    guides: ctx.guides,
    objectives: ctx.objectives,
    subjects: ctx.subjects,
    result,
  };

  return result;
}

// Path tags are independent of guide tags. Suggestions only need associations
// for the subjects named by this query, not another copy of the guide index.
export async function matchingPathSubjects(ctx, query, learned) {
  const terms = normalizeTopic(query).split(" ");

  if (!terms[0]) return [];

  const related = [];

  for (const subject of ctx.subjects) {
    if (!subject.objectives_total || learned.has(subject.slug)) continue;

    const words = normalizeTopic(subject.name).split(" ");

    if (
      words.some((word) =>
        terms.some((term) => literal(word, term) || nearWord(word, term)),
      )
    )
      related.push({ ...subject });
  }

  await loadPaths(ctx, related);

  return related;
}

async function loadPaths(ctx, related) {
  for (let i = 0; i < related.length; i += 6) {
    ctx.signal.throwIfAborted();
    await Promise.all(
      related.slice(i, i + 6).map(async (subject) => {
        const { objectives } = await ctx.get(
          `/subjects/${encodeURIComponent(subject.slug)}/objectives`,
        );
        subject.paths = objectives;
      }),
    );
  }

  ctx.signal.throwIfAborted();
}

function buildIndex(ctx, subjects) {
  const bySlug = new Map(subjects.map((subject) => [subject.slug, subject]));
  const pathTags = new Map();

  for (const subject of subjects) {
    for (const path of subject.paths) {
      if (!pathTags.has(path.slug)) pathTags.set(path.slug, []);
      pathTags.get(path.slug).push(subject);
    }
  }

  const entries = [];
  function add(item, type, author, tags) {
    const text = fold(
      [
        item.title,
        item.slug,
        item.summary,
        `@${author}`,
        item.knowledge_type,
        ...tags.map((tag) => tag.name),
        ...(item.featured_sub_objective || []).map((step) => step.title),
      ].join(" "),
    );
    entries.push({ item, type, author, tags, text, title: fold(item.title) });
  }

  for (const path of ctx.objectives)
    add(path, "maps", path.curator, pathTags.get(path.slug) || []);
  for (const guide of ctx.guides) {
    for (const tag of guide.tags) bySlug.get(tag.slug)?.guides.push(guide);
    add(guide, "guides", guide.author, guide.tags);
  }

  return { ...subjectChoices(subjects), entries };
}
