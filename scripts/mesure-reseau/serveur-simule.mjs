/**
 * UN MEESHY EN MINIATURE, POUR PROUVER LE BANC SANS STAGING — une page et une passerelle sur deux origines (d'où de vrais
 * pré-vols), un service worker qui va sur le réseau à la place de la page, des réponses en 304, une lecture annulée, une
 * relecture au retour d'onglet et une à la reprise du réseau. La passerelle note ce qu'elle reçoit : c'est l'oracle.
 */
import { createServer } from 'node:http';

const FIL = 'c'.repeat(24);

const SERVICE_WORKER = `
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  if (event.request.method === 'GET' && new URL(event.request.url).pathname.startsWith('/api/')) event.respondWith(fetch(event.request));
});`;

const page = (api, appelleLaProduction) => `<!doctype html><html lang="fr"><meta charset="utf-8"><title>Meeshy simulé</title><body><main></main><script type="module">
const api = ${JSON.stringify(api)};
const main = document.querySelector('main');
const session = () => localStorage.getItem('jeton');
const lire = (chemin, options = {}) => fetch(api + '/api/v1' + chemin, { ...options, headers: { authorization: 'Bearer ' + session() } }).then((r) => r.json()).catch(() => null);
const emettre = (nom) => fetch(api + '/socket.io/?EIO=4&transport=polling&sid=s', { method: 'POST', body: '42["' + nom + '",{}]' }).catch(() => null);

let repos;
const ecrans = {
  '/login': () => { main.innerHTML = '<form><input type="text"><input type="password"><button>Me connecter</button></form>'; main.querySelector('form').onsubmit = connecter; },
  '/chats': () => { main.innerHTML = '<a href="/c/${FIL}">Camille</a>'; void lire('/conversations?limit=20'); repos = setTimeout(() => lire('/me/engagement'), 1000); },
};
async function connecter(event) {
  event.preventDefault();
  const reponse = await fetch(api + '/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  localStorage.setItem('jeton', (await reponse.json()).data.token);
  void emettre('app:activity');
  aller('/chats');
}
const montrer = () => {
  clearTimeout(repos);
  const chemin = location.pathname;
  if (ecrans[chemin]) return ecrans[chemin]();
  if (!chemin.startsWith('/c/')) return void (main.innerHTML = '<a href="/chats">Retour</a>');
  main.innerHTML = '<a href="/chats">Retour</a>';
  const depart = new AbortController();
  void lire('/conversations/${FIL}/messages?limit=30', { signal: depart.signal });
  setTimeout(() => depart.abort(), 60);
  void lire('/conversations/${FIL}');
};
const aller = (chemin) => { history.pushState({}, '', chemin); montrer(); };
document.addEventListener('click', (event) => { const lien = event.target.closest('a'); if (lien) { event.preventDefault(); aller(lien.getAttribute('href')); } });
addEventListener('popstate', montrer);
addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void lire('/notifications/counts'); });
addEventListener('online', () => setTimeout(() => lire('/conversations?limit=20'), 150)); /* la coupure simulée du service worker se lève un peu après celle de la page */
await navigator.serviceWorker.register('/sw.js');
await navigator.serviceWorker.ready;
montrer();
${appelleLaProduction ? "void fetch('https://gate.meeshy.me/api/v1/me').catch(() => null);" : ''}
</script>`;

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, content-type, if-none-match', 'access-control-allow-methods': '*' };

function passerelle(recues) {
  return createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    const repondre = (status, corps, entetes = {}) => {
      if (pathname.startsWith('/api/')) recues.push({ method: req.method, path: pathname, status });
      res.writeHead(status, { ...CORS, ...entetes });
      res.end(corps);
    };
    if (req.method === 'OPTIONS') return repondre(204);
    if (pathname.startsWith('/socket.io/')) return repondre(200, 'ok');
    const corps = JSON.stringify({ success: true, data: pathname.endsWith('/login') ? { token: 'jeton-simule' } : [] });
    if (req.method !== 'GET') return repondre(200, corps, { 'content-type': 'application/json' });
    const etag = `W/"${pathname.length}"`;
    const entetes = { 'content-type': 'application/json', etag, 'cache-control': 'private, no-cache' };
    if (req.headers['if-none-match'] === etag) return repondre(304, undefined, entetes);
    if (pathname.endsWith('/messages')) return void setTimeout(() => repondre(200, corps, entetes), 200);
    return repondre(200, corps, entetes);
  });
}

const ecouter = (serveur) => new Promise((resolve) => serveur.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${serveur.address().port}`)));

export async function demarrerServeurSimule({ appelleLaProduction = false } = {}) {
  const recues = [];
  const api = passerelle(recues);
  const adresseApi = await ecouter(api);
  const web = createServer((req, res) => {
    const worker = req.url === '/sw.js';
    res.writeHead(200, { 'content-type': worker ? 'text/javascript' : 'text/html; charset=utf-8' });
    res.end(worker ? SERVICE_WORKER : page(adresseApi, appelleLaProduction));
  });
  const base = await ecouter(web);
  const fermer = (serveur) => new Promise((resolve) => (serveur.closeAllConnections(), serveur.close(resolve)));
  return { base, recues: () => [...recues], close: async () => void (await Promise.all([fermer(api), fermer(web)])) };
}
