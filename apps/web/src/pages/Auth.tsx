import { Button, Input, Label } from "@cadre/ui-web";
import { LoginSurface } from "@cadre/ui-web/directory/login-surface";
import { SignUpForm } from "@cadre/ui-web/directory/signup-form";
import { Eye, EyeOff } from "@cadre/ui-web/jiggicons";
import { clearPreloaderFlag, setPreloaderFlag } from "@cadre/ui-web/preloader";
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { authClient } from "../lib/auth";
import { safeLoginReturn, useAuthCapabilities } from "../lib/auth-capabilities";
import { clearSpaceSelection } from "../lib/rpc";

type AuthMode = "in" | "up" | "forgot";

const fieldClass = "mt-2 h-12 rounded-xl px-4 text-base md:text-base";
const submitClass = "mt-3 h-12 w-full rounded-xl text-base";

export function AuthPage({ mode }: { mode: AuthMode }) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const location = useLocation();
  const capabilities = useAuthCapabilities();
  const [loginParams] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const reset = capabilities;
  const [slow, setSlow] = useState(false);
  const passwordFieldId = mode === "in" ? "current-password" : "new-password";
  const title =
    mode === "in" ? (
      <Trans>Sign in to Cadre</Trans>
    ) : mode === "up" ? (
      <Trans>Create your Cadre</Trans>
    ) : sent ? (
      <Trans>Check your email</Trans>
    ) : (
      <Trans>Reset your password</Trans>
    );

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 10000);
    return () => clearTimeout(timer);
  }, []);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      if (mode === "forgot") {
        if (!reset?.passwordReset || !reset.resetUrl) {
          setError(t`Password recovery is not configured for this server`);
          return;
        }
        const result = await authClient.requestPasswordReset({
          email: email.trim(),
          redirectTo: reset.resetUrl,
        });
        if (result.error) {
          setError(result.error.message ?? t`Could not send reset email`);
          return;
        }
        setSent(true);
        return;
      }
      const result =
        mode === "up"
          ? await authClient.signUp.email({
              email,
              password,
              name: name || email.split("@")[0] || "User",
            })
          : await authClient.signIn.email({ email, password });
      if (result.error) {
        setError(result.error.message ?? t`Could not continue`);
        return;
      }
      clearSpaceSelection();
      // A sign-in (not a sign-up, which goes to onboarding) opens on the preloader.
      if (mode !== "up") setPreloaderFlag();
      navigate(
        mode === "up" ? "/onboarding" : safeLoginReturn(loginParams.get("next")) + location.hash,
      );
    } catch {
      setError(t`Could not reach the server`);
    } finally {
      setPending(false);
    }
  }

  if (capabilities?.provider === "convex-company-os" || capabilities?.provider === "admetos") {
    const admetos = capabilities.provider === "admetos";
    return (
      <AuthFrame
        title={title}
        onSubmit={async (event) => {
          event.preventDefault();
          if (capabilities.webOrigin && capabilities.webOrigin !== window.location.origin) {
            const destination = new URL("/login", capabilities.webOrigin);
            destination.searchParams.set("next", safeLoginReturn(loginParams.get("next")));
            window.location.assign(destination.href);
            return;
          }
          setPending(true);
          setError(null);
          // The sign-in finishes on Cadre's own origin, in this tab.
          setPreloaderFlag();
          try {
            const result = await authClient.signIn.social({
              provider: admetos ? "admetos" : "company-os",
              callbackURL: new URL(safeLoginReturn(loginParams.get("next")), window.location.origin)
                .href,
              errorCallbackURL: new URL("/login?error=oauth", window.location.origin).href,
            });
            if (result.error) {
              clearPreloaderFlag();
              setError(
                admetos
                  ? t`Could not start Admetos sign-in`
                  : t`Could not start Company OS sign-in`,
              );
              setPending(false);
            }
          } catch {
            clearPreloaderFlag();
            setError(
              admetos ? t`Could not start Admetos sign-in` : t`Could not start Company OS sign-in`,
            );
            setPending(false);
          }
        }}
      >
        <Button type="submit" disabled={pending} className={submitClass}>
          {admetos ? (
            pending ? (
              <Trans>Opening Admetos…</Trans>
            ) : (
              <Trans>Continue with Admetos</Trans>
            )
          ) : pending ? (
            <Trans>Opening Company OS…</Trans>
          ) : (
            <Trans>Continue with Company OS</Trans>
          )}
        </Button>
        {error || loginParams.has("error") ? (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {error ??
              (admetos
                ? t`Sign-in was not completed. Check your verified Admetos account and try again.`
                : t`Sign-in was not completed. Check your verified Company OS account and try again.`)}
          </p>
        ) : null}
      </AuthFrame>
    );
  }
  if (!capabilities)
    return (
      <AuthFrame title={title} onSubmit={(event) => event.preventDefault()}>
        <p role="status">
          {slow ? <Trans>Could not reach sign-in. Reconnecting…</Trans> : <Trans>Loading…</Trans>}
        </p>
      </AuthFrame>
    );
  return (
    <AuthFrame onSubmit={mode === "up" ? undefined : submit} title={title}>
      {mode === "up" ? (
        <SignUpForm
          title={null}
          description={null}
          values={{ name, email, password, confirmPassword: "", terms: false }}
          onValuesChange={(next) => {
            setName(next.name);
            setEmail(next.email);
            setPassword(next.password);
          }}
          onSubmit={() => submit()}
          status={pending ? "loading" : error ? "error" : "idle"}
          errorMessage={error ?? undefined}
          confirmPassword={false}
          terms={false}
          strengthMeter={false}
          submitLabel={t`Create account`}
          labels={{
            name: t`Name`,
            email: t`Email`,
            password: t`Password`,
            showPassword: t`Show password`,
            hidePassword: t`Hide password`,
            pending: t`Working…`,
          }}
          validate={(values) => {
            const errors: { email?: string; password?: string } = {};
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email))
              errors.email = t`Enter a valid email address`;
            if (values.password.length < 8) errors.password = t`Use at least 8 characters`;
            return errors;
          }}
          className="max-w-none rounded-none border-0 p-0"
          classNames={{ fields: "gap-2", submit: "h-12 text-base", footer: "mt-3" }}
          footer={
            <>
              <Trans>Already have an account?</Trans>{" "}
              <Link to="/sign-in" className="font-medium text-foreground">
                <Trans>Sign in</Trans>
              </Link>
            </>
          }
        />
      ) : sent ? (
        <div className="w-full text-center">
          <Link to="/sign-in" className="font-medium text-foreground">
            <Trans>Back to sign in</Trans>
          </Link>
        </div>
      ) : (
        <>
          <div className="w-full">
            <Label htmlFor="email" className="text-muted-foreground">
              <Trans>Email</Trans>
            </Label>
            <Input
              id="email"
              name="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t`Your email address`}
              type="email"
              required
              className={fieldClass}
            />
          </div>
          {mode !== "forgot" ? (
            <div className="mt-4 w-full">
              <Label htmlFor={passwordFieldId} className="text-muted-foreground">
                <Trans>Password</Trans>
              </Label>
              <div className="relative">
                <Input
                  id={passwordFieldId}
                  name="password"
                  autoComplete={mode === "in" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t`Password`}
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  className={`${fieldClass} pr-12`}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setShowPassword((shown) => !shown)}
                  aria-label={showPassword ? t`Hide password` : t`Show password`}
                  aria-pressed={showPassword}
                  className="absolute inset-y-0 right-2 my-auto text-muted-foreground"
                >
                  {showPassword ? <EyeOff /> : <Eye />}
                </Button>
              </div>
              {mode === "in" && reset?.passwordReset ? (
                <div className="mt-2 text-right text-sm">
                  <Link to="/forgot-password" className="font-medium text-foreground">
                    <Trans>Forgot password?</Trans>
                  </Link>
                </div>
              ) : null}
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="mt-3 w-full text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button type="submit" size="lg" disabled={pending} className={submitClass}>
            {pending ? (
              <Trans>Working…</Trans>
            ) : mode === "in" ? (
              <Trans>Continue with email</Trans>
            ) : mode === "forgot" ? (
              <Trans>Send reset link</Trans>
            ) : (
              <Trans>Create account</Trans>
            )}
          </Button>
          <p className="mt-8 text-muted-foreground">
            {mode === "in" ? (
              <>
                <Trans>Don’t have an account?</Trans>{" "}
                <Link to="/sign-up" className="font-medium text-foreground">
                  <Trans>Sign up</Trans>
                </Link>
              </>
            ) : (
              <Link to="/sign-in" className="font-medium text-foreground">
                <Trans>Back to sign in</Trans>
              </Link>
            )}
          </p>
        </>
      )}
    </AuthFrame>
  );
}

