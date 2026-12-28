/**
 * LE RELEVÉ — chaque requête de la page ET de son service worker, par CDP. Une ligne ne garde que ce qui se compte :
 * route normalisée, statuts, octets, cache ; ni corps, ni en-tête d'autorisation, ni valeur de paramètre.
 */
import { isProductionApi } from './cible.mjs';
import { decodeSocketEvents, normaliser } from './normaliser.mjs';

const estSocket = (url) => url.includes('/socket.io/');
const enTete = (entetes, nom) => Object.entries(entetes ?? {}).find(([cle]) => cle.toLowerCase() === nom)?.[1];

function carnet({ comptes, segment, surProduction }) {
  const lignes = new Map();
  const avance = new Map();
  const attendues = new Set();
  const activite = { derniere: Date.now() };
  const bouge = (id, encore) => {
    activite.derniere = Date.now();
    if (encore) attendues.add(id);
    else attendues.delete(id);
  };
  /* CDP n'ordonne pas une requête et ses en-têtes de fil : ce qui arrive avant elle l'attend. */
  const modifier = (id, more) => {
    const ligne = lignes.get(id);
    if (ligne === undefined) avance.set(id, { ...avance.get(id), ...more });
    else lignes.set(id, { ...ligne, ...more });
  };

  const recevoir = (via, id, method, e) => {
    if (method === 'Network.requestWillBeSent') {
      const { url, method: verbe, postData, headers } = e.request;
      if (!url.startsWith('http')) return;
      if (isProductionApi(url)) surProduction(new URL(url).hostname);
      lignes.set(id, {
        via, segment: segment(), method: verbe, ...normaliser(url, comptes), t0: e.timestamp,
        validateur: enTete(headers, 'if-none-match') !== undefined,
        ...(estSocket(url) && postData !== undefined ? { socketOut: decodeSocketEvents(postData) } : {}),
        ...avance.get(id),
      });
      avance.delete(id);
      if (!estSocket(url)) bouge(id, true);
    } else if (method === 'Network.requestWillBeSentExtraInfo') {
      modifier(id, { partie: true, ...(enTete(e.headers, 'if-none-match') === undefined ? {} : { validateur: true }) });
    } else if (method === 'Network.responseReceived') {
      const { status, fromDiskCache = false, fromServiceWorker = false, protocol } = e.response;
      modifier(id, { status, fromDiskCache, fromServiceWorker, protocol });
    } else if (method === 'Network.responseReceivedExtraInfo') {
      modifier(id, { wireStatus: e.statusCode, partie: true });
    } else if (method === 'Network.requestServedFromCache') {
      modifier(id, { servedFromCache: true });
    } else if (method === 'Network.loadingFinished') {
      modifier(id, { encoded: e.encodedDataLength ?? 0, t1: e.timestamp });
      bouge(id, false);
    } else if (method === 'Network.loadingFailed') {
      modifier(id, { failed: e.errorText, canceled: e.canceled === true, t1: e.timestamp });
      bouge(id, false);
    }
  };
  const trame = (texte) => lignes.set(Symbol('trame'), { via: 'page', segment: segment(), method: 'WS', path: '/socket.io/', adresse: 'ws', socketOut: decodeSocketEvents(texte) });

  return {
    recevoir,
    trame,
    calme: (depuisMs) => attendues.size === 0 && Date.now() - activite.derniere > depuisMs,
    reveiller: () => void (activite.derniere = Date.now()),
    lignes: () => [...lignes.values()].map(({ t0, t1, ...ligne }) => ({ ...ligne, ms: t1 === undefined ? null : Math.round((t1 - t0) * 1000) })),
  };
}

const EVENEMENTS = [
  'Network.requestWillBeSent', 'Network.requestWillBeSentExtraInfo', 'Network.responseReceived', 'Network.responseReceivedExtraInfo',
  'Network.requestServedFromCache', 'Network.loadingFinished', 'Network.loadingFailed',
];

/** Le service worker a son propre réseau : la page n'y voit qu'une réponse toute faite. */
async function suivreLesServiceWorkers(browser, note) {
  const cdp = await browser.newBrowserCDPSession();
  const sessions = new Set();
  const etat = { suivant: 1 };
  cdp.on('Target.targetCreated', async ({ targetInfo }) => {
    if (targetInfo.type !== 'service_worker') return;
    try {
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: targetInfo.targetId, flatten: false });
      sessions.add(sessionId);
      await cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: etat.suivant++, method: 'Network.enable' }) });
    } catch {
      /* Le service worker s'est arrêté avant l'attache : ses lectures ressortent en « sans trace ». */
    }
  });
  cdp.on('Target.receivedMessageFromTarget', ({ sessionId, message }) => {
    if (!sessions.has(sessionId)) return;
    const { method, params } = JSON.parse(message);
    if (method !== undefined && params?.requestId !== undefined) note.recevoir('sw', `${sessionId}:${params.requestId}`, method, params);
  });
  await cdp.send('Target.setDiscoverTargets', { discover: true });
}

export async function relever({ browser, context, page, comptes, segment, surProduction }) {
  const note = carnet({ comptes, segment, surProduction });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  for (const evenement of EVENEMENTS) cdp.on(evenement, (e) => note.recevoir('page', e.requestId, evenement, e));
  cdp.on('Network.webSocketFrameSent', ({ response }) => note.trame(response.payloadData));
  await suivreLesServiceWorkers(browser, note);
  return { calme: note.calme, reveiller: note.reveiller, lignes: note.lignes };
}
