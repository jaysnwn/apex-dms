"use client";

import { Input, cn } from "@/components/ui";
import { RETURN_CONDITIONS, type ReturnCondition } from "@/lib/returns";

export type ConditionValue = { condition: ReturnCondition | null; problem: string };
export const NO_CONDITION: ConditionValue = { condition: null, problem: "" };

// What is still missing before this item can be saved, in words; null when complete.
export function conditionMissing(v: ConditionValue): string | null {
  if (!v.condition) return "choose its condition";
  if (v.condition === "defective" && !v.problem.trim()) return "write what is wrong with it";
  return null;
}

// Good / Damaged / Has a problem, and what is wrong. Nothing is chosen beforehand:
// the answer decides whether the item can be sold again.
export function ConditionPicker({ name, value, onChange }: { name: string; value: ConditionValue; onChange: (v: ConditionValue) => void }) {
  const help = RETURN_CONDITIONS.find((c) => c.key === value.condition)?.help;
  return (
    <div>
      <div role="group" aria-label={`Condition of ${name}`} className="grid grid-cols-3 gap-2">
        {RETURN_CONDITIONS.map((c) => (
          <button key={c.key} type="button" aria-pressed={value.condition === c.key} onClick={() => onChange({ ...value, condition: c.key })}
            className={cn("rounded-lg border px-2 py-2 text-sm font-medium",
              value.condition === c.key ? "border-primary bg-primary-soft text-primary-text" : "border-slate-300 bg-surface hover:border-slate-400")}>
            {c.label}
          </button>
        ))}
      </div>
      {help && <p className="mt-1.5 text-xs text-slate-500">{help}</p>}
      {(value.condition === "damaged" || value.condition === "defective") && (
        <Input className="mt-2" value={value.problem} maxLength={200} onChange={(e) => onChange({ ...value, problem: e.target.value })}
          aria-label={`What is wrong with ${name}`}
          placeholder={value.condition === "damaged" ? "What is damaged? (optional), e.g. wire cut" : "What is wrong? e.g. left side has no sound"} />
      )}
    </div>
  );
}
