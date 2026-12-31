import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { pendingAttachmentOf } from '@/lib/send/attachments';
import { MIN_SENDABLE_DURATION_MS, type RecorderState } from '@/lib/view/use-recorder';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { readFileSync } from 'node:fs';

import ComposerTray from './composer-tray';

/**
 * LA BARRE D'ENREGISTREMENT (revue-correction #5668) — elle n'avait AUCUN
 * témoin : `composer.test.tsx` ne l'atteint pas (le micro y refuse toujours)
 * et `use-recorder.test.tsx` teste le HOOK, jamais la vue. Ses trois boutons
 * — annuler, arrêter-et-joindre, envoyer — étaient donc du code que rien ne
 * mesurait, alors que ce sont eux qui portent le SEUIL de 0,5 s.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

const stateOf = (durationMs: number): RecorderState => ({ status: 'recording', durationMs, levels: [0.2, 0.6] });

function mountBar(durationMs: number, gestures: { cancel?: () => void; stop?: () => void; send?: () => void } = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <ComposerTray
        variant="recording-bar"
        recorderState={stateOf(durationMs)}
        onCancelRecording={gestures.cancel ?? (() => {})}
        onStopToTray={gestures.stop ?? (() => {})}
        onSendRecording={gestures.send ?? (() => {})}
      />,
    );
  });
  return container;
}

describe('RecordingBar — le seuil de 0,5 s (#5668, revue-correction)', () => {
  /**
   * MIROIR EXACT d'iOS : `guard canSend else { HapticFeedback.error(); return }`
   * (`UniversalComposerBar+Recording.swift:212-216`, `:245-249`) —
   * l'enregistrement CONTINUE. La version livrée appelait les gestes, dont le
   * hook rend `null` sous le seuil : le tap DÉTRUISAIT l'enregistrement.
   */
  test('sous le seuil, « arrêter » et « envoyer » ne font RIEN (l’enregistrement n’est pas détruit)', () => {
    let stops = 0;
    let sends = 0;
    const el = mountBar(MIN_SENDABLE_DURATION_MS - 1, { stop: () => (stops += 1), send: () => (sends += 1) });

    act(() => {
      el.querySelector<HTMLButtonElement>('[aria-label="Arrêter et ajouter aux pièces jointes"]')!.click();
      el.querySelector<HTMLButtonElement>('[aria-label="Envoyer le message vocal"]')!.click();
    });

    expect(stops).toBe(0);
    expect(sends).toBe(0);
    expect(el.querySelector('[aria-label="Envoyer le message vocal"]')?.getAttribute('aria-disabled')).toBe('true');
    expect(el.querySelector('[aria-label="Envoyer le message vocal"]')?.getAttribute('title')).toContain(
      'Maintenez encore',
    );
  });

  test('au-dessus du seuil, les deux gestes partent, et « annuler » part TOUJOURS', () => {
    let stops = 0;
    let sends = 0;
    let cancels = 0;
    const el = mountBar(MIN_SENDABLE_DURATION_MS, {
      stop: () => (stops += 1),
      send: () => (sends += 1),
      cancel: () => (cancels += 1),
    });

    act(() => {
      el.querySelector<HTMLButtonElement>('[aria-label="Arrêter et ajouter aux pièces jointes"]')!.click();
      el.querySelector<HTMLButtonElement>('[aria-label="Envoyer le message vocal"]')!.click();
      el.querySelector<HTMLButtonElement>('[aria-label="Annuler l’enregistrement"]')!.click();
    });

    expect(stops).toBe(1);
    expect(sends).toBe(1);
    expect(cancels).toBe(1);
    expect(el.querySelector('[aria-label="Envoyer le message vocal"]')?.hasAttribute('aria-disabled')).toBe(false);
  });

  /**
   * `aria-label` sur le groupe du minuteur REMPLAÇAIT son contenu : le lecteur
   * d'écran disait « Enregistrement en cours » et JAMAIS la durée — la seule
   * information que cette bande porte. iOS sert les deux
   * (`accessibilityLabel` + `accessibilityValue`, `:206-209`).
   */
  test('la durée est ÉCRITE pour l’œil (`1:05`) ET PRONONÇABLE pour le lecteur d’écran (`1 min 5 s`)', () => {
    const el = mountBar(65_000);
    const timer = el.querySelector('[role="timer"]')!;
    expect(timer.textContent).toContain('1:05');
    expect(timer.textContent).toContain('1 min 5 s');
    // Rien ne doit MASQUER ce contenu par un nom accessible calculé ailleurs.
    expect(timer.hasAttribute('aria-label')).toBe(false);
  });

  /**
   * #20606 (moitié `composer-tray`) — l'œil ET l'oreille PLANCHENT la durée,
   * comme le socle `formatMediaTime` (`lib/view/seek-track.ts`) et iOS
   * (`MediaFormat.duration`, défaut `rounding: .down`). Avant : `Math.round`
   * — à .5 s le minuteur AVANÇAIT d'une seconde l'œil ET l'oreille. Axe
   * discriminant : une fraction ≥ .5 s (90 500 ms), où `floor` (90) et `round`
   * (91) divergent — le cas 65 000 ms ci-dessus est entier, floor == round.
   */
  test('à la demi-seconde, l’œil et l’oreille planchent ensemble (`1:30` / `1 min 30 s`, jamais `:31`)', () => {
    const el = mountBar(90_500);
    const timer = el.querySelector('[role="timer"]')!;
    expect(timer.textContent).toContain('1:30');
    expect(timer.textContent).toContain('1 min 30 s');
    expect(timer.textContent).not.toContain('1:31');
    expect(timer.textContent).not.toContain('1 min 31 s');
  });
});

