import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadPillMotion } from '@/lib/calls/use-pill-motion';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { callNoticeStore, callReactionStore } from '@/lib/calls/call-control-state';
import { callPlaqueStore, clearPlaques } from '@/lib/calls/call-plaque-store';
import type { CallModeration } from '@/lib/calls/call-moderation';
import type { ActiveCall, CallMember } from '@/lib/calls/call-store';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadCallRecordingCatalog, translateCallRecording } from '@/lib/i18n-call-recording-catalog';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { callRoundDiameter, callRoundTone } from '@/test-support/call-round';

import { CallModerationMenu } from './call-moderation-menu';
import { CallButton } from './call-glass-button';
import { CallRecordChoice, CallReactionPalette } from './call-control-panels';
import { CallScreen, loadColdCallViews } from './call-screen';

/**
 * LES CONTRÔLES D'UN APPEL EN COURS, À L'ÉCRAN (#8433, #8438, #8439, #8437) —
 * « Ajouter » et « Réagir » dans les actions, le choix de ce qu'on enregistre,
 * le menu de modération, les réactions qui montent et le mot d'un contrôle.
 * Chaque bouton a un effet : ces témoins le vérifient par ce qui s'ouvre ou
 * part, jamais par la seule présence.
 */

const GLYPHS = { more: '…', mute: 'm', remove: 'r' };

/* La phrase « scellé », comme l'écran la remet au panneau après chargement du catalogue d'enregistrement. */
const sealed = (language: Parameters<typeof translateCallRecording>[0]): string => translateCallRecording(language, 'callRecording.sealed');

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

/* Les rangées d'actions vivent dans leur chunk (`call-control-actions.tsx`) : un premier rendu en amorce le chargement, et les témoins lisent ensuite l'écran comme l'utilisateur, le chunk arrivé. */
beforeAll(async () => {
  await loadPillMotion();
  await loadCallControlsCatalog('fr');
  await loadCallRecordingCatalog('fr');
  await loadColdCallViews();
  renderToStaticMarkup(<CallScreen call={call()} canShare initiallyExpanded />);
  await import('./call-control-actions');
  await import('./call-rails');
  await new Promise((resolve) => setTimeout(resolve, 0));
  /* Les rails du duo sont un chunk à part (`call-rails.tsx`) : le cadre arrivé, un second rendu amorce le contenu d'un rail. */
  renderToStaticMarkup(<CallScreen call={call()} canShare initiallyExpanded />);
  await new Promise((resolve) => setTimeout(resolve, 0));
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  callReactionStore.setState({ bursts: [] });
  callNoticeStore.setState({ notice: null, seq: 0 });
  clearPlaques();
});

const member = (userId: string, name: string, overrides: Partial<CallMember> = {}): CallMember => ({
  userId,
  name,
  avatar: null,
  micMuted: false,
  cameraOn: false,
  screenSharing: false,
  weakNetwork: false,
  capturing: false,
  link: 'connected',
  ...overrides,
});

const call = (overrides: Partial<ActiveCall> = {}): ActiveCall => ({
  callId: 'call-1',
  conversationId: 'c-1',
  media: 'audio',
  direction: 'outgoing',
  isGroup: false,
  title: 'Nadia',
  avatar: null,
  callerName: null,
  phase: { kind: 'connected' },
  connectedAt: 0,
  endedDurationSec: null,
  micMuted: false,
  cameraOn: false,
  facing: 'user',
  screenSharing: false,
  members: { 'u-nadia': member('u-nadia', 'Nadia') },
  display: 'full',
  localStream: null,
  remoteStreams: {},
  captions: [],
  captionsMode: 'off',
  captionPeers: [],
  preview: null,
  previewed: false,
  transcription: 'idle',
  initiatorId: null,
  invitedBy: null,
  quality: null,
  ...overrides,
});

const mount = (node: React.ReactElement) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  /* Le double d'une sortie (`data-call-pill-ghost`) s'efface et part : il n'est pas le contenu. */
  const find = (selector: string) => [...document.body.querySelectorAll<HTMLElement>(selector)].find((node) => node.closest('[data-call-pill-ghost]') === null) ?? null;
  const press = (selector: string) => act(() => find(selector)?.click());
  const done = () => {
    act(() => root.unmount());
    host.remove();
  };
  return { host, find, press, done };
};

const settle = async (chunk: () => Promise<unknown>) => {
  await act(async () => {
    await chunk();
  });
  await act(async () => {});
};

