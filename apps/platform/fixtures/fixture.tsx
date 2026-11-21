import { useState } from "react";

import { WorkspaceShell } from "@/features/workspace/components/workspace-shell";
import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import {
  workbenchTabs,
  workspacePhase,
  type Revision,
  type WorkbenchTab,
} from "@/features/workspace/model";

import * as data from "./data";
import { PreviewApp } from "./preview-app";

/**
 * Renders the workspace components with fixture view models for visual proof against
 * .amp/mocks/doable-workspace.html. Query: content, dock, theme=dark. Not in the product build.
 */
const params = new URLSearchParams(location.search);
const states = ["published", "working", "waking", "failed", "empty", "loading"] as const;
const content = states.find((state) => state === params.get("content")) ?? "published";
const initialDock = workbenchTabs.find((tab) => tab === params.get("dock")) ?? "preview";

function ready<T>(value: T) {
  return { state: "ready" as const, data: value };
}

function renderPreview(shown: Revision, device: "desktop" | "phone") {
  return <PreviewApp revision={shown} device={device} />;
}

export function Fixture() {
  const [dock, setDock] = useState<WorkbenchTab>(initialDock);
  const [revision, setRevision] = useState<number>();
  const project = data.project(content);
  const turns = data.turns(content);
  const loading = content === "loading";
  const phase = loading ? "published" : workspacePhase(project, turns);
  return (
    <WorkspaceShell
      sidebar={{
        threads: data.threads(content),
        currentId: content === "empty" ? undefined : data.projectId,
        draft: content === "empty",
        owner: { name: "zxcodes" },
        now: data.NOW,
      }}
    >
      <WorkspaceView
        project={project}
        turns={turns}
        phase={phase}
        loading={loading}
        onSend={() => {}}
        onRetry={() => {}}
        onStop={() => {}}
        workbench={{
          tab: dock,
          onTab: setDock,
          revisions: data.revisions(content),
          revision,
          onRevision: setRevision,
          pendingRevision: phase === "published" || phase === "empty" ? undefined : 4,
          files: ready(data.files),
          onOpenFile: () => {},
          changes: ready(data.changes(content)),
          log: ready(data.log(content)),
          renderPreview,
        }}
      />
    </WorkspaceShell>
  );
}
