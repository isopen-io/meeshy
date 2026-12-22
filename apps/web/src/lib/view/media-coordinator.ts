/**
 * LE COORDINATEUR DE MÉDIA (#5805, renommé #6221 étape 0) — miroir de
 * `ConversationAudioCoordinator.play()` (`apps/ios/Meeshy/Features/Main/Services/
 * ConversationAudioCoordinator.swift:155-171, 543-547`) : UN SEUL média actif à
 * la fois, jamais une file (la file d'enchaînement iOS reste hors tranche).
 * `claim(id, pause)` enregistre le rappel de PAUSE que le coordinateur appelle
 * s'il retire l'exclusivité à `id` au profit d'un autre — « jouer un média en
 * arrête un autre ».
 *
 * RENOMMÉ DE `audioCoordinator` (#6221, spécification « grille de médias »
 * §5 étape 0) : une VIDÉO qui réclamerait l'exclusivité auprès d'un
 * `audioCoordinator` porterait un nom qui MENT (directive porteur 3b, « le
 * vocabulaire est celui du contenu qu'il porte »). iOS tient DEUX
 * possesseurs (`ConversationAudioCoordinator`, `SharedAVPlayerManager`) parce
 * qu'`AVPlayer` et `AVAudioPlayer` sont deux API distinctes côté Apple ; le
 * web n'a qu'une seule primitive — `HTMLMediaElement`, la classe COMMUNE de
 * `<audio>` et `<video>` — donc un seul coordinateur suffit et doit le dire.
 *
 * `release(id)` ne fait RIEN si `id` n'est déjà plus l'actif : un widget
 * démonté ou mis en pause APRÈS avoir été remplacé ne doit jamais effacer
 * l'id du nouveau lecteur actif — c'est le défaut que `release('a')` après
 * `claim('b', …)` doit éviter (§4.4 b de la spécification #5805).
 *
 * `subscribe(listener)` ISOLE le re-rendu (miroir `AudioBubbleRouter.swift:28-40`,
 * qui ne s'abonne qu'à `activeContext.map { … }.removeDuplicates()`, JAMAIS
 * aux ticks à 20 Hz) : un abonné n'est notifié QUE lorsque `active()` change
 * de valeur, jamais sur un `claim` redondant — c'est ce qui laisse N bulles
 * de média ne PAS re-rendre au rythme de la lecture d'une seule d'entre elles
 * (§ 7.2 de la spécification #5805, « aucun re-rendu des rangées VOISINES »).
 */
