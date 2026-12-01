import fsiLogo from "../assets/fsi-logo.png";
import festiveLogo from "../assets/fsi-logo-festive.png";

// The Santa-hat logo shows only inside this window, then the normal logo comes
// back by itself. Dates are in Lagos time (UTC+1), written as YYYY-MM-DD, and
// the last day is included. Change them here for next year.
const FESTIVE_FROM = "2026-11-30";
const FESTIVE_UNTIL = "2027-01-05";

function festiveLogoActive(now: Date = new Date()): boolean {
  const start = new Date(`${FESTIVE_FROM}T00:00:00+01:00`).getTime();
  const end = new Date(`${FESTIVE_UNTIL}T23:59:59+01:00`).getTime();
  return now.getTime() >= start && now.getTime() <= end;
}

export default function SiteLogo({ className }: { className?: string }) {
  return (
    <img
      src={festiveLogoActive() ? festiveLogo : fsiLogo}
      alt="FSI Logistics"
      className={className}
    />
  );
}
