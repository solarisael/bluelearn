// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isRedirect } from "@tanstack/react-router";
import type { ParsedLocation } from "@tanstack/react-router";
import { requireSession, resendVerification, signIn, signUp } from "@/lib/auth";
import { Route as LoginRoute } from "@/routes/login";
import { Route as RegisterRoute } from "@/routes/register";
import { Route as VerifyEmailRoute } from "@/routes/verify-email";

vi.hoisted(() => {
  // The real Supabase client builds its URLs from these when the module loads.
  vi.stubEnv("VITE_SUPABASE_URL", "http://auth.test");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "publishable-key");
});

type AuthRequest = { path: string; redirectTo: string | null };

const authRequests: Array<AuthRequest> = [];

const user = {
  id: "door-return-user",
  aud: "authenticated",
  email: "door-return@example.test",
};

// Stands in for Supabase Auth on the wire, so the real client sends what it
// would send to the server.
const fakeAuthServer = (input: RequestInfo | URL) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  authRequests.push({
    path: url.pathname,
    redirectTo: url.searchParams.get("redirect_to"),
  });

  if (url.pathname === "/auth/v1/token") {
    return Promise.resolve(
      Response.json({
        access_token: "door-access-token",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: "door-refresh-token",
        user,
      })
    );
  }

  return Promise.resolve(Response.json(user));
};

const returnAddressOn = (
  route: { options: { validateSearch?: unknown } },
  redirect: unknown
) => {
  const validate = route.options.validateSearch as (
    search: Record<string, unknown>
  ) => { redirect?: string };

  return validate({ redirect }).redirect;
};

const emailLink = (path: string) => {
  const request = authRequests.find((r) => r.path === path);

  return new URL(request?.redirectTo ?? "");
};

beforeEach(() => {
  localStorage.clear();
  authRequests.length = 0;
  vi.stubGlobal("fetch", fakeAuthServer);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each([
  ["login", LoginRoute],
  ["register", RegisterRoute],
  ["verify-email", VerifyEmailRoute],
] as const)("The %s page", (_page, route) => {
  it.each([
    "//evil.example",
    "/\\evil.example",
    "https://evil.example",
    "javascript:alert(1)",
    "JavaScript:alert(document.cookie)",
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r/evil.example",
    42,
  ])("ignores %j as a return address", (redirect) => {
    expect(returnAddressOn(route, redirect)).toBeUndefined();
  });

  it("keeps a path on this site as the return address", () => {
    expect(returnAddressOn(route, "/contribute?x=1")).toBe("/contribute?x=1");
  });
});

describe("The verify-email page", () => {
  it("still reads the address and whether a link was just sent", () => {
    const validate = VerifyEmailRoute.options.validateSearch as (
      search: Record<string, unknown>
    ) => unknown;

    expect(
      validate({ email: "door-return@example.test", sent: true, redirect: "/" })
    ).toEqual({ email: "door-return@example.test", sent: true, redirect: "/" });
  });
});

describe("A guarded page", () => {
  const location = {
    pathname: "/settings/account",
    searchStr: "?tab=email",
  } as ParsedLocation;

  it("sends a person with no session to sign in, with the page to return to", async () => {
    const thrown: unknown = await requireSession({ location }).catch(
      (e: unknown) => e
    );

    expect(isRedirect(thrown)).toBe(true);
    expect(isRedirect(thrown) && thrown.options).toMatchObject({
      to: "/login",
      search: { redirect: "/settings/account?tab=email" },
    });
  });

  it("lets a signed-in person through", async () => {
    await signIn("door-return@example.test", "password123");

    await expect(requireSession({ location })).resolves.toBeUndefined();
  });
});

describe("The email link", () => {
  it("brings a new account back to the page it came from", async () => {
    await signUp(
      "door-return@example.test",
      "password123",
      "door-return",
      "/contribute?step=preview-guide"
    );
    await resendVerification(
      "door-return@example.test",
      "/contribute?step=preview-guide"
    );

    for (const path of ["/auth/v1/signup", "/auth/v1/resend"]) {
      const link = emailLink(path);
      expect(link.origin + link.pathname).toBe(
        `${window.location.origin}/login`
      );
      expect(link.searchParams.get("redirect")).toBe(
        "/contribute?step=preview-guide"
      );
    }
  });

  it("lands on the sign-in page alone when there is nowhere to return to", async () => {
    await signUp("door-return@example.test", "password123", "door-return");
    await resendVerification("door-return@example.test");

    expect(authRequests.map((r) => r.redirectTo)).toEqual([
      `${window.location.origin}/login`,
      `${window.location.origin}/login`,
    ]);
  });
});
