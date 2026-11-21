import { useSyncExternalStore } from "react";

import { cn } from "@/lib/utils";

const subscribeNever = () => () => {};

/**
 * Shortcut labels depend on the client platform (⌘ versus Ctrl), which the server cannot know.
 * Server-rendered keys stay transparent until hydration and then fade in with the client label,
 * so the label never visibly flips.
 */
function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  const hydrated = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  return (
    <kbd
      data-slot="kbd"
      data-hydrating={hydrated ? undefined : ""}
      className={cn(
        "pointer-events-none inline-flex min-h-5 w-fit min-w-5 items-center justify-center gap-1 rounded-[5px] bg-foreground/6 px-1.5 py-px font-sans text-xs font-medium text-muted-foreground tabular-nums shadow-highlight transition-opacity duration-150 select-none data-hydrating:opacity-0 in-data-[slot=tooltip-content]:bg-background/20 in-data-[slot=tooltip-content]:shadow-none in-data-[slot=tooltip-content]:text-background [&_svg:not([class*='size-'])]:size-3",
        className,
      )}
      {...props}
    />
  );
}

export { Kbd };