export function PasswordResetPage() {
  const { t } = useLingui();
  const [params] = useSearchParams();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState<string | null>(
    params.get("error") || !params.get("token") ? t`This reset link is invalid or expired` : null,
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const token = params.get("token");
    if (!token) return;
    if (password !== confirmation) {
      setError(t`Passwords do not match`);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await authClient.resetPassword({ newPassword: password, token });
      if (result.error) {
        setError(result.error.message ?? t`Could not reset password`);
        return;
      }
      setComplete(true);
    } catch {
      setError(t`Could not reach the server`);
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthFrame onSubmit={submit} title={<Trans>Choose a new password</Trans>}>
      {complete ? (
        <div role="status" className="w-full text-center">
          <p className="text-lg">
            <Trans>Password updated</Trans>
          </p>
          <Link to="/sign-in" className="mt-6 inline-block font-medium">
            <Trans>Sign in</Trans>
          </Link>
        </div>
      ) : (
        <>
          <PasswordField
            id="new-password"
            label={t`New password`}
            value={password}
            onChange={setPassword}
          />
          <PasswordField
            id="confirm-password"
            label={t`Confirm password`}
            value={confirmation}
            onChange={setConfirmation}
            className="mt-4"
          />
          {error ? (
            <p role="alert" className="mt-3 w-full text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Button
            type="submit"
            size="lg"
            disabled={pending || !params.get("token")}
            className={submitClass}
          >
            {pending ? <Trans>Working…</Trans> : <Trans>Reset password</Trans>}
          </Button>
          <Link to="/sign-in" className="mt-6 font-medium">
            <Trans>Back to sign in</Trans>
          </Link>
        </>
      )}
    </AuthFrame>
  );
}

function AuthFrame({
  title,
  onSubmit,
  children,
}: {
  title: React.ReactNode;
  onSubmit?: (event: React.FormEvent) => void;
  children: React.ReactNode;
}) {
  const Frame = onSubmit ? "form" : "div";
  return (
    <LoginSurface
      context={
        <div className="max-w-md">
          <p className="text-5xl font-medium leading-tight tracking-tight">
            <Trans>Work, in context.</Trans>
          </p>
          <p className="mt-6 max-w-sm text-lg leading-relaxed text-muted-foreground">
            <Trans>A workspace for your company, its agents, and the work you do together.</Trans>
          </p>
        </div>
      }
    >
      <Frame onSubmit={onSubmit} className="flex w-full max-w-[460px] flex-col items-center">
        <img
          src="/brand/cadre-icon.svg"
          alt="Cadre"
          width={74}
          height={74}
          className="cadre-mark"
        />
        <h1 aria-live="polite" className="mb-9 mt-7 text-3xl font-medium tracking-tight">
          {title}
        </h1>
        {children}
      </Frame>
    </LoginSurface>
  );
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  className = "",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <div className={`w-full ${className}`}>
      <Label htmlFor={id} className="text-muted-foreground">
        {label}
      </Label>
      <Input
        id={id}
        name={id}
        autoComplete="new-password"
        type="password"
        required
        minLength={8}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={fieldClass}
      />
    </div>
  );
}
