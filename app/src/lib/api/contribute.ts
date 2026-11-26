import { client } from "@/lib/api/apiClient";
import { assertOk } from "@/lib/api/apiHelpers";

type FetchOptions = { signal?: AbortSignal };

export async function findTitleMatches(
  title: string,
  { signal }: FetchOptions = {}
) {
  const res = await client.contribute["title-matches"].$get(
    { query: { title } },
    { init: { signal } }
  );
  await assertOk(res);

  return res.json();
}
