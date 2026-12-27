/**
 * LE DÉPOUILLEMENT — de chaque ligne relevée au nombre de requêtes que la passerelle a RÉELLEMENT reçues.
 *
 * Un service worker dédouble tout : la page demande, il va sur le réseau à sa place. Ce qui compte est le fil :
 *  - une demande de la page que le service worker a servie ne compte pas, la sienne compte ;
 *  - annulée côté page, elle n'a pas de réponse qui dise « servie par le service worker » : sa jumelle (même méthode,
 *    même adresse, même scénario) le dit, et ne sert qu'une fois ;
 *  - `partie` dit que ses en-têtes ont été écrits sur le fil : hors réseau, elle ne l'est pas ;
 *  - lue dans le cache du navigateur sans revalidation, rien n'est parti non plus.
 */
export const REFERENCE = {
  date: '2026-12-26',
  compte: 'compte sans relation, 2 conversations',
  total: { requetes: 385, get: 194, ecritures: 13, options: 178, get304: 82 },
};

export const LIMITES = [
  'Derrière le proxy sortant d’un conteneur de session, Chromium reste en HTTP/1.1 et le socket en long-polling : les durées et le transport temps réel ne sont pas représentatifs. Les requêtes `/socket.io/` sont donc comptées à part.',
  'L’onglet masqué et la coupure de réseau sont simulés : un navigateur réel ralentit en plus les minuteries d’un onglet caché, et la coupure du service worker se lève un peu après celle de la page (une lecture partie entre les deux échoue, puis se rejoue).',
  'Une lecture faite pendant le démarrage du service worker, avant que le banc ne l’observe, n’est vue que côté page : elle figure dans « sans trace », hors du total.',
  'Aucune mesure d’iOS ni d’Android : leurs appels se comptent par des témoins dans leurs propres suites.',
];

const estApi = ({ path }) => path.startsWith('/api/');
const statut = ({ wireStatus, status }) => wireStatus ?? status;
const cle = ({ segment, method, adresse, path }) => [segment, method, path, adresse].join(' ');

function classer(lignes) {
  const passees = new Map();
  for (const ligne of lignes) if (ligne.via === 'sw') passees.set(cle(ligne), (passees.get(cle(ligne)) ?? 0) + 1);
  const prendreJumelle = (ligne) => {
    const reste = passees.get(cle(ligne)) ?? 0;
    if (reste > 0) passees.set(cle(ligne), reste - 1);
    return reste > 0;
  };
  const sortDe = (ligne) => {
    if (ligne.via === 'sw') return ligne.failed === undefined || ligne.partie ? 'fil' : 'horsReseau';
    if (ligne.fromServiceWorker) return prendreJumelle(ligne) ? 'doublon' : 'sansTrace';
    if (ligne.failed !== undefined) {
      if (prendreJumelle(ligne)) return 'doublon';
      if (!ligne.partie) return 'horsReseau';
      return ligne.canceled ? 'annulee' : 'fil';
    }
    return ligne.wireStatus === undefined && (ligne.servedFromCache || ligne.fromDiskCache) ? 'cache' : 'fil';
  };
  /* Les réponses d'abord : elles réclament leur jumelle avant les annulées, qui prennent ce qui reste. */
  const ordre = [...lignes].sort((a, b) => Number(a.failed !== undefined) - Number(b.failed !== undefined));
  return ordre.map((ligne) => ({ ...ligne, sort: sortDe(ligne) }));
}

const surLeFil = ({ sort }) => sort === 'fil' || sort === 'annulee';

