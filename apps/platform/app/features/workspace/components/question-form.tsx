import { useState } from "react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoices,
  QuestionnaireDescription,
  QuestionnaireError,
  QuestionnaireInput,
  QuestionnaireItem,
  QuestionnaireNext,
  QuestionnairePrevious,
  QuestionnaireProgress,
  QuestionnaireSkip,
  QuestionnaireSubmit,
  QuestionnaireTitle,
} from "@/components/ui/questionnaire";

import type { questionPrompts } from "../turn-steps";

type Prompt = NonNullable<ReturnType<typeof questionPrompts>>[number];
type Answers = Record<string, string[]>;

/** Claude's question tool always offers a written answer besides its options. */
function isListedChoice(prompt: Prompt, value: string) {
  return prompt.options.some((option) => option.label === value);
}

function promptId(index: number) {
  return String(index);
}

/** The first prompt without an answer, as the error Doable's validation reports. */
function answersError(prompts: readonly Prompt[], values: Answers) {
  for (const [index] of prompts.entries()) {
    const given = values[promptId(index)] ?? [];
    if (!given.length || given.some((value) => !value.trim()))
      return `Prompt ${promptId(index)} needs an answer`;
  }
  return null;
}

/**
 * The agent's questions on the Questionnaire primitive: it owns navigation, this form owns the
 * values. Answering sends them as the next message.
 */
export function QuestionForm({
  prompts,
  onAnswer,
}: {
  prompts: readonly Prompt[];
  onAnswer?: (answer: string) => void;
}) {
  if (!onAnswer) return <ClosedQuestion prompts={prompts} />;
  return <OpenQuestionForm prompts={prompts} onAnswer={onAnswer} />;
}

function OpenQuestionForm({
  prompts,
  onAnswer,
}: {
  prompts: readonly Prompt[];
  onAnswer: (answer: string) => void;
}) {
  const [values, setValues] = useState<Answers>({});
  const [active, setActive] = useState("0");
  const [error, setError] = useState<string | null>(null);
  const update = (id: string, next: string[]) => {
    setValues({ ...values, [id]: next });
    setError(null);
  };
  const submit = () => {
    const invalid = answersError(prompts, values);
    setError(invalid);
    const invalidPrompt = prompts.findIndex((_, index) =>
      invalid?.startsWith(`Prompt ${promptId(index)} `),
    );
    if (invalidPrompt >= 0) setActive(promptId(invalidPrompt));
    if (invalid) return;
    onAnswer(
      prompts
        .map(({ question }, index) => `${question}\n${(values[promptId(index)] ?? []).join(", ")}`)
        .join("\n\n"),
    );
  };
  return (
    <Card size="sm" className="w-full min-w-0">
      <CardContent>
        <Questionnaire
          shortcuts="numbers"
          item={active}
          onItemChange={setActive}
          onKeyDown={(event) => {
            if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229)
              return;
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.stopPropagation();
          }}
          items={prompts.map((prompt, index) => ({
            name: promptId(index),
            required: true,
            choices: prompt.options.map((option) => ({ value: option.label })),
          }))}
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <QuestionnaireProgress />
          {prompts.map((prompt, index) => (
            <QuestionPrompt
              key={promptId(index)}
              id={promptId(index)}
              prompt={prompt}
              current={values[promptId(index)] ?? []}
              error={error}
              update={update}
            />
          ))}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <QuestionnaireActions>
            <QuestionnairePrevious />
            <QuestionnaireSkip onClick={() => update(active, [])} />
            <QuestionnaireNext />
            <QuestionnaireSubmit>Answer</QuestionnaireSubmit>
          </QuestionnaireActions>
        </Questionnaire>
      </CardContent>
    </Card>
  );
}

