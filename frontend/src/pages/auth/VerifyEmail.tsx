import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { verifyEmail } from "@/api/auth";
import { getApiErrorMessage } from "@/lib/errors";
import { AuthLayout } from "./AuthLayout";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/misc";

export function VerifyEmailPage() {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const stateData = location.state as { token?: string; pendingEmail?: string } | null;
  const token = new URLSearchParams(location.hash.slice(1)).get("token") ?? searchParams.get("token") ?? stateData?.token;
  const pendingEmail = stateData?.pendingEmail;
  const [status, setStatus] = useState<"verifying" | "verified" | "pending" | "error">(
    token ? "verifying" : pendingEmail ? "pending" : "error",
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      if (pendingEmail) {
        setStatus("pending");
      } else {
        setStatus("error");
        setError("No verification token found. Open the link from your verification email or request a new one from your account page.");
      }
      return;
    }
    let cancelled = false;
    verifyEmail(token)
      .then(() => {
        if (!cancelled) setStatus("verified");
      })
      .catch((e) => {
        if (!cancelled) {
          setStatus("error");
          setError(getApiErrorMessage(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, pendingEmail]);

  return (
    <AuthLayout>
      <h1 className="text-center font-display text-2xl">Email verification</h1>
      <div className="mt-8 space-y-5">
        {status === "verifying" && <p className="text-center text-sm text-stone-500">Verifying your email…</p>}
        {status === "pending" && (
          <>
            <Notice tone="info">
              We sent a verification link to <span className="font-medium text-ink">{pendingEmail}</span>. Please check your inbox and open the link to verify your account.
            </Notice>
            <Button fullWidth size="lg" onClick={() => navigate("/account")}>
              Continue to account
            </Button>
          </>
        )}
        {status === "verified" && (
          <>
            <Notice tone="success">Email verified — welcome in.</Notice>
            <Button fullWidth size="lg" onClick={() => navigate("/account")}>
              Continue to account
            </Button>
          </>
        )}
        {status === "error" && (
          <>
            <Notice tone="error">{error}</Notice>
            <Button fullWidth size="lg" variant="outline" onClick={() => navigate("/")}>
              Back to storefront
            </Button>
          </>
        )}
        <p className="text-center text-xs text-stone-400">
          Didn't get a link?{" "}
          <Link to="/account" className="underline underline-offset-2">
            Resend from your account page
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
}
