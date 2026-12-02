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
    if (options.onlyIfMatch && (!existing || existing.etag !== options.onlyIfMatch)) {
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
  return getStore({ name: "bookings", consistency: "strong" });
}