const compter = (lignes, scenario) => {
  const nombre = (attendu) => lignes.filter(({ sort }) => sort === attendu).length;
  const fil = lignes.filter(surLeFil);
  const parmi = (test) => fil.filter(test).length;
  return {
    scenario,
    requetes: fil.length,
    get: parmi(({ method }) => method === 'GET'),
    get304: parmi((ligne) => ligne.method === 'GET' && statut(ligne) === 304),
    ecritures: parmi(({ method }) => method !== 'GET' && method !== 'OPTIONS'),
    options: parmi(({ method }) => method === 'OPTIONS'),
    octets: fil.reduce((somme, { encoded }) => somme + (encoded ?? 0), 0),
    annulees: nombre('annulee'),
    horsReseau: nombre('horsReseau'),
    cache: nombre('cache'),
    sansTrace: nombre('sansTrace'),
  };
};

const parNom = (noms) => noms.reduce((acc, nom) => ({ ...acc, [nom]: (acc[nom] ?? 0) + 1 }), {});

/** `prevus` garde au tableau un scénario où rien n'est parti : zéro est un résultat, l'absence n'en est pas un. */
export function depouiller(lignes, prevus = []) {
  const api = classer(lignes.filter(estApi));
  const socket = lignes.filter(({ socketOut }) => socketOut !== undefined);
  const noms = [...new Set([...prevus, ...api.map(({ segment }) => segment)])].sort();
  const scenarios = noms.map((nom) => ({
    ...compter(api.filter(({ segment }) => segment === nom), nom),
    emis: parNom(socket.filter(({ segment }) => segment === nom).flatMap(({ socketOut }) => socketOut)),
  }));
  const lectures = api.filter((ligne) => ligne.method === 'GET' && surLeFil(ligne));
  const parRoute = Object.entries(parNom(lectures.map(({ path }) => path.replace(/^\/api\/v\d+/, '')))).sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  return { total: compter(api, 'total'), scenarios, parRoute };
}

export function comparer(avant, apres) {
  const table = ({ scenarios, total }) => new Map([...scenarios, total].map((ligne) => [ligne.scenario, ligne.requetes]));
  const [a, b] = [table(avant), table(apres)];
  const noms = [...new Set([...a.keys(), ...b.keys()])].filter((nom) => nom !== 'total').sort();
  return [...noms, 'total'].map((scenario) => ({ scenario, avant: a.get(scenario) ?? 0, apres: b.get(scenario) ?? 0, ecart: (b.get(scenario) ?? 0) - (a.get(scenario) ?? 0) }));
}

const rangee = (cellules) => `| ${cellules.join(' | ')} |`;
const tableau = (titres, rangees) => [rangee(titres), rangee(titres.map((_, i) => (i === 0 ? '---' : '---:'))), ...rangees.map(rangee)].join('\n');

export function enTexte({ bilan, cible, date, precedente }) {
  const { total, scenarios, parRoute } = bilan;
  const lignes = [...scenarios, total].map((l) => [l.scenario, l.requetes, l.get, l.get304, l.ecritures, l.options, Math.round(l.octets / 102.4) / 10, l.annulees, l.horsReseau, l.sansTrace]);
  const { requetes, get, ecritures, options, get304 } = REFERENCE.total;
  return [
    `# Appels réseau du web — ${cible.base}, compte « ${cible.profil} », ${date}`,
    tableau(['scénario', 'requêtes', 'GET', 'dont 304', 'écritures', 'OPTIONS', 'Ko', 'annulées', 'hors réseau', 'sans trace'], lignes),
    `Référence du ${REFERENCE.date} (${REFERENCE.compte}) : ${requetes} requêtes = ${get} GET + ${ecritures} écritures + ${options} OPTIONS ; ${get304} GET en 304.`,
    ...(precedente === undefined ? [] : ['## Écart avec la mesure précédente', tableau(['scénario', 'avant', 'après', 'écart'], comparer(precedente, bilan).map((l) => [l.scenario, l.avant, l.apres, l.ecart > 0 ? `+${l.ecart}` : l.ecart]))]),
    '## Lectures par route',
    tableau(['route', 'GET'], parRoute.slice(0, 40)),
    '## Ce que ce banc ne mesure pas',
    LIMITES.map((limite) => `- ${limite}`).join('\n'),
  ].join('\n\n');
}