describe('« Ajouter » et « Réagir » dans les actions de l’appel', () => {
  test('en duo le rail de l’appel les porte, en groupe la rangée de l’appel (#17327)', async () => {
    const duo = mount(<CallScreen call={call()} canShare initiallyExpanded />);
    expect(duo.find('[data-call-rail="call"] [data-call-control="invite"]')?.getAttribute('aria-label')).toBe('Ajouter des personnes à l’appel');
    expect(duo.find('[data-call-rail="call"] [data-call-control="react"]')?.getAttribute('aria-label')).toBe('Envoyer une réaction');
    duo.done();
    const group = mount(<CallScreen call={call({ isGroup: true, members: { 'u-nadia': member('u-nadia', 'Nadia'), 'u-bruno': member('u-bruno', 'Bruno') } })} canShare initiallyExpanded />);
    await act(async () => {});
    expect(group.find('[data-call-row="call"] [data-call-control="invite"]')).not.toBeNull();
    expect(group.find('[data-call-row="call"] [data-call-control="react"]')).not.toBeNull();
    group.done();
  });

  test('« Réagir » ouvre la palette des huit réactions À LA PLACE des rangées ; ‹ les rend, un seul panneau à la fois (#8578)', async () => {
    const view = mount(<CallScreen call={call()} canShare initiallyExpanded />);
    view.press('[data-call-control="react"]');
    await settle(() => import('./call-control-panels'));
    expect(document.body.querySelectorAll('[data-call-react-panel] [data-call-react]')).toHaveLength(8);
    expect(view.find('[data-call-row]')).toBeNull();
    view.press('[data-panel-back]');
    expect(view.find('[data-call-react-panel]')).toBeNull();
    expect(view.find('[data-call-control="react"]')?.getAttribute('aria-expanded')).toBe('false');
    view.press('[data-call-record]');
    await settle(() => import('./call-control-panels'));
    expect(view.find('[data-call-record-choice]')).not.toBeNull();
    expect(view.find('[data-call-react-panel]')).toBeNull();
    view.press('[data-panel-close]');
    expect(view.find('[data-call-record-choice]')).toBeNull();
    expect(view.find('[data-call-row]')).toBeNull();
    view.done();
  });

  test('« Ajouter » ouvre la liste : moi, chaque participant, et une invitée qui sonne', async () => {
    const view = mount(<CallScreen call={call({ isGroup: true, members: { 'u-nadia': member('u-nadia', 'Nadia'), 'u-bruno': member('u-bruno', 'Bruno', { link: 'ringing' }) } })} canShare initiallyExpanded />);
    await act(async () => {});
    view.press('[data-call-control="invite"]');
    await settle(() => import('./call-people-sheet'));
    const sheet = view.find('[data-call-people-sheet]');
    expect(sheet).not.toBeNull();
    expect(sheet?.closest('[data-call-control-pill]')).toBeNull();
    expect(sheet?.closest('[role="dialog"][data-call-people-host]')).not.toBeNull();
    expect(view.find('[data-call-rail], [data-call-row]')).not.toBeNull();
    expect(sheet?.querySelector('[data-call-person="u-nadia"]')?.textContent).toContain('Nadia');
    expect(sheet?.querySelector('[data-call-person-ringing]')?.textContent).toContain('Sonne…');
    expect(sheet?.querySelector('[data-call-people-search]')).not.toBeNull();
    view.done();
  });

  test('l’invitation d’un appel de groupe dit qui invite', () => {
    const html = renderToStaticMarkup(<CallScreen call={call({ phase: { kind: 'incoming' }, direction: 'incoming', isGroup: true, callerName: 'Nadia', invitedBy: 'u-nadia' })} canShare />);
    expect(html).toContain('Nadia vous invite à un appel de groupe');
  });

  test('un appel de groupe qui sonne sans invitation dit qui appelle le groupe ; un duo qui sonne ne dit rien de plus', () => {
    const ringing = (overrides: Partial<ActiveCall>) => renderToStaticMarkup(<CallScreen call={call({ phase: { kind: 'incoming' }, direction: 'incoming', callerName: 'Nadia', ...overrides })} canShare />);
    const groupHtml = ringing({ isGroup: true });
    expect(groupHtml).toContain('Nadia appelle le groupe');
    expect(groupHtml).not.toContain('data-call-invited-by');
    const duoHtml = ringing({ isGroup: false });
    expect(duoHtml).not.toContain('appelle le groupe');
    expect(duoHtml).not.toContain('data-call-invited-by');
  });
});

