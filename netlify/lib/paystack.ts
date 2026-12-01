// Server-side Paystack calls. The secret key never leaves the server.

const PAYSTACK_BASE = "https://api.paystack.co";

export function paystackSecretKey(): string | null {
  const key = process.env.PAYSTACK_SECRET_KEY;
  return key && /^sk_(test|live)_/.test(key) ? key : null;
}

export async function paystackFetch(
  path: string,
  secretKey: string,
  init: RequestInit = {}
): Promise<Response> {
  return fetch(`${PAYSTACK_BASE}${path}`, {
    ...init,
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

export interface PaystackTransaction {
  status: string;
  reference: string;
  // In kobo (naira × 100).
  amount: number;
  currency: string;
  metadata: Record<string, unknown> | null;
}

/**
 * Asks Paystack itself what happened to a payment. Returns null if Paystack
 * has no such transaction. Never trust the browser's or a webhook's word that
 * a payment succeeded: always check here.
 */
export async function verifyTransaction(
  reference: string,
  secretKey: string
): Promise<PaystackTransaction | null> {
  const response = await paystackFetch(
    `/transaction/verify/${encodeURIComponent(reference)}`,
    secretKey
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Paystack verify failed with status ${response.status}`);
  }

  const body = await response.json();
  const data = body?.data;
  if (!data || typeof data.status !== "string") return null;

  return {
    status: data.status,
    reference: String(data.reference ?? reference),
    amount: Number(data.amount),
    currency: String(data.currency ?? ""),
    metadata:
      data.metadata && typeof data.metadata === "object" ? data.metadata : null,
  };
}
