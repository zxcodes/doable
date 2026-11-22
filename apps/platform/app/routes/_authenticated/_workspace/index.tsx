import { useMutation } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";

import { VoiceModeToggle } from "@/features/voice/components/voice-mode-toggle";
import { VoiceModeView } from "@/features/voice/components/voice-mode-view";
import {
  useVoicePreference,
  useVoiceSupport,
  VOICE_MODE_KEY,
} from "@/features/voice/voice-session";
import type { ComposerSubmission } from "@/features/workspace/chat";
import { ModelPicker } from "@/features/workspace/components/model-picker";
import type { Delivery } from "@/features/workspace/components/transcript";
import { WorkspaceView } from "@/features/workspace/components/workspace-view";
import {
  NewAppChoiceContext,
  raceFrom,
  rememberChoice,
  type NewAppChoice,
  type RaceChoice,
} from "@/features/workspace/new-app-choice";
import { useSendPrompt, useStartRace } from "@/features/workspace/send";

export const Route = createFileRoute("/_authenticated/_workspace/")({
  component: NewThread,
  pendingComponent: NewThreadPending,
});

const warmResponse = z.object({ warmId: z.uuid() });

/**
 * Speculative start, as in Doable: opening a visible new-thread page reserves this owner's
 * warm project id and starts its sandbox before the first keystroke. Best effort; a failure
 * only means the first send starts cold.
 */
function useWarmProject() {
  const warm = useMutation({
    retry: false,
    mutationFn: async () => {
      const response = await fetch("/api/projects/warm", { method: "POST" });
      if (!response.ok) throw new Error("Could not warm a workspace");
      return warmResponse.parse(await response.json()).warmId;
    },
  });
  const { mutate, isIdle } = warm;
  // Page visibility is an external system: only a visible page starts a sandbox.
  useEffect(() => {
    if (!isIdle) return;
    const start = () => {
      if (document.visibilityState === "visible") mutate();
    };
    start();
    document.addEventListener("visibilitychange", start);
    return () => document.removeEventListener("visibilitychange", start);
  }, [isIdle, mutate]);
  return warm.data;
}

/** A spoken first message with the composer's current agent and model (Claude by default). */
function spokenSubmission(prompt: string, choice: NewAppChoice | undefined): ComposerSubmission {
  if (choice?.agent === "both") return { prompt };
  const agent = choice?.agent ?? "claude";
  // Claude's model alias is "default"; Codex without a model uses its own default.
  return {
    prompt,
    model: choice?.model ?? (agent === "claude" ? "default" : undefined),
    effort: choice?.effort,
  };
}

/**
 * The composer's own agent and model picker, in voice mode before the first sentence: the same
 * choice (kept by this page) decides which agent builds the app, or a race of both.
 */
function VoiceModelPicker({
  choice,
  sides,
  onChange,
}: {
  choice: NewAppChoice | undefined;
  sides: RaceChoice;
  onChange: (choice: NewAppChoice) => void;
}) {
  const single = choice?.agent === "both" ? undefined : choice;
  const agent = single?.agent ?? "claude";
  return (
    <ModelPicker
      agent={agent}
      agents={["claude", "codex"]}
      // Claude's model alias is "default"; Codex without a model uses its own default.
      model={single?.model ?? (agent === "claude" ? "default" : undefined)}
      effort={single?.effort}
      race={{
        choice: choice?.agent === "both" ? choice : undefined,
        onSelect: () => onChange(raceFrom(choice, sides)),
        onChange,
      }}
      onChange={onChange}
    />
  );
}

/**
 * Creating the app from the first message, typed or spoken, with the chosen agent (or a race of
 * both): the mutations own its progress and failure.
 */
function useLaunch(choice: NewAppChoice | undefined) {
  const send = useSendPrompt();
  const race = useStartRace();
  const warmId = useWarmProject();
  const sendInput = send.variables;
  const raceInput = race.variables;
  const failed =
    send.error && sendInput
      ? { submission: sendInput.submission, error: send.error, retry: () => send.mutate(sendInput) }
      : race.error && raceInput
        ? {
            submission: raceInput.submission,
            error: race.error,
            retry: () => race.mutate(raceInput),
          }
        : undefined;
  const pending = send.isPending || race.isPending;
  function launch(
    submission: ComposerSubmission,
    from?: { left: number; top: number },
    voice = false,
  ) {
    if (choice?.agent === "both") {
      send.reset();
      race.mutate({ submission, from, warmId, choice, voice });
    } else {
      race.reset();
      send.mutate({ submission, from, warmId, agent: choice?.agent ?? "claude", voice });
    }
  }
  const sending = pending ? (sendInput ?? raceInput)?.submission : undefined;
  const delivery: Delivery | undefined = failed
    ? {
        ...failed.submission,
        state: "unconfirmed",
        error: failed.error.message,
        retry: failed.retry,
      }
    : sending && { ...sending, state: "sending" };
  return { launch: pending ? undefined : launch, delivery };
}

function NewThread() {
  // The composer's agent and model choice (or both, side by side); the agent is fixed when the
  // app is created. `sides` keeps each agent's last pick for the race Both starts.
  const [{ choice, sides }, setChoices] = useState<{ choice?: NewAppChoice; sides: RaceChoice }>({
    sides: { agent: "both" },
  });
  const setChoice = (next: NewAppChoice) =>
    setChoices((current) => ({ choice: next, sides: rememberChoice(current.sides, next) }));
  const { launch, delivery } = useLaunch(choice);
  // Voice also needs Web Audio, to hear when the owner stops talking.
  const voiceSupported = useVoiceSupport() === true;
  const [voiceMode, setVoiceMode] = useVoicePreference(VOICE_MODE_KEY);
  const voice = voiceSupported && voiceMode && (
    <VoiceModeView
      agent={choice?.agent ?? "claude"}
      lanes={[]}
      deliveries={delivery ? [{ delivery }] : []}
      connected
      picker={<VoiceModelPicker choice={choice} sides={sides} onChange={setChoice} />}
      onSend={launch && ((prompt) => launch(spokenSubmission(prompt, choice), undefined, true))}
      onEnd={() => setVoiceMode(false)}
      onTypeInstead={() => setVoiceMode(false)}
    />
  );
  return (
    <NewAppChoiceContext value={{ choice, sides, setChoice }}>
      <WorkspaceView
        project={null}
        loading={false}
        delivery={!voice && delivery?.state === "unconfirmed" ? delivery : undefined}
        onLaunch={launch}
        voiceSwitch={
          voiceSupported ? <VoiceModeToggle on={voiceMode} onChange={setVoiceMode} /> : undefined
        }
        voice={voice || undefined}
      />
    </NewAppChoiceContext>
  );
}

function NewThreadPending() {
  return <WorkspaceView project={null} loading />;
}
