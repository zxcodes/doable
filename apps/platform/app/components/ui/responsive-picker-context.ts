import * as React from "react";

export const ResponsivePickerContext = React.createContext<{ sheet: boolean }>({ sheet: false });

/** Lets picker contents drop desktop-only chrome (key hints) inside the bottom sheet. */
export function useResponsivePicker() {
  return React.useContext(ResponsivePickerContext);
}
