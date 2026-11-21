import { createCn } from "cnfast";

// Doable's type scale (styles.css) adds font sizes cn must not mistake for text colours.
export const cn = createCn({
  extend: {
    classGroups: {
      "font-size": [
        { text: ["2xs", "ui", "bubble", "prose", "gate", "code", "display", "wordmark"] },
      ],
    },
  },
});
