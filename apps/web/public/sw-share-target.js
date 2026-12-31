/**
 * LE SERVICE WORKER REÇOIT CE QU'UNE AUTRE APPLICATION PARTAGE À MEESHY (#8884).
 *
 * Le manifeste de la PWA déclare un `share_target` (`vite.config.ts`) : le
 * système envoie le partage en `POST /share` (multipart — fichiers, titre,
 * texte, adresse). Une page statique ne sait pas lire un POST ; le worker, si.
 * Il range le contenu dans IndexedDB et répond par une redirection 303 vers
 * `/share?s=<partage>`, que la page lit (`src/lib/share-incoming/web-inbox.ts`),
 * ouvre sur la feuille d'envoi, puis purge.
 *
 * Chargé par `importScripts` EN TÊTE du service worker généré
 * (`SERVICE_WORKER_SCRIPTS`, `vite.config.ts`). Il n'intercepte QUE ce POST.
 *
 * ## BORNES
 *
 * Un partage vient d'un tiers : cent fichiers et 5 Gio au plus — les plafonds
 * COMMUNS du partage (D10, `packages/shared/utils/share-limits.ts`) —, le reste
 * est écarté (et non tronqué), et ses noms partent avec le partage pour être dits. Tout fichier non vide est rangé (D9 :
 * image, vidéo, son, document), et les textes sont bornés à 20 000 caractères, comme dans la coque Android
 * (`ShareIntentRules.MAX_TEXT_CHARS`). Les
 * fichiers ne restent que le temps d'être lus : la page les purge à la lecture,
 * et rejette tout partage de plus d'une heure.
 *
 * ## LA PAGE N'ATTEND PAS LES FICHIERS (#26814)
 *
 * Le navigateur met des secondes à remettre un très gros partage, et l'écran
 * reste celui d'avant tant que le worker n'a pas répondu. Il annonce donc le
 * partage par une ligne vide, redirige, puis le range ; il tient pendant ce temps un
 * verrou à son nom, que la page attend. Mort en route, le navigateur rend le
 * verrou, et la ligne restée vide dit que le partage est perdu.
 *
 * Chaque partage a SA ligne : un second, lancé avant la fin du premier, n'en
 * efface plus les fichiers.
 *
 * ## UN ÉCHEC DE STOCKAGE N'EMPÊCHE PAS LE RETOUR
 *
 * Quota épuisé, IndexedDB refusée (navigation privée) : la redirection part
 * quand même, vers `/share?failed=1`, et la page dit que le partage n'a pas été
 * reçu (#26812). Une réponse d'erreur sur un POST de partage est une page
 * blanche dans l'app qui partage.
 *
 * ## LE JUMEAU
 *
 * Les littéraux de la base (nom, version, magasin), du verrou et de l'adresse
 * sont ceux de `src/lib/share-incoming/web-inbox.ts` et `share-target.ts` : un script classique ne peut importer
 * aucun module. `sw-share-target.test.ts` écrit avec ce fichier et lit avec le
 * module TypeScript sur le MÊME double d'IndexedDB.
 */
const SHARE_PATH = '/share';
const SHARE_FAILED_PATH = '/share?failed=1';
const SHARE_DB_NAME = 'meeshy-share';
const SHARE_DB_VERSION = 1;
const SHARE_STORE_NAME = 'incoming';
const SHARE_LOCK_PREFIX = 'meeshy-share:';
const SHARE_MAX_AGE_MS = 60 * 60 * 1000;
const SHARE_MAX_FILES = 100;
const SHARE_MAX_TOTAL_BYTES = 5 * 1024 * 1024 * 1024;
const SHARE_MAX_TEXT_CHARS = 20000;

const textOf = (form, name) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.slice(0, SHARE_MAX_TEXT_CHARS) : '';
};

const isShareable = (file) => typeof file.size === 'number' && file.size > 0;

const filesOf = (form) => {
  const shared = [];
  for (const [, value] of form.entries()) if (typeof value !== 'string') shared.push(value);
  const kept = [];
  let total = 0;
  for (const value of shared) {
    if (!isShareable(value)) continue;
    if (kept.length >= SHARE_MAX_FILES || total + value.size > SHARE_MAX_TOTAL_BYTES) break;
    total += value.size;
    kept.push(value);
  }
  const lost = shared.filter((value) => !kept.includes(value) && Boolean(value.name)).map((value) => value.name);
  return { files: kept, lost };
};

/** La clé d'un partage commence par son heure : c'est elle qui dit lesquels sont oubliés. */
const isForgotten = (id) => Date.now() - Number.parseInt(id, 10) > SHARE_MAX_AGE_MS;

const store = (record, id) =>
  new Promise((resolve, reject) => {
    try {
      const open = indexedDB.open(SHARE_DB_NAME, SHARE_DB_VERSION);
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains(SHARE_STORE_NAME)) open.result.createObjectStore(SHARE_STORE_NAME);
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction(SHARE_STORE_NAME, 'readwrite');
          const rows = tx.objectStore(SHARE_STORE_NAME);
          const known = rows.getAllKeys();
          known.onsuccess = () => known.result.filter(isForgotten).forEach((key) => rows.delete(key));
          rows.put(record, id);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
          tx.onabort = tx.onerror;
        } catch (error) {
          db.close();
          reject(error);
        }
      };
    } catch (error) {
      reject(error);
    }
  });

const contentOf = (form) => ({ ...filesOf(form), text: textOf(form, 'text'), title: textOf(form, 'title'), url: textOf(form, 'url') });

/** Range le partage sous son verrou ; `announce` dès que la page peut s'ouvrir. */
const keep = async (id, reading, announce) =>
  self.navigator.locks.request(SHARE_LOCK_PREFIX + id, async () => {
    const receivedAt = Date.now();
    await store({ receivedAt, receiving: true }, id);
    announce(true);
    await store({ receivedAt, ...contentOf(await reading) }, id);
  });

const redirectTo = (address) => Response.redirect(self.location.origin + address, 303);

const receive = (event) => {
  const id = `${Date.now()}-${crypto.randomUUID()}`;
  const opened = new Promise((announce) => {
    event.waitUntil(keep(id, event.request.formData(), announce).catch(() => announce(false)));
  });
  event.respondWith(opened.then((isAnnounced) => redirectTo(isAnnounced ? `${SHARE_PATH}?s=${id}` : SHARE_FAILED_PATH)));
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'POST') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname !== SHARE_PATH) return;
  receive(event);
});
