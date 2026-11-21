import { ModelCatalogSchema } from "@doable/protocol/models";
import { AiChipIcon, ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";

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

const MODEL_DEFAULT = "model_default";

function effortDisplayName(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

async function readModels() {
  const response = await fetch("/api/models");
  if (!response.ok) throw new Error("Could not load Claude models.");
  return ModelCatalogSchema.parse(await response.json());
}

export function ModelPicker({
  model,
  effort,
  onChange,
}: {
  model: string;
  effort?: string;
  onChange: (choice: { model: string; effort?: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const effortLabelId = useId();
  const catalog = useQuery({
    queryKey: ["claude-models"],
    queryFn: readModels,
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
      trigger={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-w-0 shrink"
          aria-label={`Choose model: ${name}${effortLabel ? `, ${effortLabel} effort` : ""}`}
        >
          <HugeiconsIcon icon={AiChipIcon} strokeWidth={1.75} data-icon="inline-start" />
          <span className="min-w-0 truncate">{name}</span>
          {effortLabel ? (
            <span className="hidden text-muted-foreground sm:inline">{effortLabel}</span>
          ) : null}
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" />
        </Button>
      }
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
              <p role="alert">Could not load Claude models.</p>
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
                    keywords={[entry.name, entry.description]}
                    data-checked={entry.id === model || undefined}
                    onSelect={() => {
                      if (entry.id !== model) onChange({ model: entry.id });
                    }}
                  >
                    <HugeiconsIcon icon={AiChipIcon} strokeWidth={1.75} />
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
        <div className="flex shrink-0 flex-col gap-2 border-t border-border p-3">
          <span id={effortLabelId} className="px-1.5 text-xs text-muted-foreground">
            Effort
          </span>
          <ToggleGroup
            type="single"
            variant="segmented"
            size="xs"
            className="w-full"
            aria-labelledby={effortLabelId}
            value={effort ?? MODEL_DEFAULT}
            onValueChange={(value) => {
              if (value) onChange({ model, effort: value === MODEL_DEFAULT ? undefined : value });
            }}
          >
            <ToggleGroupItem value={MODEL_DEFAULT} className="flex-1" title="Model default">
              Default
            </ToggleGroupItem>
            {selected.reasoning.options.map((option) => (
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
      ) : null}
      <PickerKeyHints />
    </ResponsivePicker>
  );
}
