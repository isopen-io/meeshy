import { sessionStore } from './session';
import { admitOpenedSessions } from './session-admission';

/**
 * APRÈS LA PREMIÈRE PEINTURE (`main.tsx`, #21245, #21280) : les fermetures de
 * session dues à la passerelle se rejouent — maintenant, puis à chaque retour
 * du réseau — et toute session qui s'ouvre (connexion, inscription, lien
 * magique) entre sous la limite des sessions gardées. Le coffre et la bascule
 * se chargent ici, hors du socle.
 */
export async function startKeptSessions(target: Pick<Window, 'addEventListener'> = window): Promise<void> {
  const { accountSwitcher, sessionClosures } = await import('./device-accounts');
  admitOpenedSessions({ store: sessionStore, admit: (user) => accountSwitcher.admit(user) });
  target.addEventListener('online', () => void sessionClosures.replay());
  await sessionClosures.replay();
}
