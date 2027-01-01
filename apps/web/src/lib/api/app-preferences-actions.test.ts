import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { performPreferenceEdit, type PreferenceActionDeps } from './app-preferences-actions';
import { APP_PREFERENCES_QUERY_KEY, type AppPreferences } from './app-preferences';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { analyticsConsentOf } from '@/lib/telemetry/analytics-consent';

/**
 * UN RÉGLAGE SE BASCULE EN OPTIMISTE (#5563) — CLAUDE.md § Optimistic Updates :
 * instantané → application locale → réseau → retour arrière. Le cache que
 * l'écran PEINT change avant la réponse ; un refus le rend tel qu'il était.
 * Hors ligne, rien ne part et rien ne change : le web n'a pas de file
 * d'écriture (#6325), et une bascule qui dirait « activé » sans jamais partir
 * serait un contrôle qui ment.
 */

const cached: AppPreferences = {
  theme: 'auto',
  pushEnabled: true,
  soundEnabled: true,
  showOnlineStatus: true,
  showLastSeen: true,
  showReadReceipts: true,
  showTypingIndicator: true,
  hideProfileFromSearch: false,
  acceptCallsFromNonContacts: false,
  notifyContactsOnReturn: true,
  attachCityToPublications: true,
  contactActivityEnabled: true,
  bringEnabled: true,
  bloodProximityEnabled: true,
  voicemailEnabled: true,
  togetherEnabled: true,
  talkieEnabled: true,
  gameEnabled: true,
  gamePhotoEnabled: true,
  newMessageEnabled: true,
  missedCallEnabled: true,
  conversationEnabled: true,
  replyEnabled: true,
  mentionEnabled: true,
  reactionEnabled: true,
  contactRequestEnabled: true,
  groupInviteEnabled: true,
  memberJoinedEnabled: true,
  memberLeftEnabled: true,
  deviceBatteryEnabled: true,
  deviceUnreachableEnabled: true,
  postLikeEnabled: true,
  postCommentEnabled: true,
  postRepostEnabled: true,
  storyReactionEnabled: true,
  commentReplyEnabled: true,
  commentLikeEnabled: true,
  friendContentEnabled: true,
  callsEnabled: true,
  systemEnabled: true,
  showPreview: true,
  showSenderName: true,
  groupNotifications: true,
  saveMediaToGallery: false,
  suggestedRepliesEnabled: true,
};

const deferred = () => {
  const box: { resolve: (value: ApiResult<unknown>) => void } = { resolve: () => undefined };
  const promise = new Promise<ApiResult<unknown>>((resolve) => {
    box.resolve = resolve;
  });
  return { promise, resolve: (value: ApiResult<unknown>) => box.resolve(value) };
};

const depsWith = (options: {
  readonly online: boolean;
  readonly answer: Promise<ApiResult<unknown>>;
  readonly seed?: AppPreferences;
}) => {
  const queryClient = new QueryClient();
  if (options.seed !== undefined) queryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, options.seed);
  const calls: HttpRequest[] = [];
  const transport = {
    request: (request: HttpRequest) => {
      calls.push(request);
      return options.answer;
    },
  } as unknown as HttpTransport;
  const deps: PreferenceActionDeps = { source: 'gateway', transport, queryClient, isOnline: () => options.online };
  return { deps, calls, read: () => queryClient.getQueryData<AppPreferences>(APP_PREFERENCES_QUERY_KEY) };
};

