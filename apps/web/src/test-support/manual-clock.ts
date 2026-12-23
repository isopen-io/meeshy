import type { VisitSchedule } from '@/lib/view/player-banner-visit';

/**
 * UNE HORLOGE QUE LE TÉMOIN AVANCE LUI-MÊME (#25826) — sur l'horloge réelle, un témoin qui attend 160 ms pour voir
 * une sortie de 80 ms, ou qui lit un rappel de 60 ms après quelques tours de boucle, mesure la charge du poste : la
 * suite web entière, lancée d'une traite, faisait tomber le rappel avant sa lecture. Ici le temps ne passe que par
 * `advance`, échéance par échéance, dans l'ordre de leurs dates.
 *
 * Pourquoi pas `jest.useFakeTimers()` : sous bun (1.3.14 comme 1.4.4), l'horloge simulée fige aussi `Date.now`,
 * `performance.now` et le délai des témoins, pour tout le processus tant qu'elle est posée. Une horloge injectée ne
 * touche qu'à ce qu'on lui confie. (Le gel des minuteries réelles d'abord soupçonné en #25833 n'existe pas : sa
 * reproduction bouclait sur `performance.now()` figé — `fake-clock-isolation.ts`.)
 */
export type ManualClock = {
  readonly schedule: VisitSchedule;
  /** Fait passer `ms` millisecondes : chaque échéance atteinte s'exécute à sa date, les plus anciennes d'abord. */
  readonly advance: (ms: number) => void;
};

type Pending = { readonly id: number; readonly at: number; readonly run: () => void };

export function createManualClock(): ManualClock {
  const state = { now: 0, sequence: 0, pending: [] as readonly Pending[] };
  const schedule: VisitSchedule = (run, ms) => {
    const id = state.sequence;
    state.sequence += 1;
    state.pending = [...state.pending, { id, at: state.now + Math.max(0, ms), run }];
    return () => {
      state.pending = state.pending.filter((entry) => entry.id !== id);
    };
  };
  const nextDue = (until: number): Pending | undefined =>
    state.pending
      .filter((entry) => entry.at <= until)
      .reduce<Pending | undefined>((earliest, entry) => (earliest === undefined || entry.at < earliest.at ? entry : earliest), undefined);
  const advance = (ms: number): void => {
    const until = state.now + ms;
    for (let due = nextDue(until); due !== undefined; due = nextDue(until)) {
      const { id, at, run } = due;
      state.pending = state.pending.filter((entry) => entry.id !== id);
      state.now = at;
      run();
    }
    state.now = until;
  };
  return { schedule, advance };
}
