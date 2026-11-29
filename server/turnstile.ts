import type { TokenVerdict } from "./wishes/wishlist.ts";

interface TurnstileResponse {
  success: boolean;
  action?: string;
  hostname?: string;
}

/**
 * Checks a Turnstile token against Cloudflare. Verification failure and an
 * unreachable verifier are different outcomes, so the caller can answer 400
 * or 502.
 */
export async function verifyTurnstile(
  token: string,
  ip: string,
  secret: string,
  expectedHostname: string,
): Promise<TokenVerdict> {
  let result: TurnstileResponse;
  try {
    const response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          secret,
          response: token,
          remoteip: ip,
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    result = (await response.json()) as TurnstileResponse;
  } catch {
    return { ok: false, code: "turnstile_unavailable" };
  }

  return result.success &&
    result.action === "wishlist" &&
    result.hostname === expectedHostname
    ? { ok: true }
    : { ok: false, code: "turnstile_failed" };
}
