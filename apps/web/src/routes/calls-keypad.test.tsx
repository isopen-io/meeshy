import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';

import type { PersonSummary } from '@/lib/api/friend-requests';
import { presenceStore } from '@/lib/api/presence-store';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { CallDetail } from '@/lib/calls/call-detail';

import { CallDetailCard, CallDetailHeader, CallDetailSkeleton, CallDetailState, CallJoinPrompt } from './call-detail-parts';
import { KeypadCallFailed, KeypadField, KeypadHeader, KeypadPad, KeypadResult, KeypadStatusView } from './calls-keypad-parts';

/**
 * LE PAVÉ (#6454) ET LA FICHE D'UN APPEL (#6383) DESSINÉS — chaque pièce est
 * rendue sans DOM ni TanStack Query. Ces témoins disent ce qu'une capture ne
 * dit pas : où un résultat MÈNE, ce qu'un bouton ANNONCE au lecteur d'écran,
 * que chaque état a son texte, et que la fiche ne montre aucun numéro.
 */

const noop = () => undefined;
const NOW = new Date('2026-09-26T12:00:00.000Z');

const amina: PersonSummary = { id: 'u-amina', username: 'amina', displayName: 'Amina Diallo', avatar: null };

const detail = (overrides: Partial<CallDetail> = {}): CallDetail => ({
  callId: 'call-amina',
  conversationId: 'c-amina',
  name: 'Amina Diallo',
  avatar: null,
  isGroup: false,
  direction: 'incoming',
  media: 'video',
  startedAt: '2026-09-26T09:00:00.000Z',
  durationSec: 185,
  bytes: 46_400_000,
  reactions: [],
  participants: [],
  live: false,
  peerKey: 'u-amina',
  ...overrides,
});

const online = (userId: string) => act(() => presenceStore.getState().put(userId, { isOnline: true, lastActiveAt: new Date().toISOString() }));
afterEach(() => act(() => presenceStore.getState().clear()));
/* Les écritures dans la carte vivante passent par `act` : un abonné laissé par
   un autre fichier y est rendu sur-le-champ, jamais après le démontage du DOM. */
const globals = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