describe('RecordingBar — chaque geste se sent, comme iOS', () => {
  const listen = (): HapticCue[] => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    return cues;
  };

  test('annuler vibre léger, arrêter vers le tiroir vibre moyen, envoyer confirme et rebondit', () => {
    const cues = listen();
    const el = mountBar(MIN_SENDABLE_DURATION_MS);
    const send = el.querySelector<HTMLButtonElement>('[aria-label="Envoyer le message vocal"]');
    const played: Keyframe[][] = [];
    if (send !== null) {
      const inherited = send.animate.bind(send);
      send.animate = (keyframes, options) => (played.push(keyframes as Keyframe[]), inherited(keyframes, options));
    }
    act(() => el.querySelector<HTMLButtonElement>('[aria-label="Annuler l’enregistrement"]')?.click());
    act(() => el.querySelector<HTMLButtonElement>('[aria-label="Arrêter et ajouter aux pièces jointes"]')?.click());
    act(() => send?.click());
    installHapticsDriver(null);
    expect(cues).toEqual(['light', 'medium', 'light']);
    expect(played[0]?.map((frame) => frame.transform)).toEqual(['scale(0.92)', 'scale(1.06)', 'scale(1)']);
  });

  test('sous le seuil, toucher arrêter ou envoyer avertit au lieu de rester muet', () => {
    const cues = listen();
    const el = mountBar(MIN_SENDABLE_DURATION_MS - 1);
    act(() => el.querySelector<HTMLButtonElement>('[aria-label="Arrêter et ajouter aux pièces jointes"]')?.click());
    act(() => el.querySelector<HTMLButtonElement>('[aria-label="Envoyer le message vocal"]')?.click());
    installHapticsDriver(null);
    expect(cues).toEqual(['warning', 'warning']);
  });

  test('les deux disques s’allument en fondu, et la bande entre comme la bande de réponse', () => {
    const el = mountBar(MIN_SENDABLE_DURATION_MS);
    const send = el.querySelector<HTMLElement>('[aria-label="Envoyer le message vocal"]');
    expect(send?.className).toContain('transition-opacity');
    expect(el.querySelector('[data-composer-recording]')).not.toBeNull();
    const css = readFileSync(new URL('../styles/thread-composer.css', import.meta.url), 'utf8');
    expect(/([^{}]*)\{\s*animation:\s*composer-reply-in/.exec(css)?.[1] ?? '').toContain('[data-composer-recording]');
    expect(/prefers-reduced-motion: reduce\)\s*\{([^}]*)\{\s*animation-name:\s*composer-reply-fade/.exec(css)?.[1] ?? '').toContain('[data-composer-recording]');
  });
});

describe('ComposerTray — la bande d’avertissement (#5668, revue-correction)', () => {
  const mountNotice = (notice: { message: string; onRetry?: () => void; onDismiss: () => void }) => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <ComposerTray variant="above" pending={[]} onRemove={() => {}} notice={notice} place={null} onRemovePlace={() => {}} />,
      );
    });
    return container;
  };

  test('« Fermer » existe TOUJOURS ; « Réessayer » seulement quand le geste se rejoue', () => {
    let dismissed = 0;
    const el = mountNotice({ message: 'Micro indisponible sur ce navigateur', onDismiss: () => (dismissed += 1) });

    expect(el.textContent).not.toContain('Réessayer');
    act(() => {
      el.querySelector<HTMLButtonElement>('[aria-label="Fermer l’avertissement"]')!.click();
    });
    expect(dismissed).toBe(1);
  });

  test('la bande est annoncée sans voler le focus (`role="status"`)', () => {
    const el = mountNotice({ message: 'Micro refusé', onRetry: () => {}, onDismiss: () => {} });
    expect(el.querySelector('[role="status"]')).not.toBeNull();
    expect(el.textContent).toContain('Réessayer');
  });
});

