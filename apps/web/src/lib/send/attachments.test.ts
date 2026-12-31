import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { MAX_ATTACHMENTS_PER_MESSAGE, SMALL_FILE_THRESHOLD } from '@meeshy/shared/types/attachment';
import { DEFAULT_USER_PERMISSIONS } from '@meeshy/shared/types/participant';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { previewUrlFor, releasePreviewUrl } from './attachment-preview-url';
import {
  acceptPendingFiles,
  addPendingAttachment,
  attachmentPreviewOf,
  attachmentRightFor,
  mayAttach,
  messageTypeOfPending,
  pendingAttachmentOf,
  removePendingAttachment,
  replacePendingAttachment,
  resetPendingAttachmentIdsForTests,
  type PendingAttachment,
} from './attachments';

// `File`/`URL.createObjectURL` n'existent que dans un DOM — happy-dom, jamais
// le moteur `bun:test` nu (même dispositif que `composer.test.tsx`).
beforeAll(() => {
  ensureHappyDomRegistered();
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const file = (name: string, type: string, bytes = 3): File => new File([new Uint8Array(bytes)], name, { type });

describe('pendingAttachmentOf — le GENRE dérivé du MIME, la MÊME règle que le serveur', () => {
  test('image/jpeg ⇒ image', () => {
    expect(pendingAttachmentOf(file('photo.jpg', 'image/jpeg')).kind).toBe('image');
  });

  test('audio/wav ⇒ audio', () => {
    expect(pendingAttachmentOf(file('son.wav', 'audio/wav')).kind).toBe('audio');
  });

  test('video/mp4 ⇒ video', () => {
    expect(pendingAttachmentOf(file('clip.mp4', 'video/mp4')).kind).toBe('video');
  });

  test('#9693 — un WAV nommé audio/x-wav (Firefox, WebView Android) ⇒ audio, et part sous audio/wav', () => {
    const p = pendingAttachmentOf(file('note.wav', 'audio/x-wav'));
    expect(p.kind).toBe('audio');
    expect(p.file.type).toBe('audio/wav');
    expect(p.file.name).toBe('note.wav');
  });

  test('#9693 — un MP3 que le système ne type pas ⇒ audio, et part sous audio/mpeg', () => {
    const p = pendingAttachmentOf(file('chanson.mp3', ''));
    expect(p.kind).toBe('audio');
    expect(p.file.type).toBe('audio/mpeg');
    expect(p.size).toBe(3);
  });

  test('#9693 — un fichier déjà bien typé garde son `File` d’origine', () => {
    const original = file('son.mp3', 'audio/mpeg');
    expect(pendingAttachmentOf(original).file).toBe(original);
  });

  test('application/pdf (ou tout MIME hors image/audio/vidéo) ⇒ file', () => {
    expect(pendingAttachmentOf(file('doc.pdf', 'application/pdf')).kind).toBe('file');
  });

  test('name/size REPRIS du fichier ; durationMs ABSENT sans option', () => {
    const p = pendingAttachmentOf(file('a.png', 'image/png', 42));
    expect(p.name).toBe('a.png');
    expect(p.size).toBe(42);
    expect('durationMs' in p).toBe(false);
  });

  test('durationMs porté seulement quand fourni (un vocal)', () => {
    const p = pendingAttachmentOf(file('voix.webm', 'audio/webm'), { durationMs: 4200 });
    expect(p.durationMs).toBe(4200);
  });

  test('localId : deux fichiers distincts ⇒ deux identifiants distincts', () => {
    resetPendingAttachmentIdsForTests();
    const a = pendingAttachmentOf(file('a.png', 'image/png'));
    const b = pendingAttachmentOf(file('b.png', 'image/png'));
    expect(a.localId).not.toBe(b.localId);
  });
});

describe('addPendingAttachment / removePendingAttachment — IMMUABLES', () => {
  test('add ajoute en QUEUE sans muter la liste reçue', () => {
    const first = pendingAttachmentOf(file('a.png', 'image/png'));
    const before: readonly PendingAttachment[] = [];
    const after = addPendingAttachment(before, first);
    expect(before).toHaveLength(0);
    expect(after).toEqual([first]);
  });

  test('remove retire par localId, sans muter la liste reçue', () => {
    const a = pendingAttachmentOf(file('a.png', 'image/png'));
    const b = pendingAttachmentOf(file('b.png', 'image/png'));
    const before = [a, b];
    const after = removePendingAttachment(before, a.localId);
    expect(before).toHaveLength(2);
    expect(after).toEqual([b]);
  });

  test('remove d’un localId absent ⇒ liste inchangée en VALEUR', () => {
    const a = pendingAttachmentOf(file('a.png', 'image/png'));
    expect(removePendingAttachment([a], 'inexistant')).toEqual([a]);
  });
});

describe('messageTypeOfPending — miroir de messageTypeForClientAttachments', () => {
  test('liste vide ⇒ text', () => {
    expect(messageTypeOfPending([])).toBe('text');
  });

  test('une seule catégorie ⇒ cette catégorie', () => {
    const p = pendingAttachmentOf(file('a.png', 'image/png'));
    expect(messageTypeOfPending([p])).toBe('image');
  });

  test('catégories mélangées (photo + PDF) ⇒ file, jamais la première pièce seule', () => {
    const photo = pendingAttachmentOf(file('a.png', 'image/png'));
    const pdf = pendingAttachmentOf(file('a.pdf', 'application/pdf'));
    expect(messageTypeOfPending([photo, pdf])).toBe('file');
  });
});

describe('attachmentPreviewOf — la charge que la bulle optimiste rend', () => {
  test('id === localId ; fileUrl est un URL D’OBJET (jamais le chemin serveur) ; duration reprise', () => {
    const pending = pendingAttachmentOf(file('voix.webm', 'audio/webm', 10), { durationMs: 1500 });
    const preview = attachmentPreviewOf(pending);
    expect(preview.id).toBe(pending.localId);
    expect(preview.messageId).toBe('');
    expect(preview.fileName).toBe('voix.webm');
    expect(preview.originalName).toBe('voix.webm');
    expect(preview.mimeType).toBe('audio/webm');
    expect(preview.fileSize).toBe(10);
    expect(preview.fileUrl.startsWith('blob:')).toBe(true);
    expect(preview.duration).toBe(1500);
  });

  test('sans durationMs, la clé duration est ABSENTE — jamais 0 fabriqué', () => {
    const pending = pendingAttachmentOf(file('a.png', 'image/png'));
    expect('duration' in attachmentPreviewOf(pending)).toBe(false);
  });
});

/**
 * DÉFAUT 7 (revue #5668) — `attachmentPreviewOf` créait sa PROPRE
 * `createObjectURL`, jamais révoquée : mesuré, trois envois d'UNE photo ⇒
 * six URL créées, trois seulement révoquées (celles de la tuile du plateau,
 * qui démonte). `previewUrlFor` (`attachment-preview-url.ts`) partage
 * désormais l'URL entre la tuile ET la bulle optimiste — UNE seule création
 * par pièce, jamais deux.
 */
describe('attachmentPreviewOf — l’URL d’aperçu, PARTAGÉE (défaut 7, revue #5668)', () => {
  test('deux appels sur la MÊME pièce ⇒ la MÊME fileUrl, jamais une seconde createObjectURL', () => {
    const pending = pendingAttachmentOf(file('photo.jpg', 'image/jpeg'));
    const first = attachmentPreviewOf(pending);
    const second = attachmentPreviewOf(pending);
    expect(second.fileUrl).toBe(first.fileUrl);
  });

  test('previewUrlFor(localId, file) rend la MÊME URL que celle posée par attachmentPreviewOf pour ce localId', () => {
    const pending = pendingAttachmentOf(file('photo.jpg', 'image/jpeg'));
    const preview = attachmentPreviewOf(pending);
    expect(previewUrlFor(pending.localId, pending.file)).toBe(preview.fileUrl);
  });

  test('releasePreviewUrl retire l’entrée — un appel ULTÉRIEUR recrée une URL neuve, jamais la même', () => {
    // Comptage SCOPÉ à ce `localId` — la carte est un magasin de MODULE
    // partagé par toute la suite (même discipline que
    // `resetPendingAttachmentIdsForTests`) : sa TAILLE globale dépend de ce
    // que d'AUTRES fichiers y ont laissé, jamais un témoin fiable ici.
    const pending = pendingAttachmentOf(file('photo.jpg', 'image/jpeg'));
    const before = attachmentPreviewOf(pending);
    releasePreviewUrl(pending.localId);
    const after = previewUrlFor(pending.localId, pending.file);
    expect(after).not.toBe(before.fileUrl);
  });

  test('releasePreviewUrl sur un localId inconnu ⇒ ne lève pas (idempotent)', () => {
    expect(() => releasePreviewUrl('jamais-créé')).not.toThrow();
  });
});


/**
 * CE QUE LE COMPOSEUR ACCEPTE (revue-correction #5668) — trois refus, et
 * chacun DIT sa cause. La version livrée n'en posait AUCUN : `api/messages.ts`
 * déclarait que la borne était tenue « par `send/attachments.ts` », qui ne la
 * tenait pas — deux absences qui se justifiaient l'une l'autre.
 */
describe('acceptPendingFiles — le droit, la taille, le nombre (#5668, revue-correction)', () => {
  const rights = { ...DEFAULT_USER_PERMISSIONS, canSendImages: false };

  test('un type SANS droit est écarté avec sa cause, et la sélection ne bouge pas', () => {
    const outcome = acceptPendingFiles({ current: [], files: [file('plage.jpg', 'image/jpeg')], rights });
    expect(outcome.list).toHaveLength(0);
    expect(outcome.refusal).toContain('plage.jpg');
  });

  test('le MÊME droit laisse passer un type AUTRE (le refus est par catégorie, pas global)', () => {
    const outcome = acceptPendingFiles({ current: [], files: [file('notes.pdf', 'application/pdf')], rights });
    expect(outcome.list).toHaveLength(1);
    expect(outcome.refusal).toBeUndefined();
  });

  test('au-delà de SMALL_FILE_THRESHOLD (le seuil du chemin REST direct), le fichier est écarté', () => {
    // La TAILLE est déclarée, pas allouée : un `Uint8Array` de 50 Mo ne
    // mesurerait que la mémoire du moteur de test.
    const heavy = file('film.mov', 'video/quicktime');
    Object.defineProperty(heavy, 'size', { value: SMALL_FILE_THRESHOLD + 1, configurable: true });
    const outcome = acceptPendingFiles({ current: [], files: [heavy] });
    expect(outcome.list).toHaveLength(0);
    expect(outcome.refusal).toContain('50 Mo');
  });

  test('la sélection est BORNÉE à MAX_ATTACHMENTS_PER_MESSAGE — le corps du POST est refusé au-delà', () => {
    const full = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE }, (_, i) =>
      pendingAttachmentOf(file(`p${i}.png`, 'image/png')),
    );
    const outcome = acceptPendingFiles({ current: full, files: [file('un-de-trop.png', 'image/png')] });
    expect(outcome.list).toHaveLength(MAX_ATTACHMENTS_PER_MESSAGE);
    expect(outcome.refusal).toContain(String(MAX_ATTACHMENTS_PER_MESSAGE));
  });

  test('addPendingAttachment porte la borne, quel que soit l’appelant', () => {
    const full = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE }, (_, i) =>
      pendingAttachmentOf(file(`p${i}.png`, 'image/png')),
    );
    expect(addPendingAttachment(full, pendingAttachmentOf(file('x.png', 'image/png')))).toHaveLength(
      MAX_ATTACHMENTS_PER_MESSAGE,
    );
  });
});

