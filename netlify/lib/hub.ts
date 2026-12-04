// The email on Fsi's hub address: the Paystack payer email and the sender email
// Terminal sends booking emails to. It is Fsi's own by default. For testing with
// your own Terminal and Paystack accounts, set HUB_EMAIL in Netlify to your own
// address so the emails come to you instead

import { HUB_ADDRESS } from "../../src/data/brand";
import { EMAIL_PATTERN } from "./terminal";

export function hubEmail(): string {
  const override = (process.env.HUB_EMAIL ?? "").trim();
  return override && EMAIL_PATTERN.test(override)
    ? override
    : HUB_ADDRESS.email;
}
