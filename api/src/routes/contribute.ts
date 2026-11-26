import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import {
  titleMatchesQuerySchema,
  titleMatchesResponseSchema,
} from "@bluelearn/schemas";
import type { HonoEnv } from "../types";
import { errorResponses, jsonContent, validate } from "../lib/openapi";
import { rateLimitMiddleware } from "../middleware/rate-limit.middleware";
import { SEARCH } from "../middleware/rateLimits";
import { findTitleMatches } from "../services/title-match.service";

export const contributeRouter = new Hono<HonoEnv>()
  // What already exists under a title being written: published guides and
  // open requests whose title matches it, at most three of each.
  .get(
    "/title-matches",
    describeRoute({
      tags: ["search"],
      summary: "Published guides and open requests matching a title",
      responses: {
        200: jsonContent(
          titleMatchesResponseSchema,
          "Matching published guides and open requests"
        ),
        ...errorResponses(400, 429),
      },
    }),
    rateLimitMiddleware({ ...SEARCH, bucket: "title-matches" }),
    validate("query", titleMatchesQuerySchema),
    async (c) => {
      const matches = await findTitleMatches(
        c.env,
        c.get("supabase"),
        c.req.valid("query").title
      );
      return c.json(matches, 200);
    }
  );
