import { matchingPathSubjects } from "../../catalogue.js";
import { candidate, catalogueCandidates } from "./search.js";

// The catalogue lists omit the subject tags of paths. Literal hits use the
// lists at once. Each query then fetches the paths of the subjects it names.
export function catalogueSearch(ctx, onChange) {
  const learned = new Set();
  const pathTags = new Map();
  let candidates = catalogueCandidates(ctx);
  let timer;
  let generation = 0;

  ctx.signal.addEventListener("abort", () => clearTimeout(timer), {
    once: true,
  });

  function learn(subjects) {
    const fresh = new Map();
    const tagged = new Set();

    for (const subject of subjects) {
      learned.add(subject.slug);

      if (!subject.paths.length) continue;

      fresh.set(subject.slug, subject.paths);

      for (const { slug } of subject.paths) {
        pathTags.set(slug, [...(pathTags.get(slug) ?? []), subject]);
        tagged.add(slug);
      }
    }

    if (!fresh.size) return false;

    candidates = candidates.map((hit) => {
      const { kind, item } = hit;

      if (kind === "path" && tagged.has(item.slug))
        return candidate("path", item, { tags: pathTags.get(item.slug) });

      if (kind === "subject" && fresh.has(item.slug))
        return candidate("subject", { ...item, paths: fresh.get(item.slug) });

      return hit;
    });

    return true;
  }

  function load(q) {
    clearTimeout(timer);
    const request = ++generation;

    if (!q) return;

    timer = setTimeout(async () => {
      let subjects;

      try {
        subjects = await matchingPathSubjects(ctx, q, learned);
      } catch (error) {
        if (!ctx.signal.aborted)
          console.warn("Path subjects unavailable", error);

        return;
      }

      if (ctx.signal.aborted || request !== generation) return;

      const changed = subjects.length && learn(subjects);

      if (changed) onChange();
    }, 120);
  }

  return { candidates: () => candidates, load };
}
