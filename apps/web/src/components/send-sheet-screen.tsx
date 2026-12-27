import { useMemo } from 'react';

import { currentInterfaceLanguage } from '@/lib/interface-language';
import { createSendSheetPorts } from '@/lib/send/send-sheet-ports';
import type { SendSheetRequest } from '@/lib/send/send-sheet-store';
import { useViewer } from '@/lib/view/use-viewer';

import { SendSheet } from './send-sheet';

/**
 * LA FEUILLE D'ENVOI BRANCHÉE (#8884) — ce que `SendSheetHost` charge à la
 * demande : le lecteur (`useViewer`), la langue d'origine de ce que l'envoi
 * compose (la langue de l'interface, #26317) et les VRAIS ports (`createSendSheetPorts`).
 */
export function SendSheetScreen({ request, onClose }: { readonly request: SendSheetRequest; readonly onClose: () => void }) {
  const viewer = useViewer();
  const language = currentInterfaceLanguage();
  const ports = useMemo(() => createSendSheetPorts({ language }), [language]);
  return (
    <SendSheet
      request={request}
      viewerId={viewer.id ?? ''}
      language={language}
      contentLanguage={language}
      ports={ports}
      onClose={onClose}
    />
  );
}