describe('performPreferenceEdit', () => {
  test('le cache change AVANT la réponse du serveur', async () => {
    const answer = deferred();
    const { deps, read } = depsWith({ online: true, answer: answer.promise, seed: cached });
    const pending = performPreferenceEdit({ patch: { showOnlineStatus: false }, deps });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(read()?.showOnlineStatus).toBe(false);
    answer.resolve({ ok: true, data: { privacy: { showOnlineStatus: false, showLastSeen: true, showReadReceipts: true, showTypingIndicator: true, hideProfileFromSearch: false, acceptCallsFromNonContacts: false, notifyContactsOnReturn: true } } });
    expect(await pending).toEqual({ status: 'saved' });
  });

  /* #6342 — la valeur RETENUE du geste l'emporte sur la valeur demandée ; la
     voisine servie dans la même catégorie n'est pas adoptée (elle date du
     traitement de CETTE requête, et peut être périmée). */
  test('confirmé : le réglage du geste porte ce que le serveur a RETENU, jamais ses voisins servis', async () => {
    const { deps, read } = depsWith({
      online: true,
      seed: cached,
      answer: Promise.resolve({ ok: true, data: { notification: { pushEnabled: true, soundEnabled: false, contactActivityEnabled: true } } }),
    });
    expect(await performPreferenceEdit({ patch: { pushEnabled: false }, deps })).toEqual({ status: 'saved' });
    expect(read()).toEqual({ ...cached, pushEnabled: true });
  });

  test('« Analytique » coupée depuis la Confidentialité : le consentement déclaré passe à « refusé » avant la réponse (#21807)', async () => {
    const answer = deferred();
    const { deps, calls, read } = depsWith({ online: true, answer: answer.promise, seed: { ...cached, allowAnalytics: true } });
    const pending = performPreferenceEdit({ patch: { allowAnalytics: false }, deps });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(analyticsConsentOf({ allowAnalytics: read()?.allowAnalytics ?? true, serverGranted: true })).toBe('denied');
    expect(calls.map((call) => call.body)).toEqual([{ privacy: { allowAnalytics: false } }]);
    answer.resolve({ ok: true, data: { privacy: { showOnlineStatus: true, showLastSeen: true, showReadReceipts: true, showTypingIndicator: true, hideProfileFromSearch: false, acceptCallsFromNonContacts: false, notifyContactsOnReturn: true, allowAnalytics: false } } });
    expect(await pending).toEqual({ status: 'saved' });
  });

  test('refusé : le cache revient EXACTEMENT à l’instantané, et le refus se dit', async () => {
    const { deps, read } = depsWith({
      online: true,
      seed: cached,
      answer: Promise.resolve({ ok: false, status: 500, error: 'Erreur 500' }),
    });
    expect(await performPreferenceEdit({ patch: { showReadReceipts: false }, deps })).toEqual({ status: 'refused', error: 'Erreur 500' });
    expect(read()).toEqual(cached);
  });

  test('« Recevoir les invitations ensemble » refusé : la bascule revient, et seule SA clé est partie (#17990)', async () => {
    const { deps, calls, read } = depsWith({
      online: true,
      seed: cached,
      answer: Promise.resolve({ ok: false, status: 500, error: 'Erreur 500' }),
    });
    expect(await performPreferenceEdit({ patch: { togetherEnabled: false }, deps })).toEqual({ status: 'refused', error: 'Erreur 500' });
    expect(calls[0]?.body).toEqual({ notification: { togetherEnabled: false } });
    expect(read()).toEqual(cached);
  });

  test('« Recevoir le talkie » refusé : la bascule revient, et seule SA clé est partie (#20700)', async () => {
    const { deps, calls, read } = depsWith({
      online: true,
      seed: cached,
      answer: Promise.resolve({ ok: false, status: 500, error: 'Erreur 500' }),
    });
    expect(await performPreferenceEdit({ patch: { talkieEnabled: false }, deps })).toEqual({ status: 'refused', error: 'Erreur 500' });
    expect(calls[0]?.body).toEqual({ notification: { talkieEnabled: false } });
    expect(read()).toEqual(cached);
  });

  test('hors ligne : rien ne part, rien ne change', async () => {
    const { deps, calls, read } = depsWith({ online: false, seed: cached, answer: Promise.resolve({ ok: true, data: {} }) });
    expect(await performPreferenceEdit({ patch: { soundEnabled: false }, deps })).toEqual({ status: 'offline' });
    expect(calls).toHaveLength(0);
    expect(read()).toEqual(cached);
  });

  test('sans cache encore lu, l’écriture part quand même et ne fabrique aucune valeur', async () => {
    const { deps, calls, read } = depsWith({
      online: true,
      answer: Promise.resolve({ ok: true, data: { application: { theme: 'dark' } } }),
    });
    expect(await performPreferenceEdit({ patch: { theme: 'dark' }, deps })).toEqual({ status: 'saved' });
    expect(calls).toHaveLength(1);
    expect(read()).toBeUndefined();
  });

  /* #6342 — la passerelle sert la catégorie COMPLÈTE, telle qu'elle était quand
     elle a traité CETTE requête. Deux bascules d'une même catégorie dont les
     réponses reviennent dans l'ordre inverse : la réponse périmée ne réécrit
     jamais la voisine. */
  test('deux bascules de la même catégorie, réponses inversées : chacune garde la valeur choisie', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, cached);
    const answers = [deferred(), deferred()];
    const sent: number[] = [];
    const transport = {
      request: () => answers[sent.push(1) - 1]?.promise ?? Promise.resolve({ ok: false, status: 0, error: 'inattendu' }),
    } as unknown as HttpTransport;
    const deps: PreferenceActionDeps = { source: 'gateway', transport, queryClient, isOnline: () => true };

    const push = performPreferenceEdit({ patch: { pushEnabled: false }, deps });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const sound = performPreferenceEdit({ patch: { soundEnabled: false }, deps });
    await new Promise((resolve) => setTimeout(resolve, 0));

    answers[1]?.resolve({ ok: true, data: { notification: { pushEnabled: false, soundEnabled: false, contactActivityEnabled: true } } });
    expect(await sound).toEqual({ status: 'saved' });
    answers[0]?.resolve({ ok: true, data: { notification: { pushEnabled: false, soundEnabled: true, contactActivityEnabled: true } } });
    expect(await push).toEqual({ status: 'saved' });

    expect(queryClient.getQueryData<AppPreferences>(APP_PREFERENCES_QUERY_KEY)).toEqual({ ...cached, pushEnabled: false, soundEnabled: false });
  });
});

