import { useState } from "react";
import { Minus, Plus } from "lucide-react";

interface WeightInputProps {
  value: number;
  onChange: (weightKg: number) => void;
  min?: number;
  max?: number;
  step?: number;
}

const QUICK_WEIGHTS_KG = [1, 2, 5, 10, 20];

function roundToStep(weightKg: number, step: number) {
  return Math.round(weightKg / step) * step;
}

// A stepper the customer can also type into, so half-kilos like 2.5kg work.
// The text box keeps its own draft while typing (so "2." doesn't snap away)
// and only commits a clean, in-range number when they leave it.
export default function WeightInput({
  value,
  onChange,
  min = 0.5,
  max = 100,
  step = 0.5,
}: WeightInputProps) {
  const [draft, setDraft] = useState<string | null>(null);

  function commit(weightKg: number) {
    const clamped = Math.min(max, Math.max(min, roundToStep(weightKg, step)));
    onChange(clamped);
    setDraft(null);
  }

  function commitDraft() {
    if (draft === null) return;
    const parsed = Number(draft);
    if (Number.isFinite(parsed) && draft.trim() !== "") commit(parsed);
    else setDraft(null);
  }

  return (
    <div>
      <div className="flex items-stretch overflow-hidden rounded-xl border border-black/12 bg-black/[0.02] focus-within:border-magenta">
        <button
          type="button"
          onClick={() => commit(value - step)}
          disabled={value <= min}
          aria-label="Decrease weight"
          className="flex w-12 items-center justify-center text-ink/60 transition-colors hover:bg-black/[0.05] disabled:opacity-30"
        >
          <Minus className="h-4 w-4" />
        </button>
        <div className="flex flex-1 items-center justify-center gap-1.5 px-2">
          <input
            type="text"
            inputMode="decimal"
            value={draft ?? String(value)}
            onChange={(event) =>
              setDraft(event.target.value.replace(/[^0-9.]/g, ""))
            }
            onBlur={commitDraft}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitDraft();
              }
            }}
            aria-label="Package weight in kilograms"
            className="w-16 bg-transparent py-3 text-center font-display text-lg font-semibold text-ink outline-none"
          />
          <span className="text-sm text-ink/50">kg</span>
        </div>
        <button
          type="button"
          onClick={() => commit(value + step)}
          disabled={value >= max}
          aria-label="Increase weight"
          className="flex w-12 items-center justify-center text-ink/60 transition-colors hover:bg-black/[0.05] disabled:opacity-30"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-2 flex flex-wrap gap-2">
        {QUICK_WEIGHTS_KG.filter((weightKg) => weightKg <= max).map((weightKg) => (
          <button
            key={weightKg}
            type="button"
            onClick={() => commit(weightKg)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
              value === weightKg
                ? "border-magenta bg-magenta/5 text-magenta"
                : "border-black/10 text-ink/55 hover:border-black/20"
            }`}
          >
            {weightKg}kg
          </button>
        ))}
      </div>
    </div>
  );
}