/**
 * LA TABLE DES DROITS — miroir de `attachmentSendRightForMimeType`
 * (`services/gateway/src/services/participantRights.ts:230-235`), repli
 * générique `canSendFiles` compris. Un témoin de RANG s'écrit sur un rang
 * AUTRE que le premier : `canSendFiles` ouvert ne doit PAS ouvrir l'image.
 */
describe('attachmentRightFor / mayAttach', () => {
  test('image / vidéo / audio ont chacun leur droit ; le reste retombe sur canSendFiles', () => {
    expect(attachmentRightFor('image/png')).toBe('canSendImages');
    expect(attachmentRightFor('video/mp4')).toBe('canSendVideos');
    expect(attachmentRightFor('audio/webm')).toBe('canSendAudios');
    expect(attachmentRightFor('application/pdf')).toBe('canSendFiles');
    expect(attachmentRightFor(undefined)).toBe('canSendFiles');
  });

  test('canSendFiles ouvert n’est JAMAIS un laissez-passer pour l’image', () => {
    const rights = { ...DEFAULT_USER_PERMISSIONS, canSendImages: false, canSendFiles: true };
    expect(mayAttach(rights, 'image/png')).toBe(false);
    expect(mayAttach(rights, 'application/pdf')).toBe(true);
  });

  test('droits ABSENTS ⇒ tout est permis (aucun participant chargé encore)', () => {
    expect(mayAttach(undefined, 'image/png')).toBe(true);
  });
});

