import { Button } from "@/components/ui/button";
import { OrbMark } from "@/components/ui/orb-mark";

/**
 * The new-app page's voice mode toggle (DESIGN.md "Voice mode"): a pill with a mini orb, "Voice"
 * off and "Voice on" on. The caller shows it only where voice can run and keeps the choice.
 */
export function VoiceModeToggle({
  on,
  onChange,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <Button
      type="button"
      variant="voice"
      size="sm"
      aria-pressed={on}
      onClick={(event) => {
        // Turning voice on hands focus to the orb (it takes focus when nothing else has it), so
        // Space then pauses listening instead of pressing this toggle again.
        if (!on) event.currentTarget.blur();
        onChange(!on);
      }}
    >
      <OrbMark active={on} />
      {on ? "Voice on" : "Voice"}
    </Button>
  );
}