export type MediaCoordinator = {
  /**
   * Prend l'exclusivité pour `id` ; appelle le `pause` PRÉCÉDEMMENT enregistré si un autre id était actif. `resume`
   * (facultatif) relance ce média à la fin d'une interruption (`interrupt`) : sans lui, il reste en pause.
   */
  readonly claim: (id: string, pause: () => void, resume?: () => void) => void;
  /**
   * Comme `claim`, mais le média recouvert n'est que SUSPENDU (#24200, jumelle de `MediaUnderVoiceHold` iOS) : quand
   * `id` se relâche, il reprend par son `resume`, ou retrouve son exclusivité s'il n'en a pas. Un `claim` ordinaire
   * pendant ce temps fait oublier le média recouvert ; un autre `claimOver` le garde.
   */
  readonly claimOver: (id: string, pause: () => void, resume?: () => void) => void;
  /** Relâche `id` — NO-OP si `id` n'est plus l'actif (déjà remplacé). */
  readonly release: (id: string) => void;
  readonly active: () => string | null;
  /** Notifié uniquement sur un CHANGEMENT de `active()`. Rend une fonction de désabonnement. */
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * **La voix d'un talkie interrompt ce qu'on écoutait** (#18822, jumelle de `TalkieListeningHold` iOS, #18820) : le
   * média actif se met en pause ; la fonction rendue termine l'interruption et le fait reprendre, sauf si un autre
   * média a été lancé entre-temps. Les interruptions se cumulent : la reprise attend la fin de la dernière.
   */
  readonly interrupt: () => () => void;
  readonly interrupted: () => boolean;
  /** Notifié au début et à la fin d'une interruption (une séance « Ensemble » s'y tait sans s'arrêter). */
  readonly subscribeInterruption: (listener: () => void) => () => void;
  /**
   * **Un appel qui sonne BAISSE le son sans l'arrêter** (jumelle de `RecordingPlaybackDucker.duck()` iOS) : les
   * lecteurs qui suivent (`followDucking`) baissent leur volume tant qu'une baisse tient. Les baisses se cumulent ; la
   * fonction rendue relâche la sienne, une seule fois.
   */
  readonly duck: () => () => void;
  readonly ducked: () => boolean;
  readonly subscribeDuck: (listener: () => void) => () => void;
};

export function createMediaCoordinator(): MediaCoordinator {
  let activeId: string | null = null;
  let activePause: (() => void) | null = null;
  let activeResume: (() => void) | null = null;
  let holds = 0;
  let suspendedResume: (() => void) | null = null;
  let overId: string | null = null;
  let covered: { readonly id: string; readonly pause: () => void; readonly resume: (() => void) | null } | null = null;
  const listeners = new Set<() => void>();
  const interruptionListeners = new Set<() => void>();
  const duckListeners = new Set<() => void>();
  let ducks = 0;

  const setActive = (id: string | null, pause: (() => void) | null, resume: (() => void) | null): void => {
    activeId = id;
    activePause = pause;
    activeResume = resume;
    for (const listener of listeners) listener();
  };
  const notifyInterruption = (): void => {
    for (const listener of interruptionListeners) listener();
  };

  return {
    claim(id, pause, resume) {
      // Idempotent (§4.4 c) : un second `claim` du même id ne rappelle rien
      // et ne notifie personne — ce n'est pas un CHANGEMENT d'actif.
      if (id === activeId) return;
      suspendedResume = null;
      overId = null;
      covered = null;
      const previousPause = activePause;
      setActive(id, pause, resume ?? null);
      previousPause?.();
    },
    claimOver(id, pause, resume) {
      if (id === activeId) return;
      suspendedResume = null;
      const previousPause = activePause;
      if (activeId !== null && activeId !== overId && activePause !== null) {
        covered = { id: activeId, pause: activePause, resume: activeResume };
      }
      overId = id;
      setActive(id, pause, resume ?? null);
      previousPause?.();
    },
    interrupt() {
      holds += 1;
      if (holds === 1) {
        const pause = activePause;
        suspendedResume = activeResume;
        if (activeId !== null) setActive(null, null, null);
        pause?.();
        notifyInterruption();
      }
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        holds -= 1;
        if (holds > 0) return;
        const resume = suspendedResume;
        suspendedResume = null;
        notifyInterruption();
        resume?.();
      };
    },
    duck() {
      ducks += 1;
      if (ducks === 1) for (const listener of duckListeners) listener();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        ducks -= 1;
        if (ducks === 0) for (const listener of duckListeners) listener();
      };
    },
    ducked: () => ducks > 0,
    subscribeDuck(listener) {
      duckListeners.add(listener);
      return () => {
        duckListeners.delete(listener);
      };
    },
    interrupted: () => holds > 0,
    subscribeInterruption(listener) {
      interruptionListeners.add(listener);
      return () => {
        interruptionListeners.delete(listener);
      };
    },
    release(id) {
      if (id !== activeId) return;
      const restored = id === overId ? covered : null;
      overId = null;
      covered = null;
      setActive(null, null, null);
      if (restored === null) return;
      if (restored.resume !== null) {
        restored.resume();
        return;
      }
      setActive(restored.id, restored.pause, null);
    },
    active: () => activeId,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * L'INSTANCE DE L'APPLICATION — un seul fil (le lecteur n'a qu'un appareil),
 * injectable en test (`useMediaPlayback({ coordinator })`) exactement comme
 * `RecorderEngine` l'est pour `useRecorder`.
 */
export const mediaCoordinator: MediaCoordinator = createMediaCoordinator();