/**
 * **LA MÊME IMAGE NE PART PAS DEUX FOIS** (#6956) — directive porteur du
 * 2026-09-18 : « ici on ne peut pas avoir deux fois la même image ».
 *
 * L'identité est celle que le NAVIGATEUR donne sans lire les octets — nom,
 * poids, date de modification. Une empreinte de contenu serait plus honnête,
 * mais elle demanderait de lire jusqu'à 50 Mo (`SMALL_FILE_THRESHOLD`) à chaque
 * sélection pour trancher une question que ces trois champs tranchent déjà : le
 * même fichier repris deux fois dans le sélecteur rend trois valeurs
 * identiques.
 *
 * Le refus NOMME le fichier : « rien ne s'est passé » sur un second clic est
 * exactement la forme d'un contrôle qui ment (loi 4).
 */
describe('la même image ne part pas deux fois (#6956)', () => {
  function fichier(name: string, octets: number, lastModified: number): File {
    return new File([new Uint8Array(octets)], name, { type: 'image/jpeg', lastModified });
  }

  test('le même fichier sélectionné deux fois n’entre qu’UNE fois', () => {
    const chat = fichier('chat.jpg', 3, 1700000000000);
    const { list, refusal } = acceptPendingFiles({ current: [], files: [chat, chat] });

    expect(list).toHaveLength(1);
    expect(refusal).toContain('chat.jpg');
  });

  test('un fichier DÉJÀ dans la sélection est refusé au second dépôt', () => {
    const chat = fichier('chat.jpg', 3, 1700000000000);
    const premier = acceptPendingFiles({ current: [], files: [chat] });
    const second = acceptPendingFiles({ current: premier.list, files: [chat] });

    expect(premier.refusal).toBeUndefined();
    expect(second.list).toHaveLength(1);
    expect(second.refusal).toContain('chat.jpg');
  });

  test('deux fichiers DIFFÉRENTS passent tous les deux', () => {
    const { list, refusal } = acceptPendingFiles({
      current: [],
      files: [fichier('chat.jpg', 3, 1700000000000), fichier('chien.jpg', 3, 1700000000000)],
    });

    expect(list).toHaveLength(2);
    expect(refusal).toBeUndefined();
  });

  test('même NOM mais poids différent : ce ne sont pas les mêmes octets, les deux passent', () => {
    const { list } = acceptPendingFiles({
      current: [],
      files: [fichier('photo.jpg', 3, 1700000000000), fichier('photo.jpg', 9, 1700000000000)],
    });

    expect(list).toHaveLength(2);
  });

  test('même nom et même poids mais date différente : deux fichiers distincts', () => {
    const { list } = acceptPendingFiles({
      current: [],
      files: [fichier('photo.jpg', 3, 1700000000000), fichier('photo.jpg', 3, 1800000000000)],
    });

    expect(list).toHaveLength(2);
  });

  test('le doublon n’empêche pas les AUTRES d’entrer — on écarte, on ne rejette pas le lot', () => {
    const chat = fichier('chat.jpg', 3, 1700000000000);
    const { list } = acceptPendingFiles({
      current: [],
      files: [chat, fichier('chien.jpg', 3, 1700000000000), chat],
    });

    expect(list).toHaveLength(2);
    expect(list.map((p) => p.name)).toEqual(['chat.jpg', 'chien.jpg']);
  });
});