function QuestionPrompt({
  id,
  prompt,
  current,
  error,
  update,
}: {
  id: string;
  prompt: Prompt;
  current: string[];
  error: string | null;
  update: (id: string, next: string[]) => void;
}) {
  const multiple = prompt.multiSelect ?? false;
  const selected = new Set(current);
  const invalid = Boolean(error?.startsWith(`Prompt ${id} `));
  return (
    <QuestionnaireItem name={id} multiple={multiple} required invalid={invalid}>
      <QuestionnaireTitle>{prompt.header ?? prompt.question}</QuestionnaireTitle>
      {prompt.header && <QuestionnaireDescription>{prompt.question}</QuestionnaireDescription>}
      <QuestionnaireChoices>
        {prompt.options.map((option) => (
          <QuestionnaireChoice
            key={option.label}
            value={option.label}
            checked={selected.has(option.label)}
            onChange={() =>
              update(
                id,
                !multiple
                  ? [option.label]
                  : selected.has(option.label)
                    ? current.filter((entry) => entry !== option.label)
                    : [...current, option.label],
              )
            }
          >
            {option.label}
            {option.description ? (
              <span className="text-muted-foreground">{option.description}</span>
            ) : null}
          </QuestionnaireChoice>
        ))}
        {multiple ? (
          <CustomAnswers id={id} prompt={prompt} current={current} update={update} />
        ) : (
          <QuestionnaireInput
            type="text"
            placeholder="Type an answer"
            aria-label={`Answer for ${prompt.header ?? prompt.question}`}
            value={current.find((entry) => !isListedChoice(prompt, entry)) ?? ""}
            onChange={(event) => update(id, event.target.value === "" ? [] : [event.target.value])}
          />
        )}
      </QuestionnaireChoices>
      <QuestionnaireError>{invalid ? error : undefined}</QuestionnaireError>
    </QuestionnaireItem>
  );
}

/** A multiple-choice prompt takes any number of written answers besides its options. */
function CustomAnswers({
  id,
  prompt,
  current,
  update,
}: {
  id: string;
  prompt: Prompt;
  current: string[];
  update: (id: string, next: string[]) => void;
}) {
  const custom = current.filter((value) => !isListedChoice(prompt, value));
  // Each written answer keeps its input (and focus) while others are added or cleared; the last
  // input is always empty and becomes an answer once typed into.
  const [slots, setSlots] = useState(() => ({
    keys: Array.from({ length: custom.length + 1 }, (_, slot) => slot),
    next: custom.length + 1,
  }));
  const change = (position: number, text: string) => {
    const next = [...custom];
    next[position] = text;
    if (position === custom.length && text !== "")
      setSlots({ keys: [...slots.keys, slots.next], next: slots.next + 1 });
    else if (position < custom.length && text === "")
      setSlots({ ...slots, keys: slots.keys.filter((_, slot) => slot !== position) });
    update(id, [
      ...current.filter((entry) => isListedChoice(prompt, entry)),
      ...next.filter((entry) => entry !== ""),
    ]);
  };
  return [...custom, ""].map((value, position) => (
    <QuestionnaireInput
      key={slots.keys[position] ?? `new:${position}`}
      type="text"
      aria-label={`Custom answer ${position + 1} for ${prompt.header ?? prompt.question}`}
      value={value}
      onChange={(event) => change(position, event.target.value)}
    />
  ));
}

/** A question that can no longer be answered here keeps its wording. */
function ClosedQuestion({ prompts }: { prompts: readonly Prompt[] }) {
  const single = prompts.length === 1 ? prompts[0] : undefined;
  return (
    <Card size="sm" className="w-full min-w-0">
      <CardHeader>
        <CardTitle className="min-w-0">
          {single ? (single.header ?? single.question) : `${prompts.length} questions`}
        </CardTitle>
        {single?.header ? <CardDescription>{single.question}</CardDescription> : null}
      </CardHeader>
      {single ? null : (
        <CardContent className="flex min-w-0 flex-col gap-3">
          {prompts.map((prompt, index) => (
            <p key={promptId(index)} className="text-xs text-muted-foreground">
              {prompt.header ?? prompt.question}
            </p>
          ))}
        </CardContent>
      )}
    </Card>
  );
}
