import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { ShieldAlert } from "lucide-react";

// Fsi's wording, shown every time the booking page opens. The customer has to
// acknowledge it before they can book.
const NOTICE_POINTS = [
  "Ensure your package dimensions are accurate to avoid a void booking.",
  "Each parcel is charged on the higher of its actual and volumetric weight. Every parcel's actual weight is higher, so box size doesn't add to the charge.",
  "False item valuation breaches our ethics code.",
  "Accurately declare your contents.",
  "Avoid prohibited, restricted or illegal items among your contents.",
];

export default function ShipmentNoticeModal({ onAccept }: { onAccept: () => void }) {
  const acceptButton = useRef<HTMLButtonElement>(null);

  // Keep the page behind from scrolling and put focus on the button, so the
  // keyboard (and screen readers) land inside the dialog.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    acceptButton.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 px-4 py-6">
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shipment-notice-title"
        initial={{ opacity: 0, y: 24, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.25 }}
        className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-7 shadow-2xl sm:p-8"
      >
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-magenta/10 text-magenta">
            <ShieldAlert className="h-5 w-5" />
          </span>
          <h2 id="shipment-notice-title" className="font-display text-xl font-bold">
            Before you book
          </h2>
        </div>

        <ul className="mt-6 space-y-3.5">
          {NOTICE_POINTS.map((point) => (
            <li key={point} className="flex gap-3 text-sm leading-relaxed text-ink/70">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-magenta" />
              <span>{point}</span>
            </li>
          ))}
        </ul>

        <button
          ref={acceptButton}
          type="button"
          onClick={onAccept}
          className="mt-8 w-full rounded-full bg-magenta px-6 py-3.5 text-sm font-semibold text-white transition-transform hover:scale-[1.01]"
        >
          I understand, continue
        </button>
      </motion.div>
    </div>
  );
}
