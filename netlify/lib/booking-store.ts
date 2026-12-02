// Where "this payment has been booked" records are kept.
//
// On Netlify this is Netlify Blobs with strong consistency, which is what makes
// "book each payment once" reliable. `netlify dev` on a laptop has no strong
// consistency service, so there the records are kept in memory instead. That is
// fine for testing (a restart forgets them) and is never used on a real deploy:
// Netlify sets NETLIFY_DEV only for the local dev server.

import { connectLambda, getStore, type Store } from "@netlify/blobs";

interface MemoryEntry {
  value: unknown;
  etag: string;
}

const memory = new Map<string, MemoryEntry>();
let writeCount = 0;

const localStore = {
  async setJSON(
    key: string,
    value: unknown,
    options: { onlyIfNew?: boolean; onlyIfMatch?: string } = {}
  ) {
    const existing = memory.get(key);
    if (options.onlyIfNew && existing) return { modified: false };
    if (
      options.onlyIfMatch &&
      (!existing || existing.etag !== options.onlyIfMatch)
    ) {
      return { modified: false };
    }
    writeCount += 1;
    const etag = `local-${writeCount}`;
    memory.set(key, { value, etag });
    return { modified: true, etag };
  },
  async getWithMetadata(key: string) {
    const entry = memory.get(key);
    return entry ? { data: entry.value, etag: entry.etag } : null;
  },
};

export function openBookingStore(event: unknown): Store {
  if (process.env.NETLIFY_DEV === "true") {
    console.warn("Using the in-memory booking store (netlify dev only).");
    return localStore as unknown as Store;
  }
  connectLambda(event as Parameters<typeof connectLambda>[0]);

  // Strong consistency needs an "uncached" Blobs URL that Netlify does not pass
  // to every function. Without it a strong read throws, so fall back to the
  // default (eventual) reads. That is safe here: the "book once" guarantee comes
  // from conditional writes (onlyIfNew / onlyIfMatch), which Blobs enforces on
  // the server whatever the read consistency is.
  if (!hasUncachedEdgeUrl(event)) {
    console.warn(
      "Blobs strong consistency is not available here; using default reads."
    );
    return getStore({ name: "bookings" });
  }
  return getStore({ name: "bookings", consistency: "strong" });
}

function hasUncachedEdgeUrl(event: unknown): boolean {
  try {
    const encoded = (event as { blobs?: string }).blobs;
    if (!encoded) return false;
    const context = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
    return Boolean(context?.uncachedEdgeURL);
  } catch {
    return false;
  }
}