describe('le même réglage basculé deux fois vite (#26428)', () => {
  const bench = () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, cached);
    const sent: { readonly body: unknown; readonly answer: (value: ApiResult<unknown>) => void }[] = [];
    const transport = {
      request: ({ body }: HttpRequest) => {
        const answer = deferred();
        sent.push({ body, answer: answer.resolve });
        return answer.promise;
      },
    } as unknown as HttpTransport;
    const deps: PreferenceActionDeps = { source: 'gateway', transport, queryClient, isOnline: () => true };
    const write = (translationDisplay: 'translated' | 'original') => performPreferenceEdit({ patch: { translationDisplay }, deps });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
    const accept = (index: number, translationDisplay: string) => sent[index]?.answer({ ok: true, data: { application: { theme: 'auto', translationDisplay } } });
    const refuse = (index: number) => sent[index]?.answer({ ok: false, status: 403, error: 'refusé' });
    return { sent, write, settle, accept, refuse, shown: () => queryClient.getQueryData<AppPreferences>(APP_PREFERENCES_QUERY_KEY)?.translationDisplay };
  };

  test('le dernier choix reste à l’écran, et part le dernier', async () => {
    const { sent, write, settle, accept, shown } = bench();
    void write('translated');
    await settle();
    const second = write('original');
    await settle();
    expect([shown(), sent.length]).toEqual(['original', 1]);
    accept(0, 'translated');
    await settle();
    expect([shown(), sent.length]).toEqual(['original', 2]);
    accept(1, 'original');
    expect(await second).toEqual({ status: 'saved' });
    expect(shown()).toBe('original');
  });

  test('les deux refusés : l’écran revient à ce que le compte tient, pas au premier essai', async () => {
    const { write, settle, refuse, shown } = bench();
    void write('translated');
    await settle();
    const second = write('original');
    await settle();
    refuse(0);
    await settle();
    expect(shown()).toBe('original');
    refuse(1);
    expect(await second).toEqual({ status: 'refused', error: 'refusé' });
    expect(shown()).toBeUndefined();
  });

  test('le second refusé : ce que la passerelle a gardé du premier se remontre', async () => {
    const { write, settle, accept, refuse, shown } = bench();
    void write('translated');
    await settle();
    const second = write('original');
    await settle();
    accept(0, 'translated');
    await settle();
    refuse(1);
    expect(await second).toMatchObject({ status: 'refused' });
    expect(shown()).toBe('translated');
  });
});

