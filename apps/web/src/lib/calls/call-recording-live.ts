import { apiDeps } from '@/lib/api/deps';
import { sessionStore } from '@/lib/api/session';
import { appQueryClient } from '@/lib/api/query-client';
import { resolveViewer } from '@/lib/api/viewer';
import { quickReplyAllowed } from '@/lib/send/served-regime';

import { createCallRecording } from './call-recording';
import { callRecordingStore } from './call-recording-store';
import { callStore } from './call-store';
import { currentCallTransport } from './call-transport';

/**
 * **L'ENREGISTREMENT D'APPEL DE L'APPLICATION** (#8064) — l'instance que le
 * pont de connexion (`call-socket-bridge.ts`) alimente et que l'écran d'appel
 * lit. Ce qui capte n'est chargé que chez l'enregistreur, au démarrage
 * accordé par la passerelle (`budgets.json` › `call_recording_runtime`).
 */
export const callRecording = createCallRecording({
  store: callRecordingStore,
  calls: callStore,
  viewerId: () => resolveViewer({ source: apiDeps.source, session: sessionStore.getState().session }).id ?? '',
  transport: currentCallTransport,
  loadRecorder: () => import('./call-recording-runtime').then((module) => module.startBrowserCallRecorder),
  // Fail-closed, la même porte que les sous-titres (#13720) : régime connu du cache ET en clair.
  serverMayRecord: (conversationId) => quickReplyAllowed(conversationId, appQueryClient),
  now: () => Date.now(),
});