/** LA RETOUCHE (#8416) — le composite REMPLACE la pièce à sa place, sous une
 * identité NEUVE (l'URL d'aperçu est mémoïsée par `localId`). */
describe('replacePendingAttachment', () => {
  test('même rang, nouveau fichier, nouvelle identité ; les autres pièces intactes', () => {
    const a = pendingAttachmentOf(new File(['a'], 'a.png', { type: 'image/png' }));
    const b = pendingAttachmentOf(new File(['b'], 'b.png', { type: 'image/png' }));
    const retouched = new File(['r'], 'a-retouche.jpg', { type: 'image/jpeg' });
    const next = replacePendingAttachment([a, b], a.localId, retouched);
    expect(next).toHaveLength(2);
    expect(next[0]?.file).toBe(retouched);
    expect(next[0]?.kind).toBe('image');
    expect(next[0]?.localId).not.toBe(a.localId);
    expect(next[1]).toBe(b);
  });

  test('une pièce inconnue ne change rien', () => {
    const a = pendingAttachmentOf(new File(['a'], 'a.png', { type: 'image/png' }));
    const list = [a];
    expect(replacePendingAttachment(list, 'inconnue', new File(['r'], 'r.jpg', { type: 'image/jpeg' }))).toBe(list);
  });
});

/**
 * L'INVITÉ D'UN LIEN RESTREINT PAR FAMILLE (#10003, planche « Attach ») — ses
 * familles priment sur ses droits instantanés : World Wide ferme la porte des
 * fichiers (`allowAnonymousFiles: false`) et ouvre pourtant le `.txt`. Le refus
 * NOMME le fichier et ce qui passe, dans la langue de l'interface.
 */
