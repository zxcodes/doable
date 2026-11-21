import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

import type { questionPrompts } from "../turn-steps";

export function QuestionForm({
  prompts,
  onAnswer,
}: {
  prompts: NonNullable<ReturnType<typeof questionPrompts>>;
  onAnswer?: (answer: string) => void;
}) {
  const id = useId();
  const [selected, setSelected] = useState<Record<number, string[]>>({});
  const [other, setOther] = useState<Record<number, string>>({});
  const answers = prompts.map((_, index) =>
    [...(selected[index] ?? []), other[index]?.trim()].filter(Boolean),
  );
  return (
    <form
      aria-label="Questions from the agent"
      className="flex min-w-0 flex-col gap-4 rounded-control bg-card p-4 shadow-panel"
      onSubmit={(event) => {
        event.preventDefault();
        if (answers.every((answer) => answer.length)) {
          onAnswer?.(
            prompts
              .map(({ question }, index) => `${question}\n${answers[index]?.join(", ")}`)
              .join("\n\n"),
          );
        }
      }}
    >
      {prompts.map((prompt, index) => (
        <fieldset
          key={prompt.question}
          disabled={!onAnswer}
          className="flex min-w-0 flex-col gap-2"
        >
          <legend className="mb-2 text-sm font-medium wrap-anywhere">{prompt.question}</legend>
          {onAnswer ? (
            <>
              {prompt.options.map(({ label, description }) => (
                <label
                  key={label}
                  className="flex min-h-9 cursor-pointer items-start gap-2 rounded-control bg-surface-sunken px-3 py-2 text-ui"
                >
                  <input
                    className="mt-0.5 shrink-0 accent-brand"
                    type={prompt.multiSelect ? "checkbox" : "radio"}
                    name={`${id}-${index}`}
                    checked={selected[index]?.includes(label) ?? false}
                    onChange={(event) => {
                      const previous = selected[index] ?? [];
                      const next = !event.target.checked
                        ? previous.filter((value) => value !== label)
                        : prompt.multiSelect
                          ? [...previous, label]
                          : [label];
                      setSelected({ ...selected, [index]: next });
                      if (!prompt.multiSelect) setOther({ ...other, [index]: "" });
                    }}
                  />
                  <span className="min-w-0 wrap-anywhere">
                    {label}
                    {description ? (
                      <span className="block text-xs text-muted-foreground">{description}</span>
                    ) : null}
                  </span>
                </label>
              ))}
              <Textarea
                aria-label={`Other answer: ${prompt.question}`}
                placeholder="Other answer"
                value={other[index] ?? ""}
                onChange={(event) => {
                  setOther({ ...other, [index]: event.target.value });
                  if (!prompt.multiSelect) setSelected({ ...selected, [index]: [] });
                }}
              />
            </>
          ) : null}
        </fieldset>
      ))}
      {onAnswer ? (
        <Button
          type="submit"
          size="sm"
          className="self-end"
          disabled={answers.some((answer) => !answer.length)}
        >
          Answer
        </Button>
      ) : null}
    </form>
  );
}
