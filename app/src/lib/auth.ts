import { redirect } from "@tanstack/react-router";

import { supabase } from "./supabase";
import { clearAllStoredDrafts } from "./contributionStorage";
import type { ParsedLocation } from "@tanstack/react-router";
import type { Session } from "@supabase/supabase-js";

export type RedirectSearch = { redirect?: string };

// The page to go back to after signing in. Only a path on this site counts:
// "//host" and "/\host" lead off it, and browsers drop tabs and line breaks
// from an address before reading it.
export function validateRedirectSearch(
  search: Record<string, unknown>
): RedirectSearch {
  const to = search.redirect;
  const onSite =
    typeof to === "string" && /^\/(?![/\\])/.test(to) && !/[\t\n\r]/.test(to);

  return { redirect: onSite ? to : undefined };
}

// Email links land on the sign-in page, which sends a signed-in person on to
// the return address.
function loginUrl(returnTo?: string) {
  const url = new URL("/login", window.location.origin);
  if (returnTo) url.searchParams.set("redirect", returnTo);

  return url.href;
}

export async function signIn(email: string, password: string) {
  return supabase.auth.signInWithPassword({ email, password });
}

export async function signUp(
  email: string,
  password: string,
  username: string,
  returnTo?: string
) {
  // username rides along as user metadata; the handle_new_user trigger reads it
  // to seed the profile row.
  return supabase.auth.signUp({
    email,
    password,
    options: {
      data: { username },
      emailRedirectTo: loginUrl(returnTo),
    },
  });
}

export async function resendVerification(email: string, returnTo?: string) {
  return supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: loginUrl(returnTo) },
  });
}

export async function signOut() {
  clearAllStoredDrafts();
  return supabase.auth.signOut();
}

export async function requestPasswordReset(email: string) {
  return supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/reset-password`,
  });
}

export async function updatePassword(password: string) {
  return supabase.auth.updateUser({ password });
}

// Sends verification email to old and new email.
export async function updateEmail(email: string) {
  return supabase.auth.updateUser(
    { email },
    { emailRedirectTo: `${window.location.origin}/settings/account` }
  );
}

export async function getSession() {
  return supabase.auth.getSession();
}

// Redirect to login on authenticated-user only pages, with this page as the
// return address. Only works on ssr: false routes, since the session lives in
// the browser.
export async function requireSession({
  location,
}: {
  location: ParsedLocation;
}) {
  if (typeof window === "undefined") return;

  const { data } = await getSession();
  if (!data.session)
    throw redirect({
      to: "/login",
      search: { redirect: location.pathname + location.searchStr },
    });
}

export function onAuthStateChange(
  callback: (event: string, session: Session | null) => void
) {
  return supabase.auth.onAuthStateChange(callback);
}
