import { BottomSheetModal } from '@gorhom/bottom-sheet';
import { useMemo, useRef } from 'react';

import { ActivitySheet } from '@/src/components/ActivitySheet';
import { SideChatSheet } from '@/src/components/SideChatSheet';
import { SheetBusContext, type SheetBus } from '@/src/components/sheets/sheetBus';

/**
 * Mounts the activity console and the side chat once, above the router.
 *
 * Both sheets are opened from the page header on almost every screen; mounting
 * them per screen would duplicate their queries and their modal host.
 */
export function GlobalSheetsProvider({ children }: { children: React.ReactNode }) {
  const activityRef = useRef<BottomSheetModal>(null);
  const sideChatRef = useRef<BottomSheetModal>(null);

  const bus = useMemo<SheetBus>(
    () => ({
      openActivity: () => activityRef.current?.present(),
      openSideChat: () => sideChatRef.current?.present(),
    }),
    [],
  );

  return (
    <SheetBusContext.Provider value={bus}>
      {children}
      <ActivitySheet ref={activityRef} />
      <SideChatSheet ref={sideChatRef} />
    </SheetBusContext.Provider>
  );
}
