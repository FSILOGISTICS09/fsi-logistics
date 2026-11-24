// Shared helpers for the functions that talk to Terminal Africa.
//
// Lives outside netlify/functions on purpose: every top-level file in that
// folder becomes its own public endpoint, and this one shouldn't be.

export const TERMINAL_V1_BASE =
  process.env.TERMINAL_API_BASE || "https://api.terminal.africa/v1";

// Netlify stops a function after about 10 seconds, so a slow Terminal call
// should fail cleanly rather than leave the customer waiting on a hung page.
const REQUEST_TIMEOUT_MS = 8000;

export function terminalFetch(
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

export function isTimeoutError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  );
}

// Terminal's error messages can mention Fsi's wallet balance, account or key
// (for example "Insufficient balance"). Customers must never see those, so
// anything that looks account-related, and every server-side or auth
// failure, becomes the generic fallback. The full message is still logged.
const SENSITIVE_MESSAGE =
  /balance|wallet|fund|credit|insufficient|api key|secret|unauthori[sz]ed|forbidden|permission|account|subscription/i;

export function publicTerminalError(
  status: number,
  message: unknown,
  fallback: string
): string {
  if (status >= 500 || status === 401 || status === 403) return fallback;
  if (typeof message !== "string" || !message.trim()) return fallback;
  if (SENSITIVE_MESSAGE.test(message)) return fallback;
  return message;
}

export function jsonResponse(statusCode: number, body: unknown) {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Trimmed string, or undefined if it isn't a string or is too long.
export function cleanText(value: unknown, maxLength = 120): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= maxLength ? trimmed : undefined;
}
