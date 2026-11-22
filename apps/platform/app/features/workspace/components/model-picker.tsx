import type { ModelCatalog } from "@doable/protocol/models";
import { ArrowDown01Icon, ArrowLeft01Icon, Settings02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Fragment, useId, useState, useSyncExternalStore, type ComponentProps } from "react";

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
import {
  soloFrom,
  withSide,
  type AgentChoice,
  type ModelChoice,
  type RaceChoice,
} from "../new-app-choice";
import { raceAgentNames, raceSides } from "../race";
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

const withEffort = (name: string, effortLabel: string | null) =>
  `${name}${effortLabel ? `, ${effortLabel} effort` : ""}`;

function ModelPickerTrigger({
  agent,
  race,
  sides,
  name,
  effortLabel,
  ...triggerProps
}: Omit<ComponentProps<typeof Button>, "children"> & {
  agent: Agent;
  /** Claude and Codex side by side is chosen. */
  race: boolean;
  /** Each side's model, named when the side triggers fold into this one (narrow screens). */
  sides?: string;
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
          ? `Choose model: ${raceLabel}${sides ? ` (${sides})` : ""}`
          : `Choose model: ${withEffort(name, effortLabel)}`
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
  heading = agentNames[agent],
  catalog,
  connected,
  connectionError,
  selected,
  onSelect,
  onConnect,
  onRetryConnection,
}: {
  agent: Agent;
  /** The group's heading; the agent's name by default. */
  heading?: string;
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
      <CommandGroup heading={heading}>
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
      <CommandGroup heading={heading}>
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
      <CommandGroup heading={heading}>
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
    <CommandGroup heading={heading}>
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

function ManageConnectionsItem({ onSelect }: { onSelect: () => void }) {
  return (
    <CommandGroup>
      <CommandItem
        value="manage-connections"
        keywords={["settings", "connect", "connections", "chatgpt"]}
        trailing={null}
        onSelect={onSelect}
      >
        <HugeiconsIcon icon={Settings02Icon} strokeWidth={1.75} />
        <span className="min-w-0 flex-1 truncate">Manage connections</span>
      </CommandItem>
    </CommandGroup>
  );
}

/** The Codex connection and an agent's catalog, read only while `wanted`. */
function useAgentCatalog(agent: Agent, wanted: boolean) {
  const codex = useQuery({
    ...codexConnectionQueryOptions(),
    enabled: agent === "codex" && wanted,
  });
  const connected = agent === "codex" ? codex.data?.connected : true;
  const catalog = useQuery({
    ...modelCatalogQueryOptions(agent),
    enabled: wanted && connected === true,
  });
  return { codex, connected, catalog };
}

/**
 * One race side's model list and effort, inside an open picker surface. Picking sets only that
 * side. Codex without a ChatGPT connection offers Connect ChatGPT instead of models.
 */
function SideModelList({
  agent,
  model,
  effort,
  title,
  onChange,
  onClose,
  onConnect,
  onBack,
}: {
  agent: Agent;
  /** Without a model the side runs its catalog's default (Claude's alias is "default"). */
  model: string | undefined;
  effort: string | undefined;
  /** The list's accessible name and group heading, such as "Claude's side". */
  title: string;
  onChange: (choice: ModelChoice) => void;
  onClose: () => void;
  onConnect: () => void;
  /** Inside Both's folded sheet: back to Both's own list. */
  onBack?: () => void;
}) {
  const effortLabelId = useId();
  const { codex, connected, catalog } = useAgentCatalog(agent, true);
  const current = model ?? catalog.data?.models.find((entry) => entry.isDefault)?.id;
  const selected = catalog.data?.models.find((entry) => entry.id === current);
  return (
    <>
      <Command variant="palette" aria-label={title} className="min-h-0 flex-1">
        <CommandInput
          placeholder="Search models"
          aria-label="Search models"
          hint={<PickerEscHint />}
        />
        <CommandList className="max-h-none min-h-0 flex-1 overscroll-contain">
          <CommandEmpty>No matching models</CommandEmpty>
          {onBack ? (
            <CommandGroup>
              <CommandItem
                value="back:both"
                keywords={["back", "both", "race"]}
                trailing={null}
                onSelect={onBack}
              >
                <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} />
                <span className="min-w-0 flex-1 truncate">Both</span>
              </CommandItem>
            </CommandGroup>
          ) : null}
          <AgentModels
            agent={agent}
            heading={title}
            catalog={catalog}
            connected={connected}
            connectionError={agent === "codex" && codex.isError && !codex.data}
            onRetryConnection={() => void codex.refetch()}
            selected={current}
            onConnect={onConnect}
            onSelect={(option) => {
              if (option.id !== current) onChange({ model: option.id });
              onClose();
            }}
          />
          <Separator />
          <ManageConnectionsItem onSelect={onConnect} />
        </CommandList>
      </Command>
      {selected?.reasoning && current ? (
        <ModelPickerEffort
          offeredReasoning={selected.reasoning}
          effortLabelId={effortLabelId}
          reasoning={effort}
          onReasoningChange={(value) => onChange({ model: current, effort: value })}
        />
      ) : null}
    </>
  );
}

/**
 * One race side's model trigger and list: the composer's side triggers before the race starts,
 * and each lane's model on the race page (for that side's next follow-up).
 */
export function SideModelPicker({
  agent,
  model,
  effort,
  title,
  placement,
  onChange,
}: {
  agent: Agent;
  model: string | undefined;
  effort: string | undefined;
  title: string;
  /**
   * `composer`: a toolbar trigger for the race about to start. `lane`: a race lane's header,
   * for that side's next follow-up.
   */
  placement: "composer" | "lane";
  onChange: (choice: ModelChoice) => void;
}) {
  const [open, setOpen] = useState(false);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  // Without a model the trigger names the catalog's default, so that catalog loads while closed.
  const { catalog } = useAgentCatalog(agent, open || model === undefined);
  return (
    <>
      <ResponsivePicker
        open={open}
        onOpenChange={setOpen}
        title={title}
        side={placement === "lane" ? "bottom" : "top"}
        align={placement === "lane" ? "start" : "end"}
        className="w-[min(22rem,calc(100vw-2rem))]"
        trigger={
          <SideTrigger
            agent={agent}
            placement={placement}
            name={modelDisplayName(catalog.data, model)}
            effortLabel={effort ? effortDisplayName(effort) : null}
          />
        }
      >
        <SideModelList
          agent={agent}
          model={model}
          effort={effort}
          title={title}
          onChange={onChange}
          onClose={() => setOpen(false)}
          onConnect={() => {
            setOpen(false);
            setConnectionsOpen(true);
          }}
        />
        <PickerKeyHints />
      </ResponsivePicker>
      <ConnectionsDialog open={connectionsOpen} onOpenChange={setConnectionsOpen} />
    </>
  );
}

function SideTrigger({
  agent,
  placement,
  name,
  effortLabel,
  ...triggerProps
}: Omit<ComponentProps<typeof Button>, "children"> & {
  agent: Agent;
  placement: "composer" | "lane";
  name: string;
  effortLabel: string | null;
}) {
  const lane = placement === "lane";
  return (
    <Button
      {...triggerProps}
      type="button"
      variant="ghost"
      size={lane ? "xs" : "sm"}
      className="min-w-0 shrink"
      aria-label={`Choose ${raceAgentNames[agent]}'s model for ${lane ? "the next follow-up" : "the race"}: ${withEffort(name, effortLabel)}`}
    >
      {/* A lane's header already shows its agent's mark and name. */}
      {lane ? null : <HarnessMark harness={agent} className="size-4" />}
      <span className="min-w-0 truncate">{name}</span>
      {effortLabel ? (
        <span className="hidden text-muted-foreground sm:inline">{effortLabel}</span>
      ) : null}
      <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" />
    </Button>
  );
}

// Under 40rem (phones) the toolbar cannot fit both side triggers beside Both: they fold into
// its sheet.
const FOLDED_QUERY = "(max-width: 639px)";

function subscribeToFolded(onChange: () => void) {
  const query = window.matchMedia(FOLDED_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function useFoldedSides() {
  return useSyncExternalStore(
    subscribeToFolded,
    () => window.matchMedia(FOLDED_QUERY).matches,
    () => false,
  );
}

/** A side's model before the race names one: Claude's alias, Codex's catalog default. */
const sideModel = (race: RaceChoice, side: Agent) =>
  race[side]?.model ?? (side === "claude" ? "default" : undefined);

/**
 * Both's list while racing: on narrow screens each side's row (opening its list in this sheet),
 * then "Claude only" / "Codex only", which leave the race with that side's model.
 */
function RaceGroups({
  folded,
  sideLabel,
  onView,
  onSolo,
}: {
  folded: boolean;
  sideLabel: (side: Agent) => string;
  onView: (side: Agent) => void;
  onSolo: (side: Agent) => void;
}) {
  return (
    <>
      {folded ? (
        <CommandGroup heading="Each side">
          {raceSides.map((side) => (
            <CommandItem
              key={side}
              value={`side:${side}`}
              keywords={[agentNames[side], "side", "model"]}
              trailing={null}
              onSelect={() => onView(side)}
            >
              <span aria-hidden="true" className="flex shrink-0">
                <HarnessMark harness={side} className="size-4" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{`${raceAgentNames[side]}'s side`}</span>
                <span className="truncate text-xs font-normal text-muted-foreground">
                  {sideLabel(side)}
                </span>
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      ) : null}
      <CommandGroup heading="One agent">
        {raceSides.map((side) => (
          <CommandItem
            key={side}
            value={`solo:${side}`}
            keywords={[agentNames[side], "only", "one agent"]}
            onSelect={() => onSolo(side)}
          >
            <span aria-hidden="true" className="flex shrink-0">
              <HarnessMark harness={side} className="size-4" />
            </span>
            <span className="min-w-0 flex-1 truncate">{`${raceAgentNames[side]} only`}</span>
          </CommandItem>
        ))}
      </CommandGroup>
    </>
  );
}

/** Claude's side and Codex's side beside Both: `· [Claude ▾] vs [Codex ▾]`. */
function RaceSideTriggers({
  sides,
  onChange,
}: {
  sides: RaceChoice;
  onChange: (choice: RaceChoice) => void;
}) {
  return raceSides.map((side, index) => (
    <Fragment key={side}>
      <span aria-hidden="true" className="shrink-0 text-xs text-faint-foreground">
        {index === 0 ? "·" : "vs"}
      </span>
      <SideModelPicker
        agent={side}
        model={sideModel(sides, side)}
        effort={sides[side]?.effort}
        title={`${raceAgentNames[side]}'s side`}
        placement="composer"
        onChange={(pick) => onChange(withSide(sides, side, pick))}
      />
    </Fragment>
  ));
}

type ModelPickerProps = {
  agent: Agent;
  agents: readonly Agent[];
  model?: string;
  effort?: string;
  /**
   * The new-app page's side-by-side choice, absent where an app's agent is fixed: the race
   * while Both is chosen, else undefined.
   */
  race?: {
    choice: RaceChoice | undefined;
    onSelect: () => void;
    onChange: (choice: RaceChoice) => void;
  };
  onChange: (choice: AgentChoice) => void;
};

/**
 * Doable's model picker: each agent's models in its own group with its mark. A new app
 * offers both agents, and picking a model picks its agent; an app's agent is fixed once it
 * exists, so its picker lists that agent only. Codex without a ChatGPT connection offers
 * Connect ChatGPT instead of models.
 *
 * With Both chosen (DESIGN.md "Composer") the same trigger reads Both and its list offers
 * "Claude only" / "Codex only"; Claude's side and Codex's side follow as their own pickers. Under
 * 40rem the sides fold into Both's sheet, which shows a side's list in place of its own. The
 * trigger stays mounted across modes, so closing returns focus to it.
 */
export function ModelPicker({ agent, agents, model, effort, race, onChange }: ModelPickerProps) {
  const racing = race?.choice;
  const folded = useFoldedSides();
  const [open, setOpen] = useState(false);
  // The side whose list a folded race shows in Both's sheet.
  const [view, setView] = useState<Agent | null>(null);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  // A trigger without a model names the catalog's default, so that catalog loads while closed:
  // the agent's, or in a race Codex's side (Both's name lists it when the sides fold).
  const catalogs = usePickerCatalogs(
    agents,
    (entry) =>
      open ||
      (racing
        ? folded && entry === "codex" && racing.codex?.model === undefined
        : entry === agent && model === undefined),
  );
  const sideLabel = (sides: RaceChoice, side: Agent) => {
    const name = modelDisplayName(catalogs.of(side)?.data, sideModel(sides, side));
    const sideEffort = sides[side]?.effort;
    return withEffort(name, sideEffort ? effortDisplayName(sideEffort) : null);
  };
  const openConnections = () => {
    setOpen(false);
    setConnectionsOpen(true);
  };
  return (
    <div className="flex min-w-0 shrink items-center gap-1">
      <ResponsivePicker
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setView(null);
        }}
        title="Model"
        side="top"
        align="end"
        className="w-[min(22rem,calc(100vw-2rem))]"
        trigger={
          <ModelPickerTrigger
            agent={agent}
            race={!!racing}
            sides={
              racing && folded
                ? raceSides
                    .map((side) => `${raceAgentNames[side]}: ${sideLabel(racing, side)}`)
                    .join("; ")
                : undefined
            }
            name={modelDisplayName(catalogs.of(agent)?.data, model)}
            effortLabel={!racing && effort ? effortDisplayName(effort) : null}
          />
        }
      >
        {racing && race && view ? (
          <SideModelList
            agent={view}
            model={sideModel(racing, view)}
            effort={racing[view]?.effort}
            title={`${raceAgentNames[view]}'s side`}
            onChange={(pick) => race.onChange(withSide(racing, view, pick))}
            onClose={() => setOpen(false)}
            onConnect={openConnections}
            onBack={() => setView(null)}
          />
        ) : (
          <ModelPickerList
            agent={agent}
            agents={agents}
            model={model}
            effort={effort}
            race={race}
            folded={folded}
            catalogs={catalogs}
            sideLabel={sideLabel}
            onChange={onChange}
            onClose={() => setOpen(false)}
            onView={setView}
            onConnect={openConnections}
          />
        )}
        <PickerKeyHints />
      </ResponsivePicker>
      {racing && race && !folded ? (
        <RaceSideTriggers sides={racing} onChange={race.onChange} />
      ) : null}
      <ConnectionsDialog open={connectionsOpen} onOpenChange={setConnectionsOpen} />
    </div>
  );
}

/** The Codex connection and each offered agent's catalog, each read only while `wanted`. */
function usePickerCatalogs(agents: readonly Agent[], wanted: (entry: Agent) => boolean) {
  const codex = useQuery({
    ...codexConnectionQueryOptions(),
    enabled: agents.includes("codex") && wanted("codex"),
  });
  const connected = (entry: Agent) => (entry === "codex" ? codex.data?.connected : true);
  const catalogs = useQueries({
    queries: agents.map((entry) => ({
      ...modelCatalogQueryOptions(entry),
      enabled: wanted(entry) && connected(entry) === true,
    })),
  });
  return {
    codex,
    connected,
    codexError: codex.isError && !codex.data,
    of: (entry: Agent) => catalogs[agents.indexOf(entry)],
  };
}

/** The picker's own list: every offered agent's models, or Both's list while racing. */
function ModelPickerList({
  agent,
  agents,
  model,
  effort,
  race,
  folded,
  catalogs,
  sideLabel,
  onChange,
  onClose,
  onView,
  onConnect,
}: Omit<ModelPickerProps, "race"> & {
  race: ModelPickerProps["race"];
  folded: boolean;
  catalogs: ReturnType<typeof usePickerCatalogs>;
  sideLabel: (sides: RaceChoice, side: Agent) => string;
  onClose: () => void;
  onView: (side: Agent) => void;
  onConnect: () => void;
}) {
  const effortLabelId = useId();
  const racing = race?.choice;
  const { codex, connected, codexError } = catalogs;
  const catalog = catalogs.of(agent);
  // No model runs the catalog's default (the server resolves a Codex send without one).
  const current = model ?? catalog?.data?.models.find((entry) => entry.isDefault)?.id;
  const selected = catalog?.data?.models.find((entry) => entry.id === current);
  const agentGroups = agents.map((entry) => {
    const entryCatalog = catalogs.of(entry);
    return entryCatalog ? (
      <AgentModels
        key={entry}
        agent={entry}
        catalog={entryCatalog}
        connected={connected(entry)}
        connectionError={entry === "codex" && codexError}
        onRetryConnection={() => void codex.refetch()}
        selected={entry === agent ? current : undefined}
        onConnect={onConnect}
        onSelect={(option) => {
          if (entry !== agent || option.id !== current)
            onChange({ agent: entry, model: option.id });
          onClose();
        }}
      />
    ) : null;
  });
  return (
    <>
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
              checked={!!racing}
              connected={racing ? true : codexError ? false : codex.data?.connected}
              onConnect={onConnect}
              onSelect={() => {
                if (!racing) race.onSelect();
                onClose();
              }}
            />
          ) : null}
          {racing ? (
            <RaceGroups
              folded={folded}
              sideLabel={(side) => sideLabel(racing, side)}
              onView={onView}
              onSolo={(side) => {
                onChange(soloFrom(racing, side));
                onClose();
              }}
            />
          ) : (
            agentGroups
          )}
          <Separator />
          <ManageConnectionsItem onSelect={onConnect} />
        </CommandList>
      </Command>
      {!racing && selected?.reasoning && current ? (
        <ModelPickerEffort
          offeredReasoning={selected.reasoning}
          effortLabelId={effortLabelId}
          reasoning={effort}
          onReasoningChange={(value) => onChange({ agent, model: current, effort: value })}
        />
      ) : null}
    </>
  );
}
