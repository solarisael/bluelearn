import type { GuideProposalsInput } from "@bluelearn/schemas";

import { client } from "@/lib/api/apiClient";
import { assertOk } from "@/lib/api/apiHelpers";

type FetchOptions = { signal?: AbortSignal };

// Subjects and a summary the site proposes for a guide in progress, from the
// published guides most like its text. `engine` says which search answered;
// "none" comes with no subjects but still with the summary.
export async function getGuideProposals(
  { title, body }: GuideProposalsInput,
  { signal }: FetchOptions = {}
) {
  const res = await client["guide-proposals"].$post(
    { json: { title, body } },
    { init: { signal } }
  );
  await assertOk(res);

  return res.json();
}
