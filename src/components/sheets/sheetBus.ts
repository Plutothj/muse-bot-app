import { createContext, useContext } from 'react';

/**
 * Opens the two global sheets mounted by `GlobalSheetsProvider`.
 *
 * A context rather than refs per screen: every page header carries the same two
 * icons, and drilling refs through twenty screens would leak sheet plumbing into
 * page code.
 */
export type SheetBus = {
  openActivity: () => void;
  openSideChat: () => void;
};

const noop = () => undefined;

export const SheetBusContext = createContext<SheetBus>({
  openActivity: noop,
  openSideChat: noop,
});

export function useSheetBus(): SheetBus {
  return useContext(SheetBusContext);
}
