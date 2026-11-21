import { GithubIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { DropdownMenuItem } from "@/components/ui/dropdown-menu";

const shipPrompt =
  "Ship this project to GitHub. Review the changes and make sure no secrets or credentials will be published. Commit the project changes, create a new public repository under my GitHub account using a name based on the project, and push the commit to its default branch. If this workspace already has a remote, stop and tell me instead of replacing it. Confirm the repository URL and pushed commit when done.";

export function TaskShip({ onSend }: { onSend?: (prompt: string) => void }) {
  return (
    <DropdownMenuItem disabled={!onSend} onSelect={() => onSend?.(shipPrompt)}>
      <HugeiconsIcon icon={GithubIcon} strokeWidth={1.75} />
      Ship to public GitHub repo
    </DropdownMenuItem>
  );
}
