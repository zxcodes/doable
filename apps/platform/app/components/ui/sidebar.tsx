import { ArrowRight01Icon, PanelLeftIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  SidebarContext,
  type SidebarContextProps,
  useSidebar,
} from "@/components/ui/sidebar-context";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

const SIDEBAR_WIDTH = "272px";
const SIDEBAR_WIDTH_MOBILE = "18rem";
const SIDEBAR_WIDTH_ICON = "3rem";
const SIDEBAR_KEYBOARD_SHORTCUT = "b";

type SidebarSide = "left" | "right";
type SidebarVariant = "sidebar" | "floating" | "inset";
type SidebarTone = "default" | "sunken" | "canvas";
type SidebarCollapsible = "offcanvas" | "icon" | "none";
type SidebarProps = React.ComponentProps<"div"> & {
  side?: SidebarSide;
  variant?: SidebarVariant;
  tone?: SidebarTone;
  collapsible?: SidebarCollapsible;
};

const sidebarToneClass = {
  default: "bg-sidebar",
  sunken: "bg-surface-sunken",
  canvas: "bg-background",
} satisfies Record<SidebarTone, string>;

const sidebarGapVariantClass = {
  sidebar: "group-data-[collapsible=icon]:w-(--sidebar-width-icon)",
  floating:
    "w-[calc(var(--sidebar-width)+(--spacing(2)))] group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]",
  inset: "group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4)))]",
} satisfies Record<SidebarVariant, string>;

const sidebarContainerVariantClass = {
  sidebar:
    "border-sidebar-border group-data-[collapsible=icon]:w-(--sidebar-width-icon) group-data-[side=left]:border-r group-data-[side=right]:border-l",
  floating:
    "w-[calc(var(--sidebar-width)+(--spacing(2)))] data-[side=left]:group-data-[collapsible=offcanvas]:left-[calc((var(--sidebar-width)+(--spacing(2)))*-1)] data-[side=right]:group-data-[collapsible=offcanvas]:right-[calc((var(--sidebar-width)+(--spacing(2)))*-1)] p-2 group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4))+2px)]",
  inset: "p-2 group-data-[collapsible=icon]:w-[calc(var(--sidebar-width-icon)+(--spacing(4))+2px)]",
} satisfies Record<SidebarVariant, string>;

function isSidebarStateUpdater(
  value: boolean | ((value: boolean) => boolean),
): value is (value: boolean) => boolean {
  return typeof value === "function";
}

function isTooltipText(
  value: string | React.ComponentProps<typeof TooltipContent>,
): value is string {
  return typeof value === "string";
}

function SidebarProvider({
  defaultOpen = true,
  open: openProp,
  onOpenChange: setOpenProp,
  keyboardShortcut = SIDEBAR_KEYBOARD_SHORTCUT,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Null lets an embedded workspace leave the host page's keyboard alone. */
  keyboardShortcut?: string | null;
}) {
  const isMobile = useIsMobile();
  const [openMobile, setOpenMobile] = React.useState(false);

  // This is the internal state of the sidebar.
  // We use openProp and setOpenProp for control from outside the component.
  const [_open, _setOpen] = React.useState(defaultOpen);
  const open = openProp ?? _open;
  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const openState = isSidebarStateUpdater(value) ? value(open) : value;
      // Doable renders the sidebar open on every load, so the open state is not persisted.
      if (setOpenProp) {
        setOpenProp(openState);
      } else {
        _setOpen(openState);
      }
    },
    [setOpenProp, open],
  );

  // Helper to toggle the sidebar.
  const toggleSidebar = React.useCallback(() => {
    return isMobile ? setOpenMobile((v) => !v) : setOpen((v) => !v);
  }, [isMobile, setOpen, setOpenMobile]);

  // Mod+B, outside text fields and open dialogs or menus; a held key toggles once.
  React.useEffect(() => {
    if (keyboardShortcut === null) return;
    const mac = /Mac|iPhone|iPad/u.test(navigator.platform);
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        event.key.toLowerCase() !== keyboardShortcut ||
        (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        (target instanceof HTMLElement &&
          (target.isContentEditable || target.matches("input, textarea, select"))) ||
        document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')
      )
        return;
      event.preventDefault();
      toggleSidebar();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [keyboardShortcut, toggleSidebar]);

  // We add a state so that we can do data-state="expanded" or "collapsed".
  // This makes it easier to style the sidebar with Tailwind classes.
  const state = open ? "expanded" : "collapsed";

  const contextValue = React.useMemo<SidebarContextProps>(
    () => ({
      state,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
    }),
    [state, open, setOpen, isMobile, openMobile, setOpenMobile, toggleSidebar],
  );

  return (
    <SidebarContext.Provider value={contextValue}>
      <div
        data-slot="sidebar-wrapper"
        style={
          /* SAFETY: CSS custom properties are consumed by the sidebar stylesheet. */
          {
            "--sidebar-width": SIDEBAR_WIDTH,
            "--sidebar-width-icon": SIDEBAR_WIDTH_ICON,
            ...style,
          } as React.CSSProperties
        }
        className={cn("group/sidebar-wrapper flex min-h-svh w-full", className)}
        {...props}
      >
        {children}
      </div>
    </SidebarContext.Provider>
  );
}

