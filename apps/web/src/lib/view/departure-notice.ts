/**
 * L'ISSUE D'UN GESTE QUI FERME SON ÉCRAN (#21855) — supprimer sa story ou en retirer une
 * ferme le lecteur, et sa région vivante avec lui. Le geste confie ici sa confirmation ;
 * la coquille la tient sur l'écran d'arrivée (`departure-notice-host.tsx`).
 *
 * `armed` ne retombe jamais : l'hôte, monté une fois, garde sa région vivante pour la
 * prochaine annonce, qu'un lecteur d'écran n'entendrait pas dans une région née avec elle.
 */
export const DEPARTURE_NOTICE_MS = 3000;

type Listener = () => void;

let text = '';
let armed = false;
const listeners = new Set<Listener>();

const notify = (): void => listeners.forEach((listener) => listener());

export const departureNotice = (): string => text;

export const departureNoticeArmed = (): boolean => armed;

export const subscribeDepartureNotice = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function leaveDepartureNotice(message: string): void {
  text = message;
  armed = true;
  notify();
}

export function clearDepartureNotice(message?: string): void {
  if (text === '' || (message !== undefined && message !== text)) return;
  text = '';
  notify();
}
