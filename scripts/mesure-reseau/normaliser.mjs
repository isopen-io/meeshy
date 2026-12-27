/**
 * CE QU'UNE REQUÊTE A LE DROIT D'ÉCRIRE DANS LA SORTIE : sa route et les NOMS de ses paramètres. Une valeur (recherche,
 * curseur, identifiant) n'y laisse qu'une empreinte, assez pour dire que deux adresses diffèrent.
 */
import { createHash } from 'node:crypto';

const FORMES = [
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':uuid'],
  [/[0-9a-f]{24}/gi, ':id'],
  [/\/\d+(?=\/|$)/g, '/:n'],
];

const empreinte = (texte) => createHash('sha256').update(texte).digest('hex').slice(0, 10);

export function normaliser(rawUrl, comptes = []) {
  const url = new URL(rawUrl);
  const segments = url.pathname.split('/').map((segment) => (comptes.some((compte) => compte.toLowerCase() === decodeURIComponent(segment).toLowerCase()) ? ':compte' : segment));
  const path = FORMES.reduce((texte, [forme, nom]) => texte.replace(forme, nom), segments.join('/'));
  return { host: url.host, path, query: [...new Set(url.searchParams.keys())].sort().join('&'), adresse: empreinte(url.pathname + url.search) };
}

/** Retire des textes affichés (erreurs de Playwright comprises, qui citent ce qui a été saisi) le compte et le mot de passe. */
export const expurgeur = (secrets) => (texte) =>
  secrets.filter((secret) => typeof secret === 'string' && secret !== '').reduce((propre, secret) => propre.replaceAll(secret, '***'), String(texte));

/** Les noms d'événements d'une trame Socket.IO, en long-polling (paquets séparés par U+001E) comme en WebSocket. */
export function decodeSocketEvents(texte) {
  return (texte ?? '').split('\u001e').flatMap((paquet) => {
    const corps = /^42(?:\/[^,]*,)?\d*(\[.*)$/s.exec(paquet)?.[1];
    if (corps === undefined) return [];
    try {
      const [evenement] = JSON.parse(corps);
      return typeof evenement === 'string' ? [evenement] : [];
    } catch {
      return [];
    }
  });
}