describe('les panneaux « Réagir » et « Enregistrer »', () => {
  test('chaque réaction part aussitôt, et la palette reste ouverte pour enchaîner', () => {
    const sent: string[] = [];
    const view = mount(<CallReactionPalette Button={CallButton} id="p" closeGlyph="x" language="fr" onClose={() => undefined} react={(emoji) => sent.push(emoji)} />);
    view.press('[data-call-react="🎉"]');
    view.press('[data-call-react="👍"]');
    expect(sent).toEqual(['🎉', '👍']);
    expect(view.find('[data-call-react-panel]')).not.toBeNull();
    view.done();
  });

  test('une réaction s’enfonce sur le ressort de la pilule et vibre légèrement avant de partir', () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const view = mount(<CallReactionPalette Button={CallButton} id="p" closeGlyph="x" language="fr" onClose={() => undefined} react={() => undefined} />);
    const item = view.find('[data-call-react="🎉"]');
    expect(item?.className.split(' ')).toContain('call-button-press');
    expect(item?.className).not.toContain('active:scale');
    view.press('[data-call-react="🎉"]');
    expect(cues).toEqual(['light']);
    installHapticsDriver(null);
    view.done();
  });

  test('G3.2 — « Enregistrer l’appel » : titre centré, phrase d’accord, deux puces larges Audio | Vidéo, sans légende de rangée ni détail', () => {
    const view = mount(<CallRecordChoice Button={CallButton} id="r" closeGlyph="x" language="fr" onClose={() => undefined} request={() => undefined} allowed videoAvailable sealed={sealed} />);
    const group = view.find('[data-call-record-choice]');
    const title = group?.querySelector('h2');
    expect(title?.textContent).toBe('Enregistrer l’appel');
    expect(title?.className).toContain('text-center');
    expect(group?.textContent).toContain('Tout le monde doit accepter. L’enregistrement s’arrête si quelqu’un rejoint.');
    expect(group?.textContent).not.toContain('Que voulez-vous enregistrer');
    expect(view.find('[data-call-record-kind="audio"]')?.textContent).toBe('Audio');
    expect(view.find('[data-call-record-kind="video"]')?.textContent).toBe('Vidéo');
    expect(group?.querySelectorAll('[data-call-record-kind]')).toHaveLength(2);
    expect(group?.querySelector('[role="toolbar"] > span, [data-call-record-detail]')).toBeNull();
    view.done();
  });

  test('G3.6 — ‹ Retour et Fermer sont des disques de verre de 44 px, comme les boutons de la pilule', () => {
    const view = mount(<CallRecordChoice Button={CallButton} id="r" closeGlyph="x" language="fr" onClose={() => undefined} back={{ label: 'Retour', onPress: () => undefined }} request={() => undefined} allowed videoAvailable sealed={sealed} />);
    for (const selector of ['[data-panel-back]', '[data-panel-close]']) {
      const button = view.find(selector);
      expect(callRoundTone(button)).toBe('disc');
      expect(callRoundDiameter(button)).toBe('44px');
    }
    view.done();
  });

  test('« Vidéo » lance aussitôt la demande d’accord puis referme l’option ; sans canevas filmable, elle n’est pas offerte', () => {
    const asked: string[] = [];
    const closed: string[] = [];
    const view = mount(<CallRecordChoice Button={CallButton} id="r" closeGlyph="x" language="fr" onClose={() => closed.push('x')} request={(kind) => asked.push(kind)} allowed videoAvailable sealed={sealed} />);
    view.press('[data-call-record-kind="video"]');
    view.press('[data-call-record-kind="audio"]');
    expect(asked).toEqual(['video', 'audio']);
    expect(closed).toHaveLength(2);
    view.done();
    const bare = mount(<CallRecordChoice Button={CallButton} id="r" closeGlyph="x" language="fr" onClose={() => undefined} request={(kind) => asked.push(kind)} allowed videoAvailable={false} sealed={sealed} />);
    expect(bare.find('[data-call-record-kind="video"]')?.hasAttribute('disabled')).toBe(true);
    bare.done();
  });

  test('#12963 — conversation chiffrée de bout en bout : aucune puce, et la phrase dit pourquoi', () => {
    const view = mount(<CallRecordChoice Button={CallButton} id="r" closeGlyph="x" language="fr" onClose={() => undefined} request={() => undefined} allowed={false} videoAvailable sealed={sealed} />);
    expect(view.find('[data-call-record-kind]')).toBeNull();
    expect(view.find('[data-call-record-consent]')?.textContent).toContain('chiffrement de bout en bout');
    view.done();
  });
});

