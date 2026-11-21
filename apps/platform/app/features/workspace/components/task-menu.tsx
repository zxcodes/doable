import { GithubIcon, MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { TaskShip } from "./task-ship";

export function TaskMenu({
  repository,
  onShip,
}: {
  repository?: string;
  onShip?: (prompt: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Thread menu" title="Thread options">
          <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuGroup>
          {repository ? (
            <DropdownMenuItem asChild>
              <a href={`https://github.com/${repository}`} target="_blank" rel="noreferrer">
                <HugeiconsIcon icon={GithubIcon} strokeWidth={1.75} />
                Open the repository
              </a>
            </DropdownMenuItem>
          ) : (
            <TaskShip onSend={onShip} />
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