function StaticSidebar({
  tone,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & { tone: SidebarTone }) {
  return (
    <div
      data-slot="sidebar"
      data-tone={tone}
      className={cn(
        "flex h-full w-(--sidebar-width) flex-col text-sidebar-foreground",
        sidebarToneClass[tone],
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

function MobileSidebar({
  side,
  tone,
  dir,
  open,
  onOpenChange,
  onOpenAutoFocus,
  onCloseAutoFocus,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  side: SidebarSide;
  tone: SidebarTone;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenAutoFocus: NonNullable<React.ComponentProps<typeof SheetContent>["onOpenAutoFocus"]>;
  onCloseAutoFocus: NonNullable<React.ComponentProps<typeof SheetContent>["onCloseAutoFocus"]>;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange} {...props}>
      <SheetContent
        dir={dir}
        data-sidebar="sidebar"
        data-slot="sidebar"
        data-mobile="true"
        data-tone={tone}
        showCloseButton={false}
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={onCloseAutoFocus}
        className={cn(
          "w-(--sidebar-width) max-w-[calc(100vw-1rem)] p-0 text-sidebar-foreground data-[side=left]:w-(--sidebar-width) data-[side=right]:w-(--sidebar-width)",
          "data-[side=left]:inset-y-2 data-[side=left]:left-2 data-[side=left]:h-auto data-[side=right]:inset-y-2 data-[side=right]:right-2 data-[side=right]:h-auto",
          sidebarToneClass[tone],
        )}
        style={
          /* SAFETY: CSS custom properties are consumed by the sidebar stylesheet. */
          {
            "--sidebar-width": SIDEBAR_WIDTH_MOBILE,
          } as React.CSSProperties
        }
        side={side}
      >
        <SheetHeader className="sr-only">
          <SheetTitle>Sidebar</SheetTitle>
          <SheetDescription>Displays the mobile sidebar.</SheetDescription>
        </SheetHeader>
        {/* The sheet is a visible panel: give its contents the 8px gutter the desktop
            sidebar gets from its container, so rows never meet the panel's edge. */}
        <div className="flex h-full w-full flex-col p-2">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

function DesktopSidebar({
  side,
  variant,
  tone,
  collapsible,
  state,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  side: SidebarSide;
  variant: SidebarVariant;
  tone: SidebarTone;
  collapsible: Exclude<SidebarCollapsible, "none">;
  state: SidebarContextProps["state"];
}) {
  return (
    <div
      className="group peer hidden text-sidebar-foreground md:block"
      data-state={state}
      data-collapsible={state === "collapsed" ? collapsible : ""}
      data-variant={variant}
      data-side={side}
      data-slot="sidebar"
    >
      {/* This is what handles the sidebar gap on desktop */}
      <div
        data-slot="sidebar-gap"
        className={cn(
          "relative w-(--sidebar-width) bg-transparent",
          "group-data-[collapsible=offcanvas]:w-0",
          "group-data-[side=right]:rotate-180",
          sidebarGapVariantClass[variant],
        )}
      />
      <div
        data-slot="sidebar-container"
        data-side={side}
        className={cn(
          "fixed inset-y-0 z-10 hidden h-svh w-(--sidebar-width) data-[side=left]:left-0 data-[side=left]:group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)] data-[side=right]:right-0 data-[side=right]:group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)] md:flex",
          sidebarContainerVariantClass[variant],
          className,
        )}
        {...props}
      >
        <div
          data-sidebar="sidebar"
          data-slot="sidebar-inner"
          data-tone={tone}
          className={cn(
            "flex size-full flex-col group-data-[variant=floating]:rounded-2xl group-data-[variant=floating]:shadow-panel",
            sidebarToneClass[tone],
            // An inset sidebar has no surface of its own: its tone is the patterned canvas, so
            // sticky sidebar headers painting bg-sidebar stay seamless with it.
            variant === "inset" && "[--sidebar:var(--background)]",
          )}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

function Sidebar({
  side = "left",
  variant = "sidebar",
  tone = "default",
  collapsible = "offcanvas",
  className,
  children,
  dir,
  ...props
}: SidebarProps) {
  const { isMobile, state, openMobile, setOpenMobile } = useSidebar();
  const returnFocus = React.useRef<HTMLElement | null>(null);
  const handleOpenAutoFocus = () => {
    returnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  };
  const handleCloseAutoFocus: NonNullable<
    React.ComponentProps<typeof SheetContent>["onCloseAutoFocus"]
  > = (event) => {
    // SidebarTrigger and keyboard shortcuts do not use Radix's SheetTrigger.
    if (returnFocus.current?.isConnected) {
      event.preventDefault();
      returnFocus.current.focus();
    }
  };

  if (collapsible === "none") {
    return (
      <StaticSidebar tone={tone} className={className} {...props}>
        {children}
      </StaticSidebar>
    );
  }

  if (isMobile) {
    return (
      <MobileSidebar
        side={side}
        tone={tone}
        dir={dir}
        open={openMobile}
        onOpenChange={setOpenMobile}
        onOpenAutoFocus={handleOpenAutoFocus}
        onCloseAutoFocus={handleCloseAutoFocus}
        {...props}
      >
        {children}
      </MobileSidebar>
    );
  }

  return (
    <DesktopSidebar
      side={side}
      variant={variant}
      tone={tone}
      collapsible={collapsible}
      state={state}
      className={className}
      {...props}
    >
      {children}
    </DesktopSidebar>
  );
}

function SidebarTrigger({ className, onClick, ...props }: React.ComponentProps<typeof Button>) {
  const { toggleSidebar } = useSidebar();

  return (
    <Button
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      variant="ghost"
      size="icon-touch"
      className={cn(className)}
      onClick={(event) => {
        onClick?.(event);
        toggleSidebar();
      }}
      {...props}
    >
      <HugeiconsIcon icon={PanelLeftIcon} strokeWidth={1.75} />
      <span className="sr-only">Toggle Sidebar</span>
    </Button>
  );
}

function SidebarInset({ className, ...props }: React.ComponentProps<"main">) {
  return (
    <main
      data-slot="sidebar-inset"
      className={cn(
        // The inset is the shell's one panel: full-bleed on narrow screens, inset beside the sidebar.
        "relative flex w-full min-w-0 flex-1 flex-col bg-panel md:peer-data-[variant=floating]:p-2 md:peer-data-[variant=inset]:m-2 md:peer-data-[variant=inset]:ml-0 md:peer-data-[variant=inset]:rounded-2xl md:peer-data-[variant=inset]:shadow-panel md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2",
        className,
      )}
      {...props}
    />
  );
}

function SidebarHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-header"
      data-sidebar="header"
      className={cn("flex flex-col gap-1 p-2", className)}
      {...props}
    />
  );
}

function SidebarFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-footer"
      data-sidebar="footer"
      className={cn("flex flex-col gap-2 p-2", className)}
      {...props}
    />
  );
}

function SidebarSeparator({ className, ...props }: React.ComponentProps<typeof Separator>) {
  return (
    <Separator
      data-slot="sidebar-separator"
      data-sidebar="separator"
      className={cn(
        "-mx-2 self-stretch bg-sidebar-border data-[orientation=horizontal]:w-auto",
        className,
      )}
      {...props}
    />
  );
}

function SidebarContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      className={cn(
        "no-scrollbar flex min-h-0 flex-1 flex-col gap-2 overflow-auto group-data-[collapsible=icon]:overflow-hidden",
        className,
      )}
      {...props}
    />
  );
}

function SidebarGroup({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & {
  variant?: "default" | "project" | "navigation" | "scroll";
}) {
  return (
    <div
      data-slot="sidebar-group"
      data-sidebar="group"
      className={cn(
        "relative flex w-full min-w-0 flex-col p-2",
        // Workspace groups sit on the container's 8px inset; rows carry their own padding.
        variant === "project" && "px-0 pt-4 pb-0 first:pt-1.5",
        variant === "navigation" && "px-0 pt-0 pb-1",
        // A scrolling list spans the container's 8px gutter and pads it back, so row
        // edges and shadows are never clipped by the scroll box.
        variant === "scroll" &&
          "-mx-2 w-auto min-h-0 flex-1 overflow-y-auto overscroll-none px-2 py-0",
        className,
      )}
      {...props}
    />
  );
}

function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu"
      data-sidebar="menu"
      className={cn("flex w-full min-w-0 flex-col gap-1", className)}
      {...props}
    />
  );
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn("group/menu-item relative", className)}
      {...props}
    />
  );
}

// The active row is the raised plate; hover is the shared foreground tint. An open menu
// trigger keeps the hover tint; an expanded disclosure (More) does not, so only the route
// reads as selected.
const sidebarMenuButtonVariants = cva(
  "peer/menu-button group/menu-button flex w-full items-center gap-2 overflow-hidden rounded-md px-2.5 py-1.5 text-left text-sm ring-sidebar-ring outline-hidden group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-2! transition-[color,background-color,box-shadow] duration-150 ease-out hover:bg-foreground/5 hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-inset active:bg-foreground/8 active:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-open:not-data-[slot=collapsible-trigger]:bg-foreground/5 data-open:not-data-[slot=collapsible-trigger]:text-sidebar-accent-foreground data-active:bg-plate data-active:font-medium data-active:text-sidebar-accent-foreground data-active:shadow-plate data-active:hover:bg-plate [&_svg]:size-4 [&_svg]:shrink-0 [&>span:last-child]:truncate",
  {
    variants: {
      variant: {
        default:
          "hover:bg-foreground/5 hover:text-sidebar-accent-foreground data-[state=open]:not-data-[slot=collapsible-trigger]:bg-foreground/5 data-[state=open]:text-sidebar-accent-foreground",
        // Quiet until chosen: muted 13px/500 labels, foreground on a raised plate when active.
        navigation:
          "gap-2 px-2 text-ui font-medium tracking-[-0.01em] text-muted-foreground hover:bg-foreground/5 hover:text-sidebar-foreground data-active:bg-plate data-active:font-medium data-active:text-sidebar-foreground data-active:shadow-plate data-active:hover:bg-plate [&>svg]:size-3.5 [&>svg]:text-muted-foreground hover:[&>svg]:text-sidebar-foreground data-active:[&>svg]:text-sidebar-foreground max-md:gap-2.5 max-md:text-sm max-md:[&>svg]:size-4",
        more: "pl-9 text-xs text-muted-foreground/70",
        outline:
          "bg-background shadow-panel hover:bg-foreground/5 hover:text-sidebar-accent-foreground",
      },
      size: {
        default: "h-11 md:h-8",
        sm: "h-8 text-xs",
        nav: "h-11 md:h-7",
        lg: "h-(--header-height) gap-2.5 px-1.5 group-data-[collapsible=icon]:p-0!",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function SidebarMenuButton({
  asChild = false,
  isActive = false,
  variant = "default",
  size = "default",
  tooltip,
  className,
  ...props
}: React.ComponentProps<"button"> & {
  asChild?: boolean;
  isActive?: boolean;
  tooltip?: string | React.ComponentProps<typeof TooltipContent>;
} & VariantProps<typeof sidebarMenuButtonVariants>) {
  const Comp = asChild ? Slot.Root : "button";
  const { isMobile, state } = useSidebar();

  const button = (
    <Comp
      data-slot="sidebar-menu-button"
      data-sidebar="menu-button"
      data-size={size}
      data-active={isActive}
      className={cn(sidebarMenuButtonVariants({ variant, size }), className)}
      {...props}
    />
  );

  if (!tooltip) {
    return button;
  }

  if (isTooltipText(tooltip)) {
    tooltip = {
      children: tooltip,
    };
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent
        side="right"
        align="center"
        hidden={state !== "collapsed" || isMobile}
        {...tooltip}
      />
    </Tooltip>
  );
}

type SidebarStatusState =
  | "not_started"
  | "working"
  | "needs_you"
  | "ready"
  | "done"
  | "failed"
  | "limited";

// Every state keeps the same 14px (16px touch) footprint and 1.5px ring; the ring's colour and
// dash, and the mark inside it, carry the state. Reduced motion stops the turn and the pulse,
// and the dashed ring or the dot still reads.
const sidebarStatusRingPresentation = {
  not_started: { ring: "text-faint-foreground opacity-55", mark: null },
  working: {
    ring: "border-dashed text-working motion-safe:animate-[spin_3.5s_linear_infinite]",
    mark: null,
  },
  needs_you: {
    ring: "text-warning",
    mark: "size-1.25 rounded-full bg-current motion-safe:animate-pulse",
  },
  ready: { ring: "text-ready", mark: "size-1.5 rounded-full bg-current" },
  done: { ring: "text-faint-foreground", mark: "size-1 rounded-full bg-current" },
  failed: { ring: "text-danger", mark: "h-[1.5px] w-1.5 rounded-full bg-current" },
  limited: { ring: "text-warning", mark: "h-[1.5px] w-1.5 rounded-full bg-current" },
} satisfies Record<SidebarStatusState, { ring: string; mark: string | null }>;

// With a mark inside (the agent's), the ring frames it: 22px (24px touch) around a 14px mark,
// or a pill around two marks for a race. The mark replaces the state's dot or bar, so the ring
// alone carries the state: dashed for working (turning, or pulsing as a pill), dotted for a
// limit, and the row's word ("Building", "Failed") beside it.
const sidebarStatusFrameRing = {
  not_started: "text-faint-foreground opacity-55",
  working: "border-dashed text-working",
  needs_you: "text-warning motion-safe:animate-pulse",
  ready: "text-ready",
  done: "text-faint-foreground",
  failed: "text-danger",
  limited: "border-dotted text-warning",
} satisfies Record<SidebarStatusState, string>;

const sidebarStatusFrameShape = {
  circle: {
    frame: "size-5.5 max-md:size-6 [&>svg]:size-3.5 max-md:[&>svg]:size-4",
    working: "motion-safe:animate-[spin_3.5s_linear_infinite]",
  },
  pill: {
    frame: "h-5.5 gap-0.5 px-1.5 max-md:h-6 [&>svg]:size-3 max-md:[&>svg]:size-3.5",
    working: "motion-safe:animate-pulse",
  },
} as const;

/**
 * A thread's status as a 14px ring with one fixed footprint: faint before the first turn, dashed
 * and turning while an agent works, a pulsing dot when it needs the owner, a dot when it is
 * ready or done, a bar when it failed or hit a limit. Shape, not colour alone, carries the
 * state, and callers pass the label.
 *
 * Given children (the agent's mark), the ring frames them instead (DESIGN.md "Status rings"):
 * a circle around one mark, or `shape="pill"` around a race's two. The label names the agent
 * and the state.
 */
function SidebarStatusRing({
  state,
  shape = "circle",
  className,
  children,
  ...props
}: React.ComponentProps<"span"> & {
  state: SidebarStatusState;
  /** Only with children: a circle around one mark, a pill around two. */
  shape?: keyof typeof sidebarStatusFrameShape;
}) {
  if (children !== undefined && children !== null) {
    const frame = sidebarStatusFrameShape[shape];
    return (
      <span
        data-slot="sidebar-status-ring"
        data-state={state}
        data-shape={shape}
        role="img"
        className={cn("relative flex shrink-0 items-center justify-center", frame.frame, className)}
        {...props}
      >
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-0 rounded-full border-[1.5px] border-current",
            sidebarStatusFrameRing[state],
            state === "working" && frame.working,
          )}
        />
        {children}
      </span>
    );
  }
  const presentation = sidebarStatusRingPresentation[state];
  return (
    <span
      data-slot="sidebar-status-ring"
      data-state={state}
      role="img"
      className={cn(
        "flex size-3.5 shrink-0 items-center justify-center rounded-full border-[1.5px] border-current max-md:size-4",
        presentation.ring,
        className,
      )}
      {...props}
    >
      {presentation.mark ? <span aria-hidden="true" className={presentation.mark} /> : null}
    </span>
  );
}

/** A project header row: its collapse label (with the hairline) and trailing actions. */
function SidebarProjectHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-project-header"
      className={cn("group/project-header flex min-w-0 items-center gap-0.5 pr-1", className)}
      {...props}
    />
  );
}

