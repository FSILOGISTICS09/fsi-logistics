import { parsePhoneNumberFromString } from "libphonenumber-js/min";

// Terminal validates that a phone number matches the country of its address,
// so numbers must be sent in international (E.164-style) format: "+2348012345678",
// not "0801 234 5678" or "+1(555)839-2047".

// Dial codes for the countries the booking form supports.
const DIAL_CODES: Record<string, string> = {
  NG: "234",
  US: "1",
  CA: "1",
  GB: "44",
};

export function toInternationalPhone(
  rawPhone: string,
  countryCode: string
): string {
  const trimmed = rawPhone.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return "";

  // Already international: "+..." or "00..."
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;

  const dialCode = DIAL_CODES[countryCode];
  if (!dialCode) return `+${digits}`;

  // Already begins with the country code, e.g. "2348012345678"
  if (digits.startsWith(dialCode) && digits.length > 10) return `+${digits}`;

  // Local format with a leading zero, e.g. "08012345678"
  const withoutTrunkZero = digits.startsWith("0") ? digits.slice(1) : digits;
  return `+${dialCode}${withoutTrunkZero}`;
}

const COUNTRY_NAMES: Record<string, string> = {
  NG: "Nigerian",
  US: "United States",
  CA: "Canadian",
  GB: "United Kingdom",
};

/**
 * A plain-English problem with a phone number for a country, or null if it
 * looks fine. Terminal rejects a number that isn't valid for the address's
 * country with a vague message, so we catch it first and say what's wrong.
 */
export function phoneProblem(
  rawPhone: string,
  countryCode: string
): string | null {
  const dialCode = DIAL_CODES[countryCode];
  if (!dialCode) return null; // no rule for this country

  const parsed = parsePhoneNumberFromString(
    toInternationalPhone(rawPhone, countryCode)
  );
  const name = COUNTRY_NAMES[countryCode];

  if (!parsed || parsed.countryCallingCode !== dialCode) {
    return `That phone number doesn't match a ${name} number. Start with +${dialCode}, or the local format.`;
  }
  if (!parsed.isValid()) {
    return `That ${name} phone number looks incomplete or has a wrong digit. Please check it and try again.`;
  }
  return null;
}
