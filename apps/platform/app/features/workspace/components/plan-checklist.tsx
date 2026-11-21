import { CheckmarkCircle02Icon, CircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { Spinner } from "@/components/ui/spinner";

import type { TranscriptPlan } from "../transcript-plan";

const stepLabel = { pending: "Pending", in_progress: "In progress", completed: "Completed" };

export function PlanChecklist({ plan }: { plan: TranscriptPlan }) {
  const done = plan.steps.filter((step) => step.status === "completed").length;
  return (
    <section
      aria-label={`Plan, ${done} of ${plan.steps.length} done`}
      className="flex flex-col gap-2"
    >
      <h3 className="flex items-center gap-2 text-sm font-medium">
        Plan
        <span className="text-xs font-normal text-muted-foreground tabular-nums">
          {done} of {plan.steps.length}
        </span>
      </h3>
      <ul className="flex flex-col gap-1 rounded-control bg-card p-2 shadow-panel">
        {plan.steps.map((step) => (
          <li key={step.id} className="flex min-h-7 items-center gap-2 px-1 text-ui">
            {step.status === "in_progress" ? (
              <Spinner aria-label={stepLabel[step.status]} />
            ) : (
              <HugeiconsIcon
                icon={step.status === "completed" ? CheckmarkCircle02Icon : CircleIcon}
                strokeWidth={1.75}
                className={
                  step.status === "completed"
                    ? "size-4 shrink-0 text-success"
                    : "size-4 shrink-0 text-faint"
                }
                aria-label={stepLabel[step.status]}
              />
            )}
            <span className="min-w-0 wrap-anywhere">{step.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