describe('ComposerTray — chaque pièce porte « Éditer » en son centre (#9119)', () => {
  const fileOf = (name: string, type: string) => new File([new Uint8Array([1])], name, { type });

  function mountAbove(files: readonly File[]) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <ComposerTray
          variant="above"
          pending={files.map((file) => pendingAttachmentOf(file))}
          onRemove={() => {}}
          onReplace={() => {}}
          notice={null}
          place={null}
          onRemovePlace={() => {}}
        />,
      );
    });
    return container;
  }

  test('image, vidéo, audio : le geste est « Éditer », le glyphe est au CENTRE ; un fichier : rien', () => {
    const el = mountAbove([fileOf('plage.png', 'image/png'), fileOf('clip.mp4', 'video/mp4'), fileOf('note.webm', 'audio/webm'), fileOf('notes.pdf', 'application/pdf')]);
    const edits = [...el.querySelectorAll('[data-composer-edit]')];
    expect(edits.map((button) => button.getAttribute('aria-label'))).toEqual(['Éditer plage.png', 'Éditer clip.mp4', 'Éditer note.webm']);
    for (const button of edits) {
      expect(button.querySelector('[data-pending-glyph="edit"]')).not.toBeNull();
    }
  });

  test('#9124, #9136 — toucher une VIDÉO ouvre la scène en retouche ; un audio ouvre sa COUPE, Fermer la referme', async () => {
    await import('./composer-retouch');
    const el = mountAbove([fileOf('clip.mp4', 'video/mp4'), fileOf('note.webm', 'audio/webm')]);
    const [video, audio] = [...el.querySelectorAll<HTMLButtonElement>('[data-composer-edit]')];
    act(() => video!.click());
    for (let tour = 0; tour < 50 && document.querySelector('[data-composer-retouch]') === null; tour += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    expect(document.querySelector('[data-composer-retouch]')).not.toBeNull();
    expect(document.querySelector('[data-composer-media-preview] video')).toBeNull();
    act(() => audio!.click());
    for (let tour = 0; tour < 50 && document.querySelector('[data-composer-audio-trim]') === null; tour += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    expect(document.querySelector('[data-composer-audio-trim] audio')).not.toBeNull();
    act(() => document.querySelector<HTMLButtonElement>('[data-audio-trim-cancel]')!.click());
    expect(document.querySelector('[data-composer-audio-trim]')).toBeNull();
  });
  test('#21529 — l’aperçu d’un son joint : lecteur à l’encre sur le fond média, Fermer en verre du kit, ancré en fin de ligne', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(<ComposerTray variant="above" pending={[pendingAttachmentOf(fileOf('note.webm', 'audio/webm'))]} onRemove={() => {}} notice={null} place={null} onRemovePlace={() => {}} />);
    });
    act(() => container.querySelector<HTMLButtonElement>('[data-composer-edit]')!.click());
    const preview = document.querySelector('[data-composer-media-preview]');
    expect(preview?.querySelector('[data-kit-play-ring-toggle]')?.getAttribute('data-surface')).toBe('ink');
    const close = preview?.querySelector<HTMLButtonElement>('[data-composer-media-preview-close]');
    expect(close?.getAttribute('aria-label')).toBe('Fermer');
    expect(close?.className).toContain('kit-btn');
    expect(close?.className).not.toContain('text-white');
    expect(close?.parentElement?.className).toContain('end-3');
    act(() => close!.click());
    expect(document.querySelector('[data-composer-media-preview]')).toBeNull();
  });
});

