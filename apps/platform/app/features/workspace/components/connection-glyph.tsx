import { WifiOff01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { connectionState } from "../connection-state";

/**
 * Connection state is a glyph in the header, never prose by the composer: the shape and its
 * accessible name carry the state, hover shows the label and a press opens the sentence.
 */
export function ConnectionGlyph(props: Parameters<typeof connectionState>[0]) {
  const state = connectionState(props);
  const [open, setOpen] = useState(false);
  if (!state) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`${state.label}. ${state.sentence}`}
            >
              {state.offline ? (
                <HugeiconsIcon icon={WifiOff01Icon} strokeWidth={1.75} />
              ) : (
                <Spinner aria-hidden />
              )}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{state.label}</TooltipContent>
      </Tooltip>
      <PopoverContent size="sm" side="bottom" align="end" role="status">
        <div>
          <p className="font-medium">{state.label}</p>
          <p className="text-muted-foreground">{state.sentence}</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
