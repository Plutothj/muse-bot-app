import { createContext, useContext } from 'react';

import type { PermissionPrimerOptions } from '@/src/components/permissions/PermissionPrimerSheet';
import type { PermissionWizardOptions } from '@/src/components/permissions/PermissionWizardSheet';
import type { LegacyPermissionKey } from '@/src/services/permissions/catalog';

/**
 * Opens global sheets mounted by `GlobalSheetsProvider`.
 *
 * Centralizing Activity, SideChat, ModelPicker, PermissionPrimer and
 * PermissionWizard here guarantees consistent UX from every screen in the app.
 */
export type SheetBus = {
  openActivity: () => void;
  openSideChat: () => void;
  openModelPicker: (options?: { threadId?: string }) => void;
  openPermissionPrimer: (key: LegacyPermissionKey, options?: PermissionPrimerOptions) => void;
  openPermissionWizard: (options?: PermissionWizardOptions) => void;
};

const noop = () => undefined;

export const SheetBusContext = createContext<SheetBus>({
  openActivity: noop,
  openSideChat: noop,
  openModelPicker: noop,
  openPermissionPrimer: noop,
  openPermissionWizard: noop,
});

export function useSheetBus(): SheetBus {
  return useContext(SheetBusContext);
}
