export function passwordProblem(password, confirmation) {
  if (password.length > 72 || new TextEncoder().encode(password).length > 72)
    return "Use a shorter password. The limit is 72 bytes.";
  if ([...password].length < 8) return "Use at least 8 characters.";
  if (password !== confirmation) return "The passwords don’t match.";
}

export function identityProblem(status, action) {
  if (status === 401)
    return action === "signin"
      ? "Check your email and password. New here? Verify your email first."
      : "Your account changed. Sign in again to continue.";
  if (status === 403) return "This account is not active.";
  if (status === 409) {
    if (action === "signup") return "That username is taken. Choose another.";
    if (action === "email") return "Choose a different email address.";
    if (action === "delete")
      return "Some work is still linked to this account. Nothing was deleted.";
    if (action === "reset")
      return "Request a new reset link and choose a password different from your current one.";
    return "Choose a password different from your current one.";
  }
  if (status === 429) return "Too many attempts. Wait a moment and try again.";
  if (status === 503) return "Account changes are unavailable on this server.";
  if (status === 0)
    return "Can’t reach Bluelearn. Check your connection and try again.";
  if (status >= 500)
    return "Couldn’t confirm the result. Check your account and email before trying again.";
  if (["verify", "reset", "confirm-email"].includes(action))
    return "Copy the latest link for this email. If it expired or was already opened, request a new one.";
  if (action === "signup")
    return "Check your username, email, password and agreement to the policies.";
  if (action === "recover" || action === "resend")
    return "Check the email address and try again.";

  return "Check your current password and the details you entered.";
}
