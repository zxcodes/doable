import type { ModelCatalog } from "@doable/protocol/models";
import { ArrowDown01Icon, Settings02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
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
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { codexConnectionQueryOptions } from "@/features/connections/codex-connection";
import { ConnectionsDialog } from "@/features/connections/connections-dialog";

import { effortDisplayName, modelCatalogQueryOptions, modelDisplayName } from "../model-catalog";
import { HarnessMark } from "./harness-mark";

const MODEL_DEFAULT = "model_default";

type Agent = "claude" | "codex";

const agentNames = { claude: "Claude Code", codex: "Codex" } satisfies Record<Agent, string>;
const raceLabel = "Claude and Codex, side by side";

/** Both agents' marks, overlapping, for the side-by-side choice. */
export function RaceMarks() {
  return (
    <span aria-hidden="true" className="flex shrink-0 items-center">
      <HarnessMark harness="claude" className="size-4" />
      <HarnessMark harness="codex" className="-ml-1 size-4" />
    </span>
  );
}

function ModelPickerTrigger({
  agent,
  race,
  name,
  effortLabel,
  ...triggerProps
}: Omit<ComponentProps<typeof Button>, "children"> & {
  agent: Agent;
  /** Claude and Codex side by side is chosen. */
  race: boolean;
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
      aria-label={
        race
          ? `Choose model: ${raceLabel}`
          : `Choose model: ${name}${effortLabel ? `, ${effortLabel} effort` : ""}`
      }
    >
      {race ? <RaceMarks /> : <HarnessMark harness={agent} className="size-4" />}
      <span className="min-w-0 truncate">{race ? "Both" : name}</span>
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

type PickerModel = ModelCatalog["models"][number];

function ModelOption({
  agent,
  entry,
  checked,
  onSelect,
}: {
  agent: Agent;
  entry: PickerModel;
  checked: boolean;
  onSelect: () => void;
}) {
  const description =
    entry.description && entry.description !== entry.name ? entry.description : null;
  return (
    <CommandItem
      value={`model:${agent}:${entry.id}`}
      // The agent's names match too: "codex" finds every Codex model.
      keywords={[entry.name, entry.id, description ?? "", agentNames[agent]]}
      data-checked={checked || undefined}
      onSelect={onSelect}
    >
      <span aria-hidden="true" className="flex shrink-0">
        <HarnessMark harness={agent} className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{entry.name}</span>
        {description ? (
          <span className="line-clamp-2 text-xs font-normal text-muted-foreground">
            {description}
          </span>
        ) : null}
      </span>
    </CommandItem>
  );
}

function AgentModels({
  agent,
  catalog,
  connected,
  connectionError,
  selected,
  onSelect,
  onConnect,
  onRetryConnection,
}: {
  agent: Agent;
  catalog: UseQueryResult<ModelCatalog>;
  /** Codex's ChatGPT connection; undefined while it loads, always true for Claude. */
  connected: boolean | undefined;
  connectionError: boolean;
  onRetryConnection: () => void;
  selected: string | undefined;
  onSelect: (model: PickerModel) => void;
  onConnect: () => void;
}) {
  if (connected === false)
    return (
      <CommandGroup heading={agentNames[agent]}>
        <CommandItem
          value={`connect:${agent}`}
          keywords={["connect", "chatgpt", agentNames[agent]]}
          trailing={null}
          onSelect={onConnect}
        >
          <span aria-hidden="true" className="flex shrink-0">
            <HarnessMark harness={agent} className="size-4" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">Connect ChatGPT</span>
            <span className="truncate text-xs font-normal text-muted-foreground">
              Use Codex with your ChatGPT Plus/Pro plan
            </span>
          </span>
        </CommandItem>
      </CommandGroup>
    );
  const failure = connectionError
    ? { message: "Could not load connections.", retry: onRetryConnection }
    : catalog.isError && !catalog.data
      ? {
          message: `Could not load ${agentNames[agent]} models.`,
          retry: () => void catalog.refetch(),
        }
      : null;
  if (failure)
    return (
      <CommandGroup heading={agentNames[agent]}>
        <div className="flex flex-col items-start gap-2 p-3 text-ui">
          <p role="alert">{failure.message}</p>
          <Button type="button" variant="outline" size="xs" onClick={failure.retry}>
            Try again
          </Button>
        </div>
      </CommandGroup>
    );
  if (connected === undefined || catalog.isPending)
    return (
      <CommandGroup heading={agentNames[agent]}>
        <div role="status" aria-label="Loading models" className="flex flex-col gap-3 p-4">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      </CommandGroup>
    );
  const models = catalog.data?.models ?? [];
  const current = models.find((entry) => entry.id === selected);
  // The current model leads its group, as in Doable.
  const listed = current ? [current, ...models.filter((entry) => entry !== current)] : models;
  return (
    <CommandGroup heading={agentNames[agent]}>
      {listed.map((entry) => (
        <ModelOption
          key={entry.id}
          agent={agent}
          entry={entry}
          checked={entry.id === selected}
          onSelect={() => onSelect(entry)}
        />
      ))}
    </CommandGroup>
  );
}

/**
 * The new-app picker's side-by-side choice: one app per agent from the same prompt. It needs
 * ChatGPT for Codex, so without a connection it opens Connections instead.
 */
function RaceOption({
  checked,
  connected,
  onSelect,
  onConnect,
}: {
  checked: boolean;
  /** Codex's ChatGPT connection; undefined while it loads. */
  connected: boolean | undefined;
  onSelect: () => void;
  onConnect: () => void;
}) {
  return (
    <CommandGroup heading="Side by side">
      <CommandItem
        value="race:both"
        keywords={["both", "race", "compare", "side by side", "claude", "codex"]}
        data-checked={checked || undefined}
        disabled={connected === undefined}
        onSelect={connected ? onSelect : onConnect}
      >
        <RaceMarks />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{raceLabel}</span>
          <span className="line-clamp-2 text-xs font-normal text-muted-foreground">
            {connected === false
              ? "Connect ChatGPT to race Codex against Claude"
              : "Both build it from the same prompt; keep the one you like"}
          </span>
        </span>
      </CommandItem>
    </CommandGroup>
  );
}

/**
 * Doable's model picker: each agent's models in its own group with its mark. A new app
 * offers both agents, and picking a model picks its agent; an app's agent is fixed once it
 * exists, so its picker lists that agent only. Codex without a ChatGPT connection offers
 * Connect ChatGPT instead of models.
 */
export function ModelPicker({
  agent,
  agents,
  model,
  effort,
  race,
  onChange,
}: {
  agent: Agent;
  agents: readonly Agent[];
  model?: string;
  effort?: string;
  /** The new-app page's side-by-side choice; absent where an app's agent is fixed. */
  race?: { selected: boolean; onSelect: () => void };
  onChange: (choice: { agent: Agent; model: string; effort?: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const effortLabelId = useId();
  // Without a model the trigger names the catalog's default, so that catalog loads while closed.
  const labelled = (entry: Agent) => entry === agent && model === undefined && !race?.selected;
  const codex = useQuery({
    ...codexConnectionQueryOptions(),
    enabled: agents.includes("codex") && (open || labelled("codex")),
  });
  const connected = (entry: Agent) => (entry === "codex" ? codex.data?.connected : true);
  const catalogs = useQueries({
    queries: agents.map((entry) => ({
      ...modelCatalogQueryOptions(entry),
      enabled: (open || labelled(entry)) && connected(entry) === true,
    })),
  });
  const catalog = catalogs[agents.indexOf(agent)];
  const raceSelected = !!race?.selected;
  // No model runs the catalog's default (the server resolves a Codex send without one).
  const current = model ?? catalog?.data?.models.find((entry) => entry.isDefault)?.id;
  const selected = raceSelected
    ? undefined
    : catalog?.data?.models.find((entry) => entry.id === current);
  const name = modelDisplayName(catalog?.data, model);
  const effortLabel = effort ? effortDisplayName(effort) : null;
  const openConnections = () => {
    setOpen(false);
    setConnectionsOpen(true);
  };
  return (
    <>
      <ResponsivePicker
        open={open}
        onOpenChange={setOpen}
        title="Model"
        side="top"
        align="end"
        className="w-[min(22rem,calc(100vw-2rem))]"
        trigger={
          <ModelPickerTrigger
            agent={agent}
            race={raceSelected}
            name={name}
            effortLabel={raceSelected ? null : effortLabel}
          />
        }
      >
        <Command variant="palette" aria-label="Models" className="min-h-0 flex-1">
          <CommandInput
            placeholder="Search models"
            aria-label="Search models"
            hint={<PickerEscHint />}
          />
          <CommandList className="max-h-none min-h-0 flex-1 overscroll-contain">
            <CommandEmpty>No matching models</CommandEmpty>
            {race ? (
              <RaceOption
                checked={raceSelected}
                connected={codex.isError && !codex.data ? false : codex.data?.connected}
                onConnect={openConnections}
                onSelect={() => {
                  race.onSelect();
                  setOpen(false);
                }}
              />
            ) : null}
            {agents.map((entry, index) => {
              const entryCatalog = catalogs[index];
              return entryCatalog ? (
                <AgentModels
                  key={entry}
                  agent={entry}
                  catalog={entryCatalog}
                  connected={connected(entry)}
                  connectionError={entry === "codex" && codex.isError && !codex.data}
                  onRetryConnection={() => void codex.refetch()}
                  selected={entry === agent && !raceSelected ? current : undefined}
                  onConnect={openConnections}
                  onSelect={(option) => {
                    if (raceSelected || entry !== agent || option.id !== current)
                      onChange({ agent: entry, model: option.id });
                    setOpen(false);
                  }}
                />
              ) : null;
            })}
            <Separator />
            <CommandGroup>
              <CommandItem
                value="manage-connections"
                keywords={["settings", "connect", "connections", "chatgpt"]}
                trailing={null}
                onSelect={openConnections}
              >
                <HugeiconsIcon icon={Settings02Icon} strokeWidth={1.75} />
                <span className="min-w-0 flex-1 truncate">Manage connections</span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
        {selected?.reasoning && current ? (
          <ModelPickerEffort
            offeredReasoning={selected.reasoning}
            effortLabelId={effortLabelId}
            reasoning={effort}
            onReasoningChange={(value) => onChange({ agent, model: current, effort: value })}
          />
        ) : null}
        <PickerKeyHints />
      </ResponsivePicker>
      <ConnectionsDialog open={connectionsOpen} onOpenChange={setConnectionsOpen} />
    </>
  );
}
