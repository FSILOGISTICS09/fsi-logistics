// Tells Fsi about a problem that needs a human, by email. It posts to a
// Formspree form (the same service the contact form uses), whose submissions
// are emailed to Fsi. Uses ALERT_FORM_URL, or BOOKING_NOTIFICATION_URL if that is
// not set. With neither set, the alert is only logged.
//
// Alerts never block or break a customer's request, and the same alert is sent
// at most once every six hours per running function instance so a busy day does
// not flood Fsi's inbox.

const ALERT_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const lastSent = new Map<string, number>();

export async function sendAlert(key: string, subject: string, details: string) {
  console.warn(`ALERT [${key}] ${subject}: ${details}`);

  // Falls back to the booking notification form, so a paid-but-unbooked alert
  // still reaches Fsi if no separate alert form has been set up.
  const endpoint = process.env.ALERT_FORM_URL || process.env.BOOKING_NOTIFICATION_URL;
  if (!endpoint) return;

  const now = Date.now();
  const previous = lastSent.get(key);
  if (previous && now - previous < ALERT_COOLDOWN_MS) return;
  lastSent.set(key, now);

  try {
    await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      signal: AbortSignal.timeout(3000),
      body: JSON.stringify({ _subject: `FSI site alert: ${subject}`, details }),
    });
  } catch (err) {
    console.error("Alert could not be sent:", err);
  }
}