describe('acceptPendingFiles — un invité restreint à .txt et audio', () => {
  const closedRights = { ...DEFAULT_USER_PERMISSIONS, canSendFiles: false, canSendImages: false };
  const guest = { kinds: ['text', 'audio'] as const, language: 'fr' as const };
  const typed = (name: string, type: string): File => new File(['x'], name, { type });

  test('un .txt passe, même quand le droit instantané des fichiers est fermé', () => {
    const outcome = acceptPendingFiles({ current: [], files: [typed('notes.txt', 'text/plain')], rights: closedRights, guest });
    expect(outcome.list).toHaveLength(1);
    expect(outcome.refusal).toBeUndefined();
  });

  test('un PDF est écarté, et la phrase dit ce qui passe', () => {
    const outcome = acceptPendingFiles({ current: [], files: [typed('guide.pdf', 'application/pdf')], guest });
    expect(outcome.list).toHaveLength(0);
    expect(outcome.refusal).toBe('« guide.pdf » n’est pas accepté ici : seuls les fichiers texte (.txt) et audio passent.');
  });

  test('un refus dans la sélection n’emporte pas les autres : l’admis entre, le refusé se dit (#26812)', () => {
    const outcome = acceptPendingFiles({ current: [], files: [typed('voix.mp3', 'audio/mpeg'), typed('plage.jpg', 'image/jpeg')], guest });
    expect(outcome.list.map((piece) => piece.name)).toEqual(['voix.mp3']);
    expect(outcome.refusal).toContain('plage.jpg');
  });
});