describe('le pavé', () => {
  test('un retour vers le journal et le titre', () => {
    const html = renderToStaticMarkup(<KeypadHeader language="fr" />);
    expect(html).toContain('href="/calls"');
    expect(html).toContain('Clavier');
  });

  test('le champ est nommé ; l’effacement n’apparaît qu’avec une saisie', () => {
    const empty = renderToStaticMarkup(<KeypadField language="fr" value="" onChange={noop} onDelete={noop} onClear={noop} />);
    expect(empty).toContain('aria-label="Numéro ou nom à rechercher"');
    expect(empty).toContain('placeholder="Numéro ou nom"');
    expect(empty).not.toContain('data-keypad-delete');
    const typed = renderToStaticMarkup(<KeypadField language="fr" value="+221" onChange={noop} onDelete={noop} onClear={noop} />);
    expect(typed).toContain('aria-label="Effacer"');
  });

  test('douze touches de 56 px, chacune nommée par son chiffre', () => {
    const html = renderToStaticMarkup(<KeypadPad onKey={noop} />);
    expect(html.match(/data-keypad-key=/g)?.length).toBe(12);
    expect(html).toContain('data-keypad-key="+"');
    expect(html).toContain('aria-label="0"');
    expect(html).toContain('size-14');
  });

  test('chaque état a son texte, et l’erreur se réessaie', () => {
    const idle = renderToStaticMarkup(<KeypadStatusView language="fr" status="idle" onRetry={noop} />);
    expect(idle).not.toContain('Composez');
    expect(idle).not.toContain('<p');
    expect(renderToStaticMarkup(<KeypadStatusView language="fr" status="searching" onRetry={noop} />)).toContain('Recherche…');
    const none = renderToStaticMarkup(<KeypadStatusView language="fr" status="none" onRetry={noop} />);
    expect(none).toContain('Aucun contact trouvé');
    expect(none).not.toContain('Vérifiez');
    expect(none.match(/<p/g)?.length).toBe(1);
    expect(renderToStaticMarkup(<KeypadStatusView language="fr" status="offline" onRetry={noop} />)).toContain('Hors ligne');
    const error = renderToStaticMarkup(<KeypadStatusView language="fr" status="error" onRetry={noop} />);
    expect(error).toContain('role="alert"');
    expect(error).toContain('data-keypad-retry');
    expect(idle).not.toContain('data-keypad-retry');
  });

  test('un résultat mène au profil et porte UN bouton d’appel nommé, qui ouvre le choix vocal / vidéo', () => {
    const html = renderToStaticMarkup(<KeypadResult language="fr" person={amina} onCall={noop} />);
    expect(html).toContain('href="/u/amina"');
    expect(html).toMatch(/<button[^>]*aria-label="Appeler Amina Diallo"[^>]*aria-haspopup="menu"/);
    expect(html).not.toContain('Appel vocal à Amina Diallo');
    expect(html).not.toContain('Appel vidéo à Amina Diallo');
    expect(html.match(/<button/g)?.length).toBe(1);
    expect(html).toContain('size-11');
  });

  test('pendant qu’un appel s’ouvre, le bouton touché le dit et tous se taisent ; hors ligne, rien ne s’appelle', () => {
    const busy = renderToStaticMarkup(<KeypadResult language="fr" person={amina} onCall={noop} busy="video" disabled />);
    expect(busy).toMatch(/<button[^>]*aria-busy="true"/);
    expect(busy).toMatch(/<button[^>]*disabled=""/);
    const idle = renderToStaticMarkup(<KeypadResult language="fr" person={amina} onCall={noop} busy={null} disabled />);
    expect(idle).not.toContain('aria-busy');
    expect(idle).toMatch(/<button[^>]*disabled=""/);
  });

  /* D-60 LEVÉE (#10955, #10956) : la présence d'un résultat est celle que la
     carte VIVANTE sert à ce lecteur, jamais celle d'une charge persistée. */
  test('un résultat peint la présence que la carte vivante sert, et rien sans elle', () => {
    expect(renderToStaticMarkup(<KeypadResult language="fr" person={amina} onCall={noop} />)).not.toContain('data-presence');
    online('u-amina');
    expect(renderToStaticMarkup(<KeypadResult language="fr" person={amina} onCall={noop} />)).toContain('data-presence="online"');
  });

  test('un résultat porte le contour équipé de la personne (#10946)', () => {
    const ringed: PersonSummary = { ...amina, ring: { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null } };
    expect(renderToStaticMarkup(<KeypadResult language="fr" person={ringed} onCall={noop} />)).toContain('data-avatar-ring="filet"');
  });

  test('chaque touche du pavé répond d’un haptique léger et d’un voile pressé', () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const typed: string[] = [];
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    act(() => root.render(<KeypadPad onKey={(digit) => typed.push(digit)} />));
    const five = el.querySelector<HTMLButtonElement>('[data-keypad-key="5"]');
    expect(five?.className).toContain('call-press');
    act(() => five?.click());
    expect(typed).toEqual(['5']);
    expect(cues).toEqual(['light']);
    act(() => root.unmount());
    el.remove();
    installHapticsDriver(null);
  });

  test('un appel qui n’a pas démarré se dit', () => {
    expect(renderToStaticMarkup(<KeypadCallFailed language="fr" />)).toContain('role="alert"');
  });
});

