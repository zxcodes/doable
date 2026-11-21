import { SearchIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Command as CommandPrimitive } from "cmdk";
import * as React from "react";

import { isCoarsePointer } from "@/lib/touch-focus";
import { cn } from "@/lib/utils";

/**
 * `field`: a picker that sits inside a form (dialog body) as one outlined group, so its
 * search row and results read as a single control rather than floating on the panel.
 */
type CommandVariant = "default" | "menu" | "palette" | "picker" | "field";

const CommandVariantContext = React.createContext<CommandVariant>("default");

function Command({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<typeof CommandPrimitive> & { variant?: CommandVariant }) {
  return (
    <CommandVariantContext value={variant}>
      <CommandPrimitive
        data-slot="command"
        data-variant={variant}
        className={cn(
          "flex size-full flex-col overflow-hidden rounded-xl bg-popover p-1 text-popover-foreground data-[variant=menu]:gap-1.5 data-[variant=menu]:p-1.5 data-[variant=palette]:rounded-none data-[variant=palette]:p-0 data-[variant=picker]:min-h-0 data-[variant=picker]:rounded-none data-[variant=picker]:p-0 data-[variant=field]:bg-transparent data-[variant=field]:p-0 data-[variant=field]:shadow-panel data-[variant=field]:transition-shadow data-[variant=field]:duration-150 data-[variant=field]:focus-within:ring-2 data-[variant=field]:focus-within:ring-ring/50",
          className,
        )}
        {...props}
      />
    </CommandVariantContext>
  );
}

/**
 * A new search ranks the best match first: bring every scrolled region of the list back to
 * the top, after cmdk has filtered and moved its selection, so that match is in view.
 */
function scrollResultsToTop(event: React.FormEvent<HTMLInputElement>) {
  const root = event.currentTarget.closest("[cmdk-root]");
  if (!root) return;
  requestAnimationFrame(() => {
    for (const element of root.querySelectorAll<HTMLElement>("*")) {
      if (element.scrollTop > 0) element.scrollTop = 0;
    }
  });
}

function CommandInput({
  className,
  hint,
  initialFocus = false,
  onInput,
  ...props
}: Omit<React.ComponentProps<typeof CommandPrimitive.Input>, "autoFocus"> & {
  /** Palette and picker: trailing key hints (Esc) inside the search row. */
  hint?: React.ReactNode;
  /** Focus the search field once on mount, except on touch. */
  initialFocus?: boolean;
}) {
  const variant = React.useContext(CommandVariantContext);
  const wrapper = React.useRef<HTMLDivElement>(null);
  const focusRequested = React.useRef(initialFocus);
  // Mount only, like autoFocus. On touch, focusing would raise the keyboard before the user
  // asked to search; reading the pointer in an effect keeps hydration safe.
  React.useLayoutEffect(() => {
    if (!focusRequested.current || isCoarsePointer()) return;
    wrapper.current?.querySelector<HTMLInputElement>("[data-slot=command-input]")?.focus();
  }, []);
  if (variant === "palette" || variant === "picker" || variant === "field") {
    // The palette search row is the dialog's header: flush, hairline below, no inner ring.
    return (
      <div
        ref={wrapper}
        data-slot="command-input-wrapper"
        data-variant={variant}
        className="flex h-12 shrink-0 items-center gap-2.5 border-b px-4 data-[variant=field]:h-11 data-[variant=field]:px-3.5"
      >
        <HugeiconsIcon
          icon={SearchIcon}
          strokeWidth={1.75}
          className="size-4 shrink-0 text-muted-foreground"
        />
        <CommandPrimitive.Input
          data-slot="command-input"
          className={cn(
            "h-full min-w-0 flex-1 bg-transparent text-base outline-hidden placeholder:text-faint-foreground disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
            className,
          )}
          onInput={(event) => {
            onInput?.(event);
            scrollResultsToTop(event);
          }}
          {...props}
        />
        {hint ? <div className="flex shrink-0 items-center gap-1.5">{hint}</div> : null}
      </div>
    );
  }
  // No inner ring (DESIGN.md "Menus and command palette"): focus shows as the field's
  // border color, since the input owns the popover's keyboard focus anyway.
  return (
    <div
      ref={wrapper}
      data-slot="command-input-wrapper"
      data-variant={variant}
      className="p-1 pb-0 data-[variant=menu]:p-0"
    >
      <div className="flex h-9 items-center gap-2 rounded-lg bg-surface-sunken px-3 shadow-inset transition-shadow duration-150 ease-out focus-within:ring-2 focus-within:ring-ring/50">
        <HugeiconsIcon
          icon={SearchIcon}
          strokeWidth={1.75}
          className="size-4 shrink-0 text-muted-foreground"
        />
        <CommandPrimitive.Input
          data-slot="command-input"
          className={cn(
            "h-full w-full min-w-0 bg-transparent text-base outline-hidden placeholder:text-faint-foreground disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
            className,
          )}
          onInput={(event) => {
            onInput?.(event);
            scrollResultsToTop(event);
          }}
          {...props}
        />
      </div>
    </div>
  );
}

function CommandList({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.List>) {
  const variant = React.useContext(CommandVariantContext);
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      data-variant={variant}
      className={cn(
        "no-scrollbar max-h-72 scroll-py-1 overflow-x-hidden overflow-y-auto outline-none data-[variant=picker]:flex data-[variant=picker]:max-h-none data-[variant=picker]:overflow-hidden data-[variant=picker]:[&>[cmdk-list-sizer]]:flex data-[variant=picker]:[&>[cmdk-list-sizer]]:min-h-0 data-[variant=picker]:[&>[cmdk-list-sizer]]:w-full data-[variant=picker]:[&>[cmdk-list-sizer]]:flex-col",
        className,
      )}
      {...props}
    />
  );
}

function CommandEmpty({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Empty>) {
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      // Fills a flex-column list and centers, so consumers need no sizing selectors.
      className={cn(
        "flex flex-1 items-center justify-center px-6 py-6 text-center text-sm text-balance text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

function CommandGroup({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Group>) {
  const variant = React.useContext(CommandVariantContext);
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      data-variant={variant === "picker" || variant === "field" ? "palette" : variant}
      className={cn(
        "overflow-hidden p-1.5 text-foreground data-[variant=menu]:p-0 data-[variant=menu]:**:[[cmdk-group-heading]]:px-2 data-[variant=menu]:**:[[cmdk-group-heading]]:pt-1 data-[variant=menu]:**:[[cmdk-group-heading]]:pb-1.5 data-[variant=menu]:**:[[cmdk-group-heading]]:text-faint-foreground data-[variant=palette]:px-2 data-[variant=palette]:py-1 **:[[cmdk-group-heading]]:px-3 **:[[cmdk-group-heading]]:py-2 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

function CommandItem({
  className,
  children,
  trailing,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Item> & { trailing?: React.ReactNode }) {
  const variant = React.useContext(CommandVariantContext);
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      data-variant={variant === "field" ? "picker" : variant}
      className={cn(
        "max-md:min-h-11 data-[variant=palette]:min-h-10 data-[variant=palette]:gap-3 data-[variant=palette]:rounded-lg data-[variant=palette]:font-normal data-[variant=picker]:min-h-11 md:data-[variant=picker]:min-h-9 data-[variant=picker]:has-data-[slot=item-content]:min-h-12 data-[variant=picker]:gap-3 data-[variant=picker]:font-normal",
        "group/command-item relative flex cursor-default items-center gap-2 rounded-md px-3 py-1.5 text-ui font-medium outline-hidden select-none data-[variant=menu]:min-h-8 data-[variant=menu]:gap-2.5 data-[variant=menu]:px-2 data-[variant=menu]:font-normal data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-[selected=true]:bg-plate data-[selected=true]:text-foreground data-[selected=true]:shadow-plate [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-[selected=true]:*:[svg]:text-foreground",
        className,
      )}
      {...props}
    >
      {children}
      {trailing === undefined ? (
        <HugeiconsIcon
          icon={Tick02Icon}
          strokeWidth={1.75}
          className="ml-auto opacity-0 group-has-data-[slot=command-shortcut]/command-item:hidden group-data-[checked=true]/command-item:opacity-100"
        />
      ) : (
        trailing
      )}
    </CommandPrimitive.Item>
  );
}

export { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem };
