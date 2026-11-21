import {
  CheckmarkCircle02Icon,
  InformationCircleIcon,
  Alert02Icon,
  MultiplicationSignCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

import { useTheme } from "@/components/theme-context";
import { Spinner } from "@/components/ui/spinner";
import { useIsMobile } from "@/hooks/use-mobile";

const Toaster = ({ ...props }: ToasterProps) => {
  const { resolvedTheme } = useTheme();
  const isMobile = useIsMobile();

  return (
    <Sonner
      theme={resolvedTheme}
      // Top, below the tab bar/header: the composer owns the bottom of every thread and the
      // header row owns its corner controls, so a toast never covers either.
      position={isMobile ? "top-center" : "top-right"}
      offset={{ top: 68, right: 16 }}
      mobileOffset={{ top: 64, left: 12, right: 12 }}
      icons={{
        success: (
          <HugeiconsIcon
            icon={CheckmarkCircle02Icon}
            strokeWidth={1.75}
            className="size-4 text-success"
          />
        ),
        info: (
          <HugeiconsIcon
            icon={InformationCircleIcon}
            strokeWidth={1.75}
            className="size-4 text-info"
          />
        ),
        warning: (
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} className="size-4 text-warning" />
        ),
        error: (
          <HugeiconsIcon
            icon={MultiplicationSignCircleIcon}
            strokeWidth={1.75}
            className="size-4 text-danger"
          />
        ),
        loading: <Spinner />,
      }}
      // SAFETY: Sonner's documented CSS variables map directly to the shared preset tokens.
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius-xl)",
        } as React.CSSProperties
      }
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "flex w-(--width) max-w-full items-center gap-2 rounded-xl bg-popover p-3 max-md:has-[[data-close-button]]:pr-14 font-sans text-sm text-popover-foreground shadow-overlay focus-visible:ring-2 focus-visible:ring-ring/50 data-[expanded=false]:data-[front=false]:*:opacity-0",
          title: "text-sm font-medium",
          description: "text-sm text-muted-foreground!",
          content: "flex min-w-0 flex-1 flex-col gap-1",
          icon: "relative flex size-4 shrink-0 items-center justify-center",
          actionButton:
            "ml-auto h-7 max-md:min-h-11 max-md:min-w-11 shrink-0 rounded-lg bg-brand px-2.5 text-xs font-medium text-brand-foreground shadow-control outline-none hover:bg-brand/85 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50",
          cancelButton:
            "ml-auto h-7 max-md:min-h-11 max-md:min-w-11 shrink-0 rounded-lg bg-secondary px-2.5 text-xs font-medium text-secondary-foreground shadow-highlight outline-none hover:bg-foreground/8 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50",
          closeButton:
            "absolute top-1 right-1 flex size-6 max-md:size-11 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
