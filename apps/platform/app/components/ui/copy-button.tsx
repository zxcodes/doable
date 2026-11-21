import { AlertCircleIcon, Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useMutation } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type CopyButtonProps = Omit<ComponentProps<typeof Button>, "children" | "onClick" | "asChild"> & {
  value: string;
  label?: string;
  iconOnly?: boolean;
  tooltip?: boolean;
};

type CopyValueProps = Omit<CopyButtonProps, "label" | "iconOnly" | "tooltip"> & {
  label: string;
  iconOnly: boolean;
  tooltip: boolean;
};

const copyFeedback = {
  idle: { icon: Copy01Icon, outcome: null },
  pending: { icon: Copy01Icon, outcome: null },
  error: { icon: AlertCircleIcon, outcome: "Could not copy" },
  success: { icon: Tick02Icon, outcome: "Copied" },
} satisfies Record<
  "idle" | "pending" | "error" | "success",
  { icon: IconSvgElement; outcome: string | null }
>;

function copyPresentation(status: keyof typeof copyFeedback, label: string, tooltip: boolean) {
  const feedback = copyFeedback[status];
  const statusText = {
    idle: "",
    pending: "",
    error: `${label}: Could not copy. Select the text or try again.`,
    success: `${label}: Copied`,
  }[status];
  return {
    ...feedback,
    statusText,
    statusClassName:
      status === "error" && !tooltip ? "block basis-full text-sm text-destructive" : "sr-only",
  };
}

function copyButtonAppearance({ tooltip, iconOnly, variant, size }: CopyValueProps) {
  return {
    variant: variant ?? (tooltip ? "ghost" : "outline"),
    size: size ?? (tooltip ? "icon-xs" : iconOnly ? "icon-sm" : "sm"),
  } as const;
}

function CopyControl({
  button,
  tooltip,
  tooltipText,
}: {
  button: ReactNode;
  tooltip: boolean;
  tooltipText: string;
}) {
  if (!tooltip) return button;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{button}</span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{tooltipText}</TooltipContent>
    </Tooltip>
  );
}

/** Local feedback for a copyable value; a new value starts with fresh feedback. */
export function CopyButton({
  value,
  label = "Copy",
  iconOnly = false,
  tooltip = false,
  ...props
}: CopyButtonProps) {
  return (
    <CopyValue
      key={value}
      value={value}
      label={label}
      iconOnly={iconOnly || tooltip}
      tooltip={tooltip}
      {...props}
    />
  );
}

function CopyValue({
  value,
  label,
  iconOnly,
  tooltip,
  disabled,
  variant,
  size,
  ...props
}: CopyValueProps) {
  const copy = useMutation({
    mutationFn: () => navigator.clipboard.writeText(value),
    retry: false,
  });
  const presentation = copyPresentation(copy.status, label, tooltip);
  const appearance = copyButtonAppearance({
    value,
    label,
    iconOnly,
    tooltip,
    disabled,
    variant,
    size,
  });
  const button = (
    <Button
      {...props}
      type="button"
      variant={appearance.variant}
      size={appearance.size}
      aria-label={label}
      disabled={disabled || copy.isPending}
      onClick={() => copy.mutate()}
    >
      <HugeiconsIcon
        icon={presentation.icon}
        strokeWidth={1.75}
        data-icon={iconOnly ? undefined : "inline-start"}
        aria-hidden
      />
      {iconOnly ? null : label}
    </Button>
  );
  return (
    <>
      <CopyControl button={button} tooltip={tooltip} tooltipText={presentation.outcome ?? label} />
      <span role="status" aria-live="polite" className={presentation.statusClassName}>
        {presentation.statusText}
      </span>
    </>
  );
}
