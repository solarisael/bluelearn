import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import {
  guideProposalsRequestSchema,
  guideProposalsResponseSchema,
} from "@bluelearn/schemas";
import type { HonoEnv } from "../types";
import { errorResponses, jsonContent, validate } from "../lib/openapi";
import { rateLimitMiddleware } from "../middleware/rate-limit.middleware";
import { SEARCH } from "../middleware/rateLimits";
import { proposeGuideDetails } from "../services/proposal.service";

export const guideProposalsRouter = new Hono<HonoEnv>()
  // Subjects and a summary for a guide in progress, guessed from the
  // published guides most like its text. Public like /search, with its own
  // rate-limit bucket.
  .post(
    "/",
    describeRoute({
      tags: ["search"],
      summary: "Propose subjects and a summary for a guide in progress",
      responses: {
        200: jsonContent(
          guideProposalsResponseSchema,
          "Proposed subjects (best first), summary, and the search that answered"
        ),
        ...errorResponses(400, 429),
      },
    }),
    rateLimitMiddleware({ ...SEARCH, bucket: "guide-proposals" }),
    validate("json", guideProposalsRequestSchema),
    async (c) => {
      const proposals = await proposeGuideDetails(
        c.env,
        c.get("supabase"),
        c.req.valid("json")
      );
      return c.json(proposals, 200);
    }
  );