describe('le menu de modération', () => {
  const moderation = (log: string[]): CallModeration => ({ canModerate: () => true, mute: (id) => log.push(`mute:${id}`), remove: (id) => log.push(`remove:${id}`) });

  /* La couche fermée est inerte dès le geste, puis quitte l'écran au bout de son fondu (#18314). */
  const leaves = async (view: ReturnType<typeof mount>, selector: string) => {
    expect(view.find(selector)?.hasAttribute('inert')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 30));
    });
    expect(view.find(selector)).toBeNull();
  };

  test('« Couper le micro » part aussitôt ; un micro déjà coupé ne le propose plus', async () => {
    const log: string[] = [];
    const view = mount(<CallModerationMenu member={member('u-nadia', 'Nadia')} language="fr" moderation={moderation(log)} glyphs={GLYPHS} />);
    expect(view.find('[data-call-moderate]')?.getAttribute('aria-label')).toBe('Options pour Nadia');
    view.press('[data-call-moderate]');
    expect(view.find('[data-call-moderation-menu] [role="menuitem"]')?.textContent).toContain('Couper le micro');
    view.press('[data-call-mute]');
    expect(log).toEqual(['mute:u-nadia']);
    await leaves(view, '[data-call-moderation-menu]');
    view.done();
    const muted = mount(<CallModerationMenu member={member('u-nadia', 'Nadia', { micMuted: true })} language="fr" moderation={moderation(log)} glyphs={GLYPHS} />);
    muted.press('[data-call-moderate]');
    expect(muted.find('[data-call-mute]')).toBeNull();
    expect(muted.find('[data-call-moderation-menu]')?.textContent).toContain('Micro coupé');
    muted.done();
  });

  test('le menu n’est posé que chez qui modère, et pour les seuls pairs qu’il peut modérer', async () => {
    const peers = { 'u-nadia': member('u-nadia', 'Nadia'), 'u-bruno': member('u-bruno', 'Bruno') };
    const { CallGrid } = await import('./call-grid');
    const { CALL_GRID_KIT } = await import('./call-stage');
    const only = (id: string): CallModeration => ({ canModerate: (userId) => userId === id, mute: () => undefined, remove: () => undefined });
    const view = mount(<CallGrid kit={CALL_GRID_KIT} members={Object.values(peers)} remoteStreams={{}} self={{ stream: null, cameraOn: false, mirrored: true, micMuted: false }} choice={null} onChoose={() => undefined} fullScreen="off" onFullScreen={() => undefined} moderation={only('u-bruno')} language="fr" />);
    await settle(() => import('./call-moderation-menu'));
    expect(view.find('[data-call-moderate="u-bruno"]')).not.toBeNull();
    expect(view.find('[data-call-moderate="u-nadia"]')).toBeNull();
    expect(view.find('[data-call-moderate="u-bruno"]')?.getAttribute('aria-label')).toBe('Options pour Bruno');
    view.done();
    const spotlight = mount(<CallGrid kit={CALL_GRID_KIT} members={Object.values(peers)} remoteStreams={{}} self={{ stream: null, cameraOn: false, mirrored: true, micMuted: false }} choice={{ kind: 'member', userId: 'u-bruno' }} onChoose={() => undefined} fullScreen="off" onFullScreen={() => undefined} moderation={only('u-bruno')} language="fr" />);
    await settle(() => import('./call-moderation-menu'));
    expect(spotlight.find('[data-call-spotlight] [data-call-moderate="u-bruno"]')).not.toBeNull();
    spotlight.done();
    const plain = mount(<CallGrid kit={CALL_GRID_KIT} members={Object.values(peers)} remoteStreams={{}} self={{ stream: null, cameraOn: false, mirrored: true, micMuted: false }} choice={null} onChoose={() => undefined} fullScreen="off" onFullScreen={() => undefined} moderation={null} language="fr" />);
    expect(plain.find('[data-call-moderate]')).toBeNull();
    plain.done();
  });

  test('« Retirer de l’appel » demande confirmation ; Annuler ne retire personne', async () => {
    const log: string[] = [];
    const view = mount(<CallModerationMenu member={member('u-nadia', 'Nadia')} language="fr" moderation={moderation(log)} glyphs={GLYPHS} />);
    view.press('[data-call-moderate]');
    view.press('[data-call-remove]');
    expect(view.find('[role="alertdialog"]')?.textContent).toContain('Retirer Nadia de l’appel ?');
    view.press('[data-call-remove-cancel]');
    expect(log).toEqual([]);
    view.press('[data-call-moderate]');
    view.press('[data-call-remove]');
    view.press('[data-call-remove-confirm-do]');
    expect(log).toEqual(['remove:u-nadia']);
    await leaves(view, '[role="alertdialog"]');
    view.done();
  });

  test('Échap referme le menu et rend le focus au bouton', async () => {
    const view = mount(<CallModerationMenu member={member('u-nadia', 'Nadia')} language="fr" moderation={moderation([])} glyphs={GLYPHS} />);
    view.press('[data-call-moderate]');
    act(() => view.find('[data-call-moderation-menu]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(document.activeElement?.getAttribute('data-call-moderate')).toBe('u-nadia');
    await leaves(view, '[data-call-moderation-menu]');
    expect(document.activeElement?.getAttribute('data-call-moderate')).toBe('u-nadia');
    view.done();
  });

  /**
   * LE RETOUR ANDROID REFERME LE MENU, PUIS L'ALERTE (#8504) — dans la coque,
   * le bouton retour est un `popstate`. Sans `useBackDismiss`, le menu et
   * l'alerte restaient ouverts pendant que le retour faisait reculer la page
   * sous l'écran d'appel ; Échap les refermait sur le web.
   */
  test('le retour matériel referme le menu, puis l’alerte, sans retirer personne', async () => {
    const log: string[] = [];
    const view = mount(<CallModerationMenu member={member('u-nadia', 'Nadia')} language="fr" moderation={moderation(log)} glyphs={GLYPHS} />);
    view.press('[data-call-moderate]');
    expect(typeof (window.history.state as { backDismiss?: unknown } | null)?.backDismiss).toBe('string');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await leaves(view, '[data-call-moderation-menu]');
    view.press('[data-call-moderate]');
    view.press('[data-call-remove]');
    expect(view.find('[role="alertdialog"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await leaves(view, '[role="alertdialog"]');
    expect(log).toEqual([]);
    view.done();
  });
});

describe('les réactions qui montent et le mot d’un contrôle', () => {
  test('une réaction reçue montre son émoji et le nom de qui l’a envoyée, et se dit au lecteur d’écran', async () => {
    const view = mount(<CallScreen call={call()} canShare />);
    await settle(() => import('./call-control-overlays'));
    act(() => callReactionStore.setState({ bursts: [{ id: 1, emoji: '🔥', userId: 'u-nadia', lane: 0.5 }] }));
    expect(view.find('[data-call-reaction="🔥"]')?.textContent).toContain('Nadia');
    expect(view.find('[data-call-reactions] [role="status"]')?.textContent).toBe('Nadia a réagi 🔥');
    act(() => callReactionStore.setState({ bursts: [{ id: 2, emoji: '👏', userId: null, lane: 0.3 }] }));
    expect(view.find('[data-call-reactions] [role="status"]')?.textContent).toBe('Vous avez réagi 👏');
    view.done();
  });

  test('« Nadia a coupé votre micro » passe par la plaque de la pilule, dite en statut ; un échec de mon geste s’annonce en alerte', async () => {
    const view = mount(<CallScreen call={call()} canShare />);
    await settle(() => import('./call-control-overlays'));
    await settle(() => import('./call-plaque-row'));
    act(() => callNoticeStore.setState({ notice: { kind: 'muted-by', byUserId: 'u-nadia' }, seq: 1 }));
    await settle(() => import('./call-plaque-row'));
    expect(view.find('[data-call-control-pill] [data-call-plaque="controls.notice"] [data-call-plaque-words]')?.textContent).toBe('Nadia a coupé votre micro');
    expect(view.find('[data-call-plaque-status]')?.textContent).toBe('Nadia a coupé votre micro');
    expect(view.find('[data-call-plaque-alert]')?.textContent).toBe('');
    act(() => callNoticeStore.setState({ notice: { kind: 'invite-failed', code: 'NOT_A_CONTACT', name: 'Bruno' }, seq: 2 }));
    expect(view.find('[data-call-plaque="controls.notice"] [data-call-plaque-words]')?.textContent?.length).toBeGreaterThan(0);
    expect(view.find('[data-call-plaque-alert]')?.textContent).toContain('Bruno');
    expect(view.find('[data-call-plaque-status]')?.textContent).toBe('');
    expect(callPlaqueStore.getState().queue).toHaveLength(1);
    view.done();
  });

  test('un mot arrivé quand l’appel n’est plus en cours ne se range pas dans la file : il ressortirait au début de l’appel suivant', async () => {
    const view = mount(<CallScreen call={call({ phase: { kind: 'ended', reason: 'local', detail: null } })} canShare />);
    await settle(() => import('./call-control-overlays'));
    act(() => callNoticeStore.setState({ notice: { kind: 'muted-by', byUserId: 'u-nadia' }, seq: 1 }));
    await settle(() => import('./call-control-overlays'));
    expect(callPlaqueStore.getState().queue).toEqual([]);
    expect(callNoticeStore.getState().notice).toBeNull();
    view.done();
  });

  test('le mot d’un contrôle n’a plus de pilule à lui, en haut : plus de `data-call-control-notice`', async () => {
    const view = mount(<CallScreen call={call()} canShare />);
    await settle(() => import('./call-control-overlays'));
    act(() => callNoticeStore.setState({ notice: { kind: 'muted-by', byUserId: 'u-nadia' }, seq: 1 }));
    expect(view.find('[data-call-control-notice]')).toBeNull();
    expect(callNoticeStore.getState().notice).toBeNull();
    view.done();
  });
});

/**
 * #10862 — **UNE CAMÉRA REFUSÉE PENDANT L'APPEL MÈNE AUX RÉGLAGES** : dans la
 * coque Android, deux refus suffisent pour qu'elle ne se redemande plus ; le
 * mot de l'échec porte donc la sortie, comme l'appel coupé faute de micro
 * (#9033). Dans un navigateur, la demande se rejoue : aucun bouton.
 */
describe('la caméra refusée pendant l’appel', () => {
  type NativeCall = { readonly plugin: string; readonly method: string };
  const shell = globalThis as typeof globalThis & { Capacitor?: unknown };

  const androidShell = (): NativeCall[] => {
    const calls: NativeCall[] = [];
    shell.Capacitor = {
      getPlatform: () => 'android',
      PluginHeaders: [{ name: 'MeeshyNotificationSettings', methods: [{ name: 'openApp' }] }],
      nativePromise: (plugin: string, method: string) => {
        calls.push({ plugin, method });
        return Promise.resolve({});
      },
    };
    return calls;
  };

  afterEach(() => {
    delete shell.Capacitor;
  });

  test('dans la coque Android ⇒ « Réglages » sous le mot ouvre la fiche de l’app', async () => {
    const calls = androidShell();
    const view = mount(<CallScreen call={call()} canShare />);
    await settle(() => import('./call-control-overlays'));
    act(() => callNoticeStore.setState({ notice: { kind: 'camera-failed', failure: 'permission' }, seq: 1 }));
    await settle(() => import('./call-plaque-row'));
    expect(view.find('[data-call-plaque-action="accept"]')?.textContent).toBe('Réglages');
    expect(view.find('[data-call-plaque-action="decline"]')?.textContent).toBe('Fermer');
    view.press('[data-call-plaque-action="accept"]');
    expect(calls).toEqual([{ plugin: 'MeeshyNotificationSettings', method: 'openApp' }]);
    expect(view.find('[data-call-plaque]')).toBeNull();
    view.done();
  });

  test('dans un navigateur, ou pour une caméra seulement indisponible ⇒ aucun bouton', async () => {
    const browser = mount(<CallScreen call={call()} canShare />);
    await settle(() => import('./call-control-overlays'));
    act(() => callNoticeStore.setState({ notice: { kind: 'camera-failed', failure: 'permission' }, seq: 1 }));
    await settle(() => import('./call-plaque-row'));
    expect(browser.find('[data-call-plaque="controls.notice"]')).not.toBeNull();
    expect(browser.find('[data-call-plaque-action="accept"]')).toBeNull();
    browser.done();

    androidShell();
    const unavailable = mount(<CallScreen call={call()} canShare />);
    act(() => callNoticeStore.setState({ notice: { kind: 'camera-failed', failure: 'unavailable' }, seq: 2 }));
    await settle(() => import('./call-plaque-row'));
    expect(unavailable.find('[data-call-plaque="controls.notice"]')).not.toBeNull();
    expect(unavailable.find('[data-call-plaque-action="accept"]')).toBeNull();
    unavailable.done();
  });
});
