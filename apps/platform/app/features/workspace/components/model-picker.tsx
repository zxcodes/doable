import { ModelCatalogSchema, type ModelCatalog } from "@doable/protocol/models";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useId, useState, type ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { PickerEscHint, PickerKeyHints, ResponsivePicker } from "@/components/ui/responsive-picker";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

import { HarnessMark } from "./harness-mark";

const MODEL_DEFAULT = "model_default";

function effortDisplayName(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

type Agent = "claude" | "codex";

const agentNames = { claude: "Claude", codex: "Codex" } satisfies Record<Agent, string>;

async function readModels(agent: Agent) {
  const response = await fetch(`/api/models?agent=${agent}`);
  if (!response.ok) throw new Error(`Could not load ${agentNames[agent]} models.`);
  return ModelCatalogSchema.parse(await response.json());
}

function ModelPickerTrigger({
  agent,
  name,
  effortLabel,
  ...triggerProps
}: Omit<ComponentProps<typeof Button>, "children"> & {
  agent: Agent;
  name: string;
  effortLabel: string | null;
}) {
  return (
    <Button
      {...triggerProps}
      type="button"
      variant="ghost"
      size="sm"
      className="min-w-0 shrink"
      aria-label={`Choose model: ${name}${effortLabel ? `, ${effortLabel} effort` : ""}`}
    >
      <HarnessMark harness={agent} className="size-4" />
      <span className="min-w-0 truncate">{name}</span>
      {effortLabel ? (
        <span className="hidden text-muted-foreground sm:inline">{effortLabel}</span>
      ) : null}
      <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" />
    </Button>
  );
}

function ModelPickerEffort({
  offeredReasoning,
  effortLabelId,
  reasoning,
  onReasoningChange,
}: {
  offeredReasoning: NonNullable<ModelCatalog["models"][number]["reasoning"]>;
  effortLabelId: string;
  reasoning: string | undefined;
  onReasoningChange: (value: string | undefined) => void;
}) {
  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-border p-3">
      <div className="flex items-center justify-between gap-3 px-1.5 text-xs text-muted-foreground">
        <span id={effortLabelId}>Effort</span>
        {offeredReasoning.default ? (
          <span>Model default: {effortDisplayName(offeredReasoning.default)}</span>
        ) : null}
      </div>
      <ToggleGroup
        type="single"
        variant="segmented"
        size="xs"
        className="w-full"
        aria-labelledby={effortLabelId}
        value={reasoning ?? MODEL_DEFAULT}
        onValueChange={(value) => {
          // A single toggle group reports "" when the active segment is pressed again.
          if (!value) return;
          onReasoningChange(value === MODEL_DEFAULT ? undefined : value);
        }}
      >
        <ToggleGroupItem
          value={MODEL_DEFAULT}
          className="flex-1"
          title={
            offeredReasoning.default
              ? `Model default (${effortDisplayName(offeredReasoning.default)})`
              : "Model default"
          }
        >
          Default
        </ToggleGroupItem>
        {offeredReasoning.options.map((option) => (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            className="flex-1"
            title={option.description}
          >
            {effortDisplayName(option.value)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

export function ModelPicker({
  agent = "claude",
  model,
  effort,
  onChange,
}: {
  agent?: Agent;
  model: string;
  effort?: string;
  onChange: (choice: { model: string; effort?: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const effortLabelId = useId();
  const catalog = useQuery({
    queryKey: ["models", agent],
    queryFn: () => readModels(agent),
    staleTime: 300_000,
    enabled: open,
  });
  const models = catalog.data?.models ?? [];
  const selected = models.find((entry) => entry.id === model);
  const listedModels = selected
    ? [selected, ...models.filter((entry) => entry !== selected)]
    : models;
  const name = selected?.name ?? (model === "default" ? "Default" : effortDisplayName(model));
  const effortLabel = effort ? effortDisplayName(effort) : null;
  return (
    <ResponsivePicker
      open={open}
      onOpenChange={setOpen}
      title="Model"
      side="top"
      align="end"
      className="w-[min(22rem,calc(100vw-2rem))]"
      trigger={<ModelPickerTrigger agent={agent} name={name} effortLabel={effortLabel} />}
    >
      <Command variant="palette" aria-label="Models" className="min-h-0 flex-1">
        <CommandInput
          placeholder="Search models"
          aria-label="Search models"
          hint={<PickerEscHint />}
        />
        <CommandList className="max-h-none min-h-0 flex-1 overscroll-contain">
          {catalog.isPending ? (
            <div role="status" aria-label="Loading models" className="flex flex-col gap-3 p-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : catalog.isError && !catalog.data ? (
            <div className="flex flex-col items-start gap-2 p-3 text-ui">
              <p role="alert">Could not load {agentNames[agent]} models.</p>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => void catalog.refetch()}
              >
                Try again
              </Button>
            </div>
          ) : (
            <>
              <CommandEmpty>No matching models</CommandEmpty>
              <CommandGroup>
                {listedModels.map((entry) => (
                  <CommandItem
                    key={entry.id}
                    value={entry.id}
                    keywords={[entry.name, entry.id, entry.description, agentNames[agent]]}
                    data-checked={entry.id === model || undefined}
                    onSelect={() => {
                      if (entry.id !== model) onChange({ model: entry.id });
                    }}
                  >
                    <span aria-hidden="true" className="flex shrink-0">
                      <HarnessMark harness={agent} className="size-4" />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{entry.name}</span>
                      {entry.description && entry.description !== entry.name ? (
                        <span className="line-clamp-2 text-xs font-normal text-muted-foreground">
                          {entry.description}
                        </span>
                      ) : null}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}
        </CommandList>
      </Command>
      {selected?.reasoning ? (
        <ModelPickerEffort
          offeredReasoning={selected.reasoning}
          effortLabelId={effortLabelId}
          reasoning={effort}
          onReasoningChange={(value) => onChange({ model, effort: value })}
        />
      ) : null}
      <PickerKeyHints />
    </ResponsivePicker>
  );
}
