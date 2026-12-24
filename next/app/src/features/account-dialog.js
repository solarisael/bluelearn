import { navigate } from "astro:transitions/client";
import {
  publicRequest,
  refreshAccount,
  signIn,
  watchAccount,
} from "../data/account.js";
import { setNotice } from "../primitives/notice.js";
import { identityProblem, passwordProblem } from "./identity.js";

let resolveSignIn;

export function openSignIn() {
  // One login can resume only the action that opened it.
  if (resolveSignIn) return Promise.resolve(null);

  return new Promise((resolve) => {
    resolveSignIn = resolve;
    document.getElementById("sign-in").showModal();
  });
}

export function mountAccountDialog(dialog) {
  const form = dialog.querySelector("form");
  const fields = form.querySelector("fieldset");
  const { email, username, password, confirm, accepted_policies, link } =
    form.elements;
  const title = form.querySelector("h2");
  const description = form.querySelector("#sign-in-description");
  const submit = form.querySelector('[type="submit"]');
  const notice = form.querySelector(".notice");
  const screens = {
    signin: [title.textContent, description.textContent, "Sign in"],
    signup: [
      "Create account",
      "Your username is public. Choose a password with at least 8 characters.",
      "Create account",
    ],
    verify: [
      "Verify email",
      "Copy the verification link from your email without opening it. Paste it below.",
      "Verify email",
    ],
    recover: [
      "Forgot password?",
      "Enter your account email to request a password reset link.",
      "Send reset link",
    ],
    reset: [
      "Reset password",
      "Copy the reset link from your email without opening it. Choose at least 8 characters. This signs you out on all devices.",
      "Reset password",
    ],
  };
  let screen = "signin";
  let pending;
  let welcome;

  function show(next, message = "") {
    const saved = email.value;
    form.reset();
    email.value = saved;
    screen = next;
    [title.textContent, description.textContent, submit.textContent] =
      screens[screen];
    for (const node of form.querySelectorAll("[data-screens]")) {
      node.hidden = !node.dataset.screens.split(" ").includes(screen);
      const input = node.querySelector("input");

      if (input) input.disabled = node.hidden;
    }
    email.autocomplete = next === "signin" ? "username" : "email";
    password.autocomplete =
      next === "signin" ? "current-password" : "new-password";
    form.querySelector("[data-link-label]").textContent =
      next === "verify" ? "Verification link" : "Reset link";
    form.querySelector("[data-password-label]").textContent =
      next === "reset" ? "New password" : "Password";
    setNotice(notice, message, "success");
    dialog.scrollTop = 0;

    if (dialog.open) form.querySelector("input:enabled:invalid")?.focus();
  }

  function finish(user) {
    if (!resolveSignIn) return;

    dialog.close();
    email.value = "";
    welcome = undefined;
    show("signin");
    resolveSignIn(user);
    resolveSignIn = undefined;
  }

  const cancel = () => finish(null);
  for (const button of form.querySelectorAll("[data-close]"))
    button.onclick = cancel;
  for (const button of form.querySelectorAll("[data-switch]"))
    button.onclick = () => show(button.dataset.switch);

  dialog.oncancel = cancel;
  dialog.onclick = (event) => {
    if (event.target === dialog) cancel();
  };
  dialog.onkeydown = (event) => event.stopPropagation();
  document.addEventListener("astro:before-swap", cancel);
  window.addEventListener("pagehide", cancel);

  // Another tab signing in is not consent to resume this tab’s action.
  watchAccount((user) => {
    if (user && (pending !== resolveSignIn || screen !== "signin")) cancel();
  });

  form.onsubmit = async (event) => {
    event.preventDefault();

    if (pending || !resolveSignIn || !email.reportValidity()) return;

    const action = event.submitter?.value || screen;
    const body = { email: email.value.trim() };

    if (action === "signup" || action === "reset") {
      const problem = passwordProblem(password.value, confirm.value);

      if (problem) {
        setNotice(notice, problem, "error");
        confirm.focus();
        return;
      }
      body.password = password.value;
    }
    if (action === "signup") {
      body.username = username.value;
      body.accepted_policies = accepted_policies.checked;
    }
    if (action === "verify" || action === "reset")
      body.link = link.value.trim();

    pending = resolveSignIn;
    fields.disabled = true;
    submit.textContent = action === "signin" ? "Signing in…" : "Please wait…";
    setNotice(notice, "");

    try {
      if (action === "signin") {
        const user = await signIn(body.email, password.value);

        if (pending !== resolveSignIn) return;
        if (welcome === body.email) {
          finish(null);
          navigate("/settings/?welcome=1");
        } else finish(user);
        return;
      }

      await publicRequest(`/identity/${action}`, { method: "POST", body });

      if (action === "reset") await refreshAccount();
      if (pending !== resolveSignIn) return;

      fields.disabled = false;
      if (action === "signup" || action === "resend")
        show(
          "verify",
          "Check your inbox. If you already verified this email, sign in instead.",
        );
      if (action === "recover")
        show(
          "reset",
          "If this email has an account, a reset link is on its way.",
        );
      if (action === "verify") {
        welcome = body.email;
        show(
          "signin",
          "Email verified. Sign in to finish your profile in Settings.",
        );
      }
      if (action === "reset")
        show("signin", "Password changed. Sign in with your new password.");
    } catch (error) {
      if (pending !== resolveSignIn) return;

      setNotice(notice, identityProblem(error.status, action), "error");
      password.value = confirm.value = "";
    } finally {
      pending = undefined;
      fields.disabled = false;
      submit.textContent = screens[screen][2];
    }

    if (dialog.open && notice.dataset.tone === "error") {
      form.querySelector("input:enabled:invalid")?.focus();
      notice.scrollIntoView({ block: "nearest" });
    }
  };
}