describe('la fiche d’un appel', () => {
  test('un retour vers le journal et le titre', () => {
    const html = renderToStaticMarkup(<CallDetailHeader language="fr" />);
    expect(html).toContain('href="/calls"');
    expect(html).toContain('Détail de l’appel');
  });

  test('le nom, la direction, deux rappels nommés, Type · Date · Durée · Données', () => {
    const html = renderToStaticMarkup(<CallDetailCard language="fr" detail={detail()} now={NOW} onCall={noop} />);
    expect(html).toContain('Amina Diallo');
    expect(html).toContain('data-call-detail-status="incoming"');
    expect(html).toContain('aria-label="Appel vocal à Amina Diallo"');
    expect(html).toContain('aria-label="Appel vidéo à Amina Diallo"');
    for (const field of ['type', 'date', 'duration', 'data']) expect(html).toContain(`data-call-detail-row="${field}"`);
    expect(html).toContain('44 Mo');
    expect(html).toContain('href="/c/c-amina"');
  });

  test('aucune ligne ne s’invente : sans octets, ni durée, ni date', () => {
    const html = renderToStaticMarkup(<CallDetailCard language="fr" detail={detail({ bytes: null, durationSec: 0, startedAt: null })} now={NOW} onCall={noop} />);
    expect(html).toContain('data-call-detail-row="type"');
    expect(html).not.toContain('data-call-detail-row="data"');
    expect(html).not.toContain('data-call-detail-row="duration"');
    expect(html).not.toContain('data-call-detail-row="date"');
  });

  test('le numéro du pair n’y paraît jamais (D-129)', () => {
    const html = renderToStaticMarkup(<CallDetailCard language="fr" detail={detail()} now={NOW} onCall={noop} />);
    expect(html).not.toMatch(/tel:|\+\d{6,}|Téléphone/);
  });

  test('les réactions de l’appel se lisent emoji × compte (#8439) ; sans réaction, pas de ligne', () => {
    const html = renderToStaticMarkup(<CallDetailCard language="fr" detail={detail({ reactions: [{ emoji: '👍', count: 3 }, { emoji: '🎉', count: 1 }] })} now={NOW} onCall={noop} />);
    expect(html).toContain('data-call-detail-row="reactions"');
    expect(html).toContain('Réactions');
    expect(html).toMatch(/👍 × (<!-- -->)?3/);
    expect(renderToStaticMarkup(<CallDetailCard language="fr" detail={detail()} now={NOW} onCall={noop} />)).not.toContain('data-call-detail-row="reactions"');
  });

  test('un appel de groupe nomme ses participants dans la fiche (#8066) ; un appel à deux, non', () => {
    const group = renderToStaticMarkup(
      <CallDetailCard
        language="fr"
        detail={detail({ name: 'Équipe', isGroup: true, participants: [{ name: 'Ada', avatar: 'ada.jpg' }, { name: 'Bruno', avatar: null }, { name: 'Chloé', avatar: null }] })}
        now={NOW}
        onCall={noop}
        viewerId="u-me"
      />,
    );
    expect(group).toMatch(/<section[^>]*aria-labelledby="[^"]+"[^>]*data-call-detail-row="participants"/);
    expect(group).toMatch(/<h3[^>]*>Participants<\/h3>/);
    const names = [...group.matchAll(/<li[^>]*data-call-detail-participant[^>]*>(.*?)<\/li>/g)].map((match) => (match[1] ?? '').replace(/<[^>]+>/g, ''));
    expect(names.map((name) => name.trim().endsWith('Ada') || name.trim().endsWith('Bruno') || name.trim().endsWith('Chloé'))).toEqual([true, true, true]);
    expect(group.indexOf('data-call-detail-row="participants"')).toBeGreaterThan(group.indexOf('</dl>'));
    expect(group.indexOf('data-call-detail-row="participants"')).toBeLessThan(group.indexOf('data-call-detail-network'));
    expect(renderToStaticMarkup(<CallDetailCard language="fr" detail={detail()} now={NOW} onCall={noop} />)).not.toContain('data-call-detail-row="participants"');
  });

  test('après l’appel, sa transcription se relit dans la fiche, sous ses détails (#8579) ; un appel manqué n’en a pas', () => {
    const html = renderToStaticMarkup(<CallDetailCard language="fr" detail={detail()} now={NOW} onCall={noop} />);
    expect(html).toContain('data-call-detail-transcript="call-amina"');
    expect(html.indexOf('data-call-detail-transcript')).toBeGreaterThan(html.indexOf('data-call-detail-row="type"'));
    expect(html.indexOf('data-call-detail-transcript')).toBeLessThan(html.indexOf('data-call-detail-open'));
    expect(renderToStaticMarkup(<CallDetailCard language="fr" detail={detail({ direction: 'missed' })} now={NOW} onCall={noop} />)).not.toContain('data-call-detail-transcript');
  });

  test('« Qualité et réseau » a sa place entre les détails et la transcription, relue pour le compte qui regarde (#8698)', () => {
    const html = renderToStaticMarkup(<CallDetailCard language="fr" detail={detail()} now={NOW} onCall={noop} viewerId="u-me" />);
    expect(html).toContain('data-call-detail-network="call-amina"');
    expect(html.indexOf('data-call-detail-network')).toBeGreaterThan(html.indexOf('data-call-detail-row="type"'));
    expect(html.indexOf('data-call-detail-network')).toBeLessThan(html.indexOf('data-call-detail-transcript'));
    expect(renderToStaticMarkup(<CallDetailCard language="fr" detail={detail()} now={NOW} onCall={noop} />)).not.toContain('data-call-detail-network');
  });

  test('la fiche d’un appel direct peint la présence servie du pair (#10956) ; un groupe, aucune', () => {
    online('u-amina');
    expect(renderToStaticMarkup(<CallDetailCard language="fr" detail={detail()} now={NOW} onCall={noop} />)).toContain('data-presence="online"');
    expect(renderToStaticMarkup(<CallDetailCard language="fr" detail={detail({ isGroup: true, peerKey: null })} now={NOW} onCall={noop} />)).not.toContain('data-presence');
  });

  test('rappeler depuis la fiche répond d’un haptique franc et d’un état pressé', () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const called: string[] = [];
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    act(() => root.render(<CallDetailCard language="fr" detail={detail()} now={NOW} onCall={(media) => called.push(media)} />));
    const video = el.querySelector<HTMLButtonElement>('[data-call-detail-redial="video"]');
    expect(video?.className).toContain('active:opacity-80');
    act(() => video?.click());
    expect(called).toEqual(['video']);
    expect(cues).toEqual(['medium']);
    act(() => root.unmount());
    el.remove();
    installHapticsDriver(null);
  });

  test('un appel manqué se lit sans la couleur', () => {
    const html = renderToStaticMarkup(<CallDetailCard language="fr" detail={detail({ direction: 'missed' })} now={NOW} onCall={noop} />);
    expect(html).toContain('data-call-detail-status="missed"');
    expect(html).toContain('Manqué');
  });

  test('introuvable, erreur réessayable, hors ligne, squelette', () => {
    expect(renderToStaticMarkup(<CallDetailState language="fr" kind="not-found" />)).toContain('Appel introuvable');
    expect(renderToStaticMarkup(<CallDetailState language="fr" kind="error" onRetry={noop} />)).toContain('data-call-detail-retry');
    expect(renderToStaticMarkup(<CallDetailState language="fr" kind="offline" />)).toContain('data-call-detail-state="offline"');
    expect(renderToStaticMarkup(<CallDetailSkeleton language="fr" />)).toContain('aria-busy="true"');
  });

  test('un appel vivant atteint par son adresse DEMANDE avant de rejoindre, et se nomme avec la personne', () => {
    const html = renderToStaticMarkup(<CallJoinPrompt language="fr" name="Kwame Mensah" media="video" onJoin={noop} onCancel={noop} />);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Rejoindre l’appel avec Kwame Mensah"');
    expect(html).toContain('data-call-join-prompt-action="join"');
    expect(html).toContain('data-call-join-prompt-action="cancel"');
  });
});

