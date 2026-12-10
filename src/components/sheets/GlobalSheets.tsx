import { BottomSheetModal } from '@gorhom/bottom-sheet';
import { useMemo, useRef } from 'react';

import { ActivitySheet } from '@/src/components/ActivitySheet';
import { ModelPickerSheet, type ModelPickerHandle } from '@/src/components/ModelPickerSheet';
import { SideChatSheet } from '@/src/components/SideChatSheet';
import {
  PermissionPrimerSheet,
  type PermissionPrimerHandle,
} from '@/src/components/permissions/PermissionPrimerSheet';
import {
  PermissionWizardSheet,
  type PermissionWizardHandle,
} from '@/src/components/permissions/PermissionWizardSheet';
import { ConfirmSheetHost } from '@/src/components/sheets/ConfirmSheet';
import { SheetBusContext, type SheetBus } from '@/src/components/sheets/sheetBus';

/**
 * Mounts global sheets once above the router: Activity, SideChat,
 * Pre-Permission Primer, the Step-by-Step Permission Wizard, and the shared
 * confirm/alert sheet that replaced Android's native dialogs.
 */
export function GlobalSheetsProvider({ children }: { children: React.ReactNode }) {
  const activityRef = useRef<BottomSheetModal>(null);
  const sideChatRef = useRef<BottomSheetModal>(null);
  const modelPickerRef = useRef<ModelPickerHandle>(null);
  const primerRef = useRef<PermissionPrimerHandle>(null);
  const wizardRef = useRef<PermissionWizardHandle>(null);

  const bus = useMemo<SheetBus>(
    () => ({
      openActivity: () => activityRef.current?.present(),
      openSideChat: () => sideChatRef.current?.present(),
      openModelPicker: (options) => modelPickerRef.current?.open(options),
      openPermissionPrimer: (key, options) => primerRef.current?.open(key, options),
      openPermissionWizard: (options) => wizardRef.current?.open(options),
    }),
    [],
  );

  return (
    <SheetBusContext.Provider value={bus}>
      {children}
      <ActivitySheet ref={activityRef} />
      <SideChatSheet ref={sideChatRef} />
      <ModelPickerSheet ref={modelPickerRef} />
      <PermissionPrimerSheet ref={primerRef} />
      <PermissionWizardSheet ref={wizardRef} />
      <ConfirmSheetHost />
    </SheetBusContext.Provider>
  );
}
