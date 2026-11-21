import { CheckmarkCircle02Icon, CircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { Item, ItemContent, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";

import type { TranscriptPlan } from "../transcript-plan";

const stepLabel = {
  pending: "Pending",
  in_progress: "In progress",
  completed: "Completed",
} satisfies Record<TranscriptPlan["steps"][number]["status"], string>;

/**
 * The turn's plan as one checklist: it sits where the first update arrived and is replaced in
 * full by each later one. Display only; nothing waits on it.
 */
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
      <ItemGroup variant="surface">
        {plan.steps.map((step) => (
          <Item key={step.id} size="xs" role="listitem">
            <ItemMedia>
              {step.status === "in_progress" ? (
                <Spinner aria-label={stepLabel[step.status]} />
              ) : (
                <HugeiconsIcon
                  icon={step.status === "completed" ? CheckmarkCircle02Icon : CircleIcon}
                  strokeWidth={1.75}
                  className={step.status === "completed" ? "text-success" : "text-faint-foreground"}
                  aria-label={stepLabel[step.status]}
                />
              )}
            </ItemMedia>
            <ItemContent>
              <ItemTitle>{step.text}</ItemTitle>
            </ItemContent>
          </Item>
        ))}
      </ItemGroup>
    </section>
  );
}
