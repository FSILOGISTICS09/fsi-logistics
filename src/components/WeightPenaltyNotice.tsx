import { WRONG_WEIGHT_PENALTY_PERCENT, wrongWeightPenalty } from "../data/brand";

function formatNaira(amount: number) {
  return `₦${Math.round(amount).toLocaleString()}`;
}

// The wrong-weight policy, shown right before payment. The customer has to tick
// the box before they can pay, so the penalty is agreed to, not just displayed.
export default function WeightPenaltyNotice({
  amount,
  subject,
  agreed,
  onChange,
}: {
  amount: number;
  subject: "package" | "cargo";
  agreed: boolean;
  onChange: (agreed: boolean) => void;
}) {
  const penalty = wrongWeightPenalty(amount);

  return (
    <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-black/10 bg-black/[0.02] p-4 text-sm leading-relaxed text-ink/75">
      <input
        type="checkbox"
        checked={agreed}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 h-4 w-4 shrink-0 accent-magenta"
      />
      <span>
        <span className="font-semibold text-ink">Please enter the correct weight. </span>
        If the weight is wrong when your {subject} reaches us, your booking will
        be cancelled and refunded less a penalty of {WRONG_WEIGHT_PENALTY_PERCENT}% of the
        amount paid ({formatNaira(penalty)} on this order), and you will need to
        book again with the correct weight. I understand and agree.
      </span>
    </label>
  );
}
