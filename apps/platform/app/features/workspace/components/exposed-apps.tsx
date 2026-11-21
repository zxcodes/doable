import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";

import { workbenchQueries } from "../workbench.queries";

export function ExposedApps({
  apps,
  projectId,
  onPreview,
}: {
  apps: { index: number; port: number; title: string }[];
  projectId: string;
  onPreview: () => void;
}) {
  const client = useQueryClient();
  async function openInNewTab() {
    const tab = window.open("about:blank", "_blank");
    if (!tab) {
      toast.error("Allow pop-ups to open the preview in a new tab.");
      return;
    }
    tab.opener = null;
    try {
      const { url } = await client.fetchQuery({
        ...workbenchQueries.preview(projectId),
        staleTime: 0,
      });
      if (url) {
        tab.location.replace(url);
        return;
      }
    } catch {
      // Close the placeholder tab when the preview request fails.
    }
    tab.close();
    toast.error("Could not open the preview. Check the Preview tab and try again.");
  }
  return (
    <section className="flex flex-col gap-2" aria-label="Exposed apps">
      <ItemGroup variant="surface">
        {apps.map((app) => (
          <Item key={app.index} size="sm">
            <ItemContent>
              <ItemTitle>{app.title}</ItemTitle>
              <ItemDescription>Port {app.port}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button type="button" size="sm" variant="outline" onClick={onPreview}>
                Open Preview
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => void openInNewTab()}>
                Open in new tab
              </Button>
            </ItemActions>
          </Item>
        ))}
      </ItemGroup>
    </section>
  );
}