/**
 * A project's header in the thread list: a small uppercase mono label, its thread count and a
 * hairline that runs to the edge. It is the group's collapse trigger (render with asChild).
 */
function SidebarProjectLabel({
  className,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      data-slot="sidebar-project-label"
      className={cn(
        "flex h-6.5 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-sm px-2 font-mono text-[10.5px] font-medium tracking-[0.06em] text-faint-foreground uppercase outline-hidden transition-colors duration-150 max-md:relative max-md:min-h-9 max-md:text-[11px] max-md:before:absolute max-md:before:inset-x-0 max-md:before:-inset-y-1 max-md:before:content-['']",
        "hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset",
        "after:ml-1.5 after:h-px after:min-w-4 after:flex-1 after:bg-border",
        className,
      )}
      {...props}
    />
  );
}

/**
 * The project label's collapse chevron: points right when collapsed (always shown), down when
 * open (shown while the header is hovered or focused). Place it inside `SidebarProjectLabel`.
 */
function SidebarProjectChevron({
  className,
  ...props
}: Omit<React.ComponentProps<typeof HugeiconsIcon>, "icon">) {
  return (
    <HugeiconsIcon
      data-slot="sidebar-project-chevron"
      icon={ArrowRight01Icon}
      strokeWidth={1.75}
      aria-hidden
      className={cn(
        "-ml-0.5 size-3 shrink-0 transition-[rotate,opacity] duration-150 ease-out motion-reduce:transition-none",
        "[[data-state=open]>&]:rotate-90",
        "[@media(hover:hover)]:[[data-slot=sidebar-project-header]:not(:hover,:focus-within)_[data-state=open]>&]:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

/**
 * One thread row. Its link stretches over the whole row (`SidebarThreadLink`), so the
 * trailing time and actions can sit beside the title without nesting controls in the link.
 */
function SidebarThreadRow({
  isActive = false,
  className,
  ...props
}: React.ComponentProps<"div"> & { isActive?: boolean }) {
  return (
    <div
      data-slot="sidebar-thread-row"
      data-active={isActive}
      className={cn(
        "group/menu-row relative flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-ui text-sidebar-foreground max-md:gap-2.5 md:min-h-8",
        "hover:bg-foreground/5 has-[[aria-haspopup=menu][aria-expanded=true]]:bg-foreground/5",
        "data-[active=true]:bg-plate data-[active=true]:shadow-plate data-[active=true]:hover:bg-plate",
        className,
      )}
      {...props}
    />
  );
}

function SidebarThreadLink({
  className,
  asChild = false,
  ...props
}: React.ComponentProps<"a"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "a";
  return (
    <Comp
      data-slot="sidebar-thread-link"
      className={cn(
        "flex min-w-0 flex-1 items-center gap-2 self-stretch outline-hidden max-md:gap-2.5",
        "after:absolute after:inset-0 after:rounded-md after:ring-sidebar-ring after:ring-inset focus-visible:after:ring-2",
        className,
      )}
      {...props}
    />
  );
}

function SidebarThreadText({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="sidebar-thread-text"
      className={cn("flex min-w-0 flex-1 flex-col", className)}
      {...props}
    />
  );
}

/** `unread` is an attribute of the row (DESIGN.md "App sidebar"), never a second status mark. */
function SidebarThreadTitle({
  muted = false,
  unread = false,
  className,
  ...props
}: React.ComponentProps<"span"> & { muted?: boolean; unread?: boolean }) {
  return (
    <span
      data-slot="sidebar-thread-title"
      data-unread={unread || undefined}
      className={cn(
        "min-w-0 truncate text-ui tracking-[-0.01em] max-md:text-sm",
        muted && !unread
          ? "text-muted-foreground group-data-[active=true]/menu-row:text-sidebar-foreground"
          : "text-sidebar-foreground",
        unread && "font-semibold",
        className,
      )}
      {...props}
    />
  );
}

/** Time, child toggle and actions. Clicks pass through to the row link except on controls. */
function SidebarThreadTrailing({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-thread-trailing"
      className={cn(
        "pointer-events-none relative z-10 flex shrink-0 items-center gap-0.5",
        className,
      )}
      {...props}
    />
  );
}

const hoverReveal =
  "[@media(hover:hover)]:group-hover/menu-row:hidden [@media(hover:hover)]:group-focus-within/menu-row:hidden [@media(hover:hover)]:group-has-[[aria-haspopup=menu][aria-expanded=true]]/menu-row:hidden";

/** Relative time; on hover or focus it gives its place to the row actions. */
function SidebarThreadTime({ className, ...props }: React.ComponentProps<"time">) {
  return (
    <time
      data-slot="sidebar-thread-time"
      className={cn(
        "px-1 text-[11px] leading-4 text-faint-foreground tabular-nums max-md:text-xs",
        hoverReveal,
        className,
      )}
      {...props}
    />
  );
}

/**
 * A thread's state in place of its time while it matters: "Building" while an agent works,
 * "Failed" when the turn failed. It stays on hover; the time is the row's quiet default.
 */
function SidebarThreadStatus({
  tone,
  className,
  ...props
}: React.ComponentProps<"span"> & { tone: "working" | "failed" }) {
  return (
    <span
      data-slot="sidebar-thread-status"
      data-tone={tone}
      className={cn(
        "px-1 text-[11px] leading-4 font-medium max-md:text-xs",
        tone === "working" ? "text-working" : "text-danger",
        className,
      )}
      {...props}
    />
  );
}

function SidebarGroupCount({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="sidebar-group-count"
      className={cn("font-normal text-faint-foreground tabular-nums", className)}
      {...props}
    />
  );
}

export {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupCount,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProjectHeader,
  SidebarProjectChevron,
  SidebarProjectLabel,
  SidebarProvider,
  SidebarSeparator,
  SidebarStatusRing,
  SidebarThreadLink,
  SidebarThreadRow,
  SidebarThreadText,
  SidebarThreadStatus,
  SidebarThreadTime,
  SidebarThreadTitle,
  SidebarThreadTrailing,
  SidebarTrigger,
};