describe('ComposerTray — les pièces en attente entrent, se retirent en se sentant, et montent sans relayout', () => {
  const fileOf = (name: string, type: string) => new File([new Uint8Array([1])], name, { type });
  const place = { latitude: 5.3364, longitude: -4.0267 };

  function mountTray(options: { readonly part?: number | null } = {}) {
    const removed: string[] = [];
    const pending = [pendingAttachmentOf(fileOf('plage.png', 'image/png'))];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <ComposerTray
          variant="above"
          pending={pending}
          onRemove={(id) => removed.push(id)}
          notice={null}
          place={place}
          onRemovePlace={() => removed.push('place')}
          {...(options.part === undefined ? {} : { uploading: new Map([[pending[0]?.localId ?? '', options.part]]) })}
        />,
      );
    });
    return { el: container, removed };
  }

  test('retirer une pièce ou le lieu vibre léger', () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const { el, removed } = mountTray();
    act(() => el.querySelector<HTMLButtonElement>('[data-pending-tile] button[aria-label^="Retirer"], [data-pending-tile] button[aria-label^="Supprimer"]')?.click());
    act(() => el.querySelector<HTMLButtonElement>('[data-composer-place] button')?.click());
    installHapticsDriver(null);
    expect(removed).toHaveLength(2);
    expect(cues).toEqual(['light', 'light']);
  });

  test('#26812 — la montée d’une pièce est le CERCLE du kit, à sa part, nommé par le fichier', () => {
    const { el } = mountTray({ part: 0.5 });
    const ring = el.querySelector<HTMLElement>('[role="progressbar"]');
    expect(ring?.hasAttribute('data-kit-progress-ring')).toBe(true);
    expect(ring?.getAttribute('data-form')).toBe('determinate');
    expect(ring?.getAttribute('aria-valuenow')).toBe('50');
    expect(ring?.getAttribute('aria-label')).toBe('plage.png');
  });

  test('#26812 — une pièce qui se prépare (compression) tourne sans part, puis repart de sa part', () => {
    const { el } = mountTray({ part: null });
    const ring = el.querySelector<HTMLElement>('[role="progressbar"]');
    expect(ring?.getAttribute('data-form')).toBe('indeterminate');
    expect(ring?.hasAttribute('aria-valuenow')).toBe(false);
    expect(ring?.getAttribute('aria-valuetext')).toBe('Chargement…');
  });

  test('chaque vignette entre en pop, en fondu seul sous mouvement réduit', () => {
    const css = readFileSync(new URL('../styles/thread-composer.css', import.meta.url), 'utf8');
    expect(/([^{}]*)\{\s*animation:\s*composer-reply-in/.exec(css)?.[1] ?? '').toContain('[data-pending-tile]');
    expect(/prefers-reduced-motion: reduce\)\s*\{([^}]*)\{\s*animation-name:\s*composer-reply-fade/.exec(css)?.[1] ?? '').toContain('[data-pending-tile]');
  });
});

describe('ComposerTray — le décodage se voit, et un média illisible ne laisse pas un carré vide (#26812)', () => {
  function mountOne(file: File) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <ComposerTray variant="above" pending={[pendingAttachmentOf(file)]} onRemove={() => {}} onReplace={() => {}} notice={null} place={null} onRemovePlace={() => {}} />,
      );
    });
    return container;
  }
  const decoding = (el: ParentNode) => el.querySelector('[data-pending-decoding]');
  const fire = (target: Element | null, type: string) => act(() => void target?.dispatchEvent(new Event(type)));

  test('une image porte un cercle jusqu’à ce qu’elle soit peinte', () => {
    const el = mountOne(new File([new Uint8Array([1])], 'plage.png', { type: 'image/png' }));
    expect(decoding(el)?.querySelector('[data-kit-progress-ring]')?.getAttribute('data-form')).toBe('indeterminate');
    fire(el.querySelector('[data-pending-tile] img'), 'load');
    expect(decoding(el)).toBeNull();
  });

  test('une vidéo porte un cercle jusqu’à sa première image', () => {
    const el = mountOne(new File([new Uint8Array([1])], 'clip.mp4', { type: 'video/mp4' }));
    expect(decoding(el)).not.toBeNull();
    fire(el.querySelector('[data-pending-tile] video'), 'loadedmetadata');
    expect(decoding(el)).toBeNull();
  });

  test('une vidéo illisible montre son glyphe, sans cercle ni « Éditer »', () => {
    const el = mountOne(new File([new Uint8Array([1])], 'clip.mov', { type: 'video/quicktime' }));
    fire(el.querySelector('[data-pending-tile] video'), 'error');
    expect(el.querySelector('[data-pending-tile] video')).toBeNull();
    expect(el.querySelector('[data-pending-kind="video"] svg')).not.toBeNull();
    expect(decoding(el)).toBeNull();
    expect(el.querySelector('[data-composer-edit]')).toBeNull();
  });

  test('un son ou un fichier n’a rien à décoder : aucun cercle', () => {
    const el = mountOne(new File([new Uint8Array([1])], 'notes.pdf', { type: 'application/pdf' }));
    expect(decoding(el)).toBeNull();
  });
});