describe('acceptPendingFiles — une sélection mêlée (#26812)', () => {
  const heavy = (name: string): File =>
    Object.defineProperty(file(name, 'video/quicktime'), 'size', { value: SMALL_FILE_THRESHOLD + 1, configurable: true });

  test('dix photos et une vidéo trop lourde : les dix photos entrent, dans l’ordre du choix', () => {
    const photos = Array.from({ length: 10 }, (_, i) => file(`p${i}.jpg`, 'image/jpeg'));
    const outcome = acceptPendingFiles({ current: [], files: [...photos.slice(0, 4), heavy('film.mov'), ...photos.slice(4)] });
    expect(outcome.list.map((piece) => piece.name)).toEqual(photos.map((photo) => photo.name));
    expect(outcome.refusal).toBe('« film.mov » dépasse 50 Mo — trop lourd pour un envoi direct');
  });

  test('un type sans droit s’écarte seul', () => {
    const outcome = acceptPendingFiles({
      current: [],
      files: [file('plage.jpg', 'image/jpeg'), file('voix.mp3', 'audio/mpeg')],
      rights: { ...DEFAULT_USER_PERMISSIONS, canSendImages: false },
    });
    expect(outcome.list.map((piece) => piece.name)).toEqual(['voix.mp3']);
    expect(outcome.refusal).toContain('plage.jpg');
  });

  test('chaque fichier écarté est nommé ; au-delà de trois, le reste est compté', () => {
    const two = acceptPendingFiles({ current: [], files: [heavy('a.mov'), heavy('b.mov')] });
    expect(two.refusal).toContain('a.mov');
    expect(two.refusal).toContain('b.mov');
    const five = acceptPendingFiles({ current: [], files: ['a', 'b', 'c', 'd', 'e'].map((name) => heavy(`${name}.mov`)) });
    expect(five.refusal).toContain('c.mov');
    expect(five.refusal).not.toContain('d.mov');
    expect(five.refusal).toContain('+2');
  });

  test('un refus et un doublon dans le même choix : les deux se disent', () => {
    const chat = file('chat.jpg', 'image/jpeg');
    const outcome = acceptPendingFiles({ current: [], files: [chat, chat, heavy('film.mov')] });
    expect(outcome.list).toHaveLength(1);
    expect(outcome.refusal).toContain('film.mov');
    expect(outcome.refusal).toContain('chat.jpg');
  });
});

describe('acceptPendingFiles — un refus traduit (#22103)', () => {
  beforeAll(async () => {
    await Promise.all((['en', 'de', 'es'] as const).map((language) => loadInterfaceCatalog(language)));
  });

  test('le refus se dit dans la langue de l’interface (#22103) — jamais en français en dur', () => {
    const heavy = file('film.mov', 'video/quicktime');
    Object.defineProperty(heavy, 'size', { value: SMALL_FILE_THRESHOLD + 1, configurable: true });
    const tooLarge = acceptPendingFiles({ current: [], files: [heavy], language: 'en' });
    const denied = acceptPendingFiles({
      current: [],
      files: [file('plage.jpg', 'image/jpeg')],
      rights: { ...DEFAULT_USER_PERMISSIONS, canSendImages: false },
      language: 'de',
    });
    const full = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE }, (_, i) => pendingAttachmentOf(file(`p${i}.png`, 'image/png')));
    const capped = acceptPendingFiles({ current: full, files: [file('un-de-trop.png', 'image/png')], language: 'es' });

    expect(tooLarge.refusal).toBe('“film.mov” is over 50 MB, too heavy to send');
    expect(denied.refusal).toContain('plage.jpg');
    expect(denied.refusal).not.toContain('autorisé');
    expect(capped.refusal).toContain(String(MAX_ATTACHMENTS_PER_MESSAGE));
    expect(capped.refusal).not.toContain('pièces jointes');
  });
});

describe('une pièce prise dans mon espace Meeshy (#21489, #24421)', () => {
  const file = new File(['x'], 'passeport.pdf', { type: 'application/pdf' });

  test('elle garde d’où elle vient et son interdit de disque, retouche comprise', () => {
    const { list } = acceptPendingFiles({ current: [], files: [file], markOf: () => ({ sourceKey: 'kernel:k1', memoryOnly: true }) });
    expect(list[0]).toMatchObject({ sourceKey: 'kernel:k1', memoryOnly: true });
    const retouched = replacePendingAttachment(list, list[0]?.localId ?? '', new File(['y'], 'passeport.pdf', { type: 'application/pdf' }));
    expect(retouched[0]).toMatchObject({ sourceKey: 'kernel:k1', memoryOnly: true });
    expect(Object.keys(attachmentPreviewOf(retouched[0] ?? pendingAttachmentOf(file)))).not.toContain('sourceKey');
  });

  test('sans marque, rien ne change', () => {
    const { list } = acceptPendingFiles({ current: [], files: [file] });
    expect(Object.keys(list[0] ?? {})).not.toContain('memoryOnly');
    expect(Object.keys(list[0] ?? {})).not.toContain('sourceKey');
  });
});