describe('la fiche se manie comme CallDetailSheet (#21935)', () => {
  test('un appel de groupe ne se rappelle pas depuis la fiche : « Ouvrir la conversation » y mène', () => {
    const html = renderToStaticMarkup(<CallDetailCard language="fr" detail={detail({ name: 'Équipe', isGroup: true, peerKey: null })} now={NOW} onCall={noop} />);
    expect(html).not.toContain('data-call-detail-redial');
    expect(html).toContain('data-call-detail-open');
  });

  test('hors ligne, les deux rappels sont éteints', () => {
    const html = renderToStaticMarkup(<CallDetailCard language="fr" detail={detail()} now={NOW} onCall={noop} online={false} />);
    expect(html.match(/<button[^>]*disabled=""[^>]*data-call-detail-redial/g)?.length).toBe(2);
  });

  test('chaque participant porte son avatar, sans présence, et son nom', () => {
    const html = renderToStaticMarkup(
      <CallDetailCard language="fr" detail={detail({ name: 'Équipe', isGroup: true, peerKey: null, participants: [{ name: 'Ada', avatar: 'ada.jpg' }, { name: 'Bruno', avatar: null }] })} now={NOW} onCall={noop} />,
    );
    const rows = [...html.matchAll(/<li[^>]*data-call-detail-participant[^>]*>.*?<\/li>/g)].map((match) => match[0]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('ada.jpg');
    expect(rows[0]).toContain('Ada');
    expect(rows[0]).toMatch(/class="[^"]*min-h-14/);
    expect(html).not.toContain('data-presence');
  });

  test('« Réactions » a sa colonne de glyphe, comme les autres rangées', () => {
    const html = renderToStaticMarkup(<CallDetailCard language="fr" detail={detail({ reactions: [{ emoji: '👍', count: 3 }] })} now={NOW} onCall={noop} />);
    const row = /<div[^>]*data-call-detail-row="reactions"[^>]*>(.*?)<\/div>/.exec(html)?.[1] ?? '';
    expect(row).toMatch(/^<span aria-hidden="true" class="grid w-6 shrink-0 place-items-center"/);
  });

  test('aucun filet sous la dernière rangée : le séparateur vit sur la liste', () => {
    const html = renderToStaticMarkup(<CallDetailCard language="fr" detail={detail()} now={NOW} onCall={noop} />);
    expect(html).not.toMatch(/data-call-detail-row="[^"]+"[^>]*style="[^"]*border-bottom/);
    expect(html).toMatch(/<dl class="[^"]*\[&amp;&gt;\*:not\(:last-child\)\]:border-b/);
  });

  test('le filet prend la teinte de séparateur de la carte, jamais l’encre du texte', () => {
    const html = renderToStaticMarkup(<CallDetailCard language="fr" detail={detail()} now={NOW} onCall={noop} />);
    expect(html).toMatch(/<dl class="[^"]*\[&amp;&gt;\*\]:\[border-color:inherit\][^"]*"[^>]*style="[^"]*border-color:color-mix\(in srgb, var\(--color-ios-ink-3\) 18%, transparent\)/);
  });

  test('le type se lit « Appel vidéo », avec sa majuscule', () => {
    const html = renderToStaticMarkup(<CallDetailCard language="fr" detail={detail()} now={NOW} onCall={noop} />);
    expect(html).toMatch(/data-call-detail-row="type".*?>Appel vidéo<\/dd>/);
  });

  test('« Rejoindre » vibre franchement et s’enfonce ; « Annuler » s’enfonce', () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const joined: number[] = [];
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    act(() => root.render(<CallJoinPrompt language="fr" name="Kwame" media="audio" onJoin={() => void joined.push(1)} onCancel={noop} />));
    const join = el.querySelector<HTMLButtonElement>('[data-call-join-prompt-action="join"]');
    const cancel = el.querySelector<HTMLButtonElement>('[data-call-join-prompt-action="cancel"]');
    expect(join?.className.split(' ')).toContain('call-press');
    expect(cancel?.className.split(' ')).toContain('call-press');
    act(() => join?.click());
    expect(joined).toEqual([1]);
    expect(cues).toEqual(['medium']);
    installHapticsDriver(null);
    act(() => root.unmount());
    el.remove();
  });
});

describe('le pavé répond au doigt et se tait au lecteur d’écran (#21935)', () => {
  test('Effacer s’enfonce et vibre légèrement ; le clic droit efface tout', () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const said: string[] = [];
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    act(() => root.render(<KeypadField language="fr" value="+221" onChange={noop} onDelete={() => void said.push('delete')} onClear={() => void said.push('clear')} />));
    const erase = el.querySelector<HTMLButtonElement>('[data-keypad-delete]');
    expect(erase?.className.split(' ')).toContain('call-press');
    act(() => erase?.click());
    expect(said).toEqual(['delete']);
    expect(cues).toEqual(['light']);
    act(() => erase?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    expect(said).toEqual(['delete', 'clear']);
    act(() => erase?.click());
    expect(said).toEqual(['delete', 'clear']);
    installHapticsDriver(null);
    act(() => root.unmount());
    el.remove();
  });

  test('la zone des résultats ne relit pas toute la liste à chaque frappe : seuls l’état et l’échec s’annoncent', () => {
    const source = readFileSync(new URL('./calls-keypad.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/id="contenu"[^>]*aria-live/);
  });
});