/**
 * « CONNAISSANCE AUTOMATIQUE » (#14528) — le geste part SEUL, dans son propre
 * PATCH. Un 400 sur ce PATCH isolé ne veut pas dire « mauvais réglage » : le
 * serveur ne connaît pas encore la clé, donc il est trop vieux. L'issue doit
 * porter ce statut (400) pour que l'écran annonce « serveur trop vieux »
 * plutôt que l'erreur générique, et le retour arrière ne défait que CETTE
 * clé : les autres réglages de confidentialité, locaux comme envoyés, restent.
 */
describe('« Connaissance automatique » — un geste isolé, un 400 = serveur trop vieux (#14528)', () => {
  const seed = { ...cached, autoAcquaintance: true, showOnlineStatus: false, showLastSeen: false };

  test('basculer envoie { autoAcquaintance } seul, sous `privacy`, et garde la valeur retenue', async () => {
    const { deps, calls, read } = depsWith({
      online: true,
      seed,
      answer: Promise.resolve({
        ok: true,
        data: { privacy: { showOnlineStatus: false, showLastSeen: false, showReadReceipts: true, showTypingIndicator: true, hideProfileFromSearch: false, acceptCallsFromNonContacts: false, notifyContactsOnReturn: true, autoAcquaintance: false } },
      }),
    });
    expect(await performPreferenceEdit({ patch: { autoAcquaintance: false }, deps })).toEqual({ status: 'saved' });
    expect(calls[0]?.body).toEqual({ privacy: { autoAcquaintance: false } });
    expect(read()).toEqual({ ...seed, autoAcquaintance: false });
  });

  test('un 400 défait SEULE la clé du geste, porte le statut 400, et ne touche à aucun voisin', async () => {
    const { deps, calls, read } = depsWith({
      online: true,
      seed,
      answer: Promise.resolve({ ok: false, status: 400, error: 'VALIDATION_ERROR' }),
    });
    const outcome = await performPreferenceEdit({ patch: { autoAcquaintance: false }, deps });
    expect(outcome).toMatchObject({ status: 'refused', httpStatus: 400, error: 'VALIDATION_ERROR' });
    expect(calls[0]?.body).toEqual({ privacy: { autoAcquaintance: false } });
    expect(read()).toEqual(seed);
  });

  test('un refus autre qu’un 400 reste un refus ordinaire, sans statut « serveur trop vieux »', async () => {
    const { deps, read } = depsWith({
      online: true,
      seed,
      answer: Promise.resolve({ ok: false, status: 500, error: 'Erreur 500' }),
    });
    expect(await performPreferenceEdit({ patch: { autoAcquaintance: false }, deps })).toMatchObject({ status: 'refused', error: 'Erreur 500' });
    expect(read()).toEqual(seed);
  });

  test('hors ligne : le geste ne part pas et l’interrupteur ne bouge pas', async () => {
    const { deps, calls, read } = depsWith({ online: false, seed, answer: Promise.resolve({ ok: true, data: {} }) });
    expect(await performPreferenceEdit({ patch: { autoAcquaintance: false }, deps })).toEqual({ status: 'offline' });
    expect(calls).toHaveLength(0);
    expect(read()).toEqual(seed);
  });
});
