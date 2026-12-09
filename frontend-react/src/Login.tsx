import { useRef, useState } from "react";
import { useAuth } from "./auth";

/** The server's wording, in plain words for a learner. */
function plain(message: string, mode: "login" | "signup"): string {
  // the wrong-password reply ("Invalid email or password") first: it also contains "valid email"
  if (/invalid email or password|invalid credentials|incorrect|not authenticated/i.test(message))
    return "That email and password don't match an account. Check them, or sign up if you're new.";
  if (/valid email/i.test(message)) {
    // keep the checker's own reason (no @, a reserved domain, a typo in it ...)
    const why = message.split(":").slice(1).join(":").trim();
    return `That email address can't be used${why ? `: ${why}` : "."} Use the email you signed up with.`;
  }
  if (/already (registered|exists)/i.test(message)) return "There is already an account with that email. Log in instead.";
  if (/at least 6|too short|min_length/i.test(message)) return "The password needs at least 6 characters.";
  return mode === "login" ? `Couldn't log in: ${message}` : `Couldn't sign up: ${message}`;
}

export default function Login({ onDone }: { onDone: () => void }) {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [emailError, setEmailError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setEmailError("");
    // Say what's wrong beside the field before asking the server: a name in
    // the email box is the usual slip, and the server's reply is technical.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setEmailError(email.includes("@")
        ? "That email address looks incomplete, for example name@example.com."
        : "Enter your email address, for example name@example.com. A name won't work here.");
      emailRef.current?.focus();
      return;
    }
    setSubmitting(true);
    try {
      if (mode === "login") await login(email.trim(), password);
      else await register(email.trim(), password, name);
      onDone();
    } catch (err) {
      setError(plain((err as Error).message, mode));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="lesson">
      <div className="lesson-bar">
        <strong style={{ flex: 1 }}>{mode === "login" ? "Log in" : "Create an account"}</strong>
      </div>
      <div className="lesson-body" style={{ maxWidth: 460 }}>
        <p className="dsub">
          Optional — every tab works fine without an account.{" "}
          {mode === "login"
            ? "Log in and your lessons and conversations will be saved to your account instead of staying anonymous."
            : "Sign up and your lessons and conversations will be saved to your account instead of staying anonymous."}
        </p>

        <form className="set-group login-form" onSubmit={(e) => void submit(e)} noValidate>
          <label className="set-row" htmlFor="login-email">
            <span>Email</span>
            <input
              id="login-email"
              ref={emailRef}
              type="email"
              inputMode="email"
              value={email}
              onChange={(e) => { setEmail(e.target.value); setEmailError(""); }}
              autoComplete="email"
              placeholder="name@example.com"
              aria-invalid={!!emailError}
              aria-describedby={emailError ? "login-email-error" : undefined}
              required
            />
          </label>
          {emailError && <p id="login-email-error" className="login-field-error" role="alert">{emailError}</p>}
          {mode === "signup" && (
            <label className="set-row" htmlFor="login-name">
              <span>Name (optional)</span>
              <input id="login-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </label>
          )}
          <label className="set-row" htmlFor="login-password">
            <span>Password</span>
            <input
              id="login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              aria-describedby={mode === "signup" ? "login-password-hint" : undefined}
              required
            />
          </label>
          {mode === "signup" && <div id="login-password-hint" className="set-hint">At least 6 characters.</div>}
          {error && <p className="login-error" role="alert">{error}</p>}
          <div className="set-actions">
            <button type="submit" className="send" disabled={submitting || !email.trim() || !password}>
              {submitting ? "Please wait…" : mode === "login" ? "Log in" : "Sign up"}
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => { setError(""); setEmailError(""); setMode(mode === "login" ? "signup" : "login"); }}
            >
              {mode === "login" ? "Need an account? Sign up" : "Have an account? Log in"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
