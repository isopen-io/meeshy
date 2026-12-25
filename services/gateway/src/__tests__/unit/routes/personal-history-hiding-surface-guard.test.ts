/**
 * Dénombrement des surfaces de lecture de messages.
 *
 * La question utile n'est jamais « le masquage personnel est-il appliqué ? » —
 * un exemple y répond toujours oui. C'est : « par combien de requêtes sur
 * combien ? ». Ce garde-fou compte, fichier par fichier, chaque lecture de
 * `Message` sous `src/routes/`, et exige de chacune une CLASSIFICATION :
 * elle applique le masquage, ou elle est déclarée exempte avec sa raison.
 *
 * Ce que le garde attrape :
 *   - une NOUVELLE route qui lit des messages sans se déclarer (fichier absent
 *     de la table) ;
 *   - une nouvelle requête ajoutée dans un fichier déjà classé « applique »
 *     sans l'accompagner de son `applyPersonalHistoryHiding` (les deux
 *     compteurs cessent de correspondre) ;
 *   - la disparition silencieuse d'un appel au masquage dans un fichier qui
 *     l'appliquait.
 *
 * Ce qu'il n'attrape pas, et qu'il ne prétend pas attraper : qu'un
 * `applyPersonalHistoryHiding` soit branché sur la BONNE requête à l'intérieur
 * d'un fichier. Les tests de comportement de `personalHistoryFilter` et de
 * `resolveVisibleLastMessage` couvrent la sémantique ; celui-ci couvre la
 * COUVERTURE.
 *
 * ET SURTOUT — la limite du périmètre, déclarée plutôt que subie : le balayage
 * porte sur `src/routes/`. La COUCHE SERVICE lit elle aussi des messages, et
 * `SERVICE_LAYER_UNCOVERED` ci-dessous la dénombre pour que « non couvert »
 * reste un fait écrit, jamais un angle mort. Un dénombrement qui tairait sa
 * propre frontière serait la version « garde locale sur défaut global » que
 * cette famille de gardes existe pour éviter.
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const ROUTES_DIR = join(__dirname, '../../../routes');

// `aggregateRaw` fait partie du balayage depuis #4391 : une agrégation MongoDB
// sur `Message` EST une lecture de messages, et l'omettre créait un angle mort
// — `admin/languages.ts` lisait déjà quatre fois la collection sans jamais
// apparaître ici, et #4391 a converti une lecture de `admin/messages.ts` vers
// cette forme. Un balayage qui rétrécit quand la lecture change de FORME
// n'atteste plus rien.
const MESSAGE_READ = /\bprisma\.message\.(findMany|count|aggregateRaw)\s*\(/g;
const APPLY_HIDING = /\bapplyPersonalHistoryHiding\s*\(/g;

type Classification =
  | { readonly kind: 'applies'; readonly reads: number; readonly applications: number }
  | { readonly kind: 'exempt'; readonly reads: number; readonly why: string };

/**
 * Chaque fichier de `src/routes/` qui lit `Message` en LISTE (`findMany`) ou en
 * COMPTE (`count`) — les deux formes qu'un utilisateur peut voir, la seconde
 * parce qu'un compteur qui promet une page de plus est un aveu tout aussi
 * parlant que la page elle-même.
 */
const SURFACES: Record<string, Classification> = {
  // ── Applique le masquage personnel ────────────────────────────────────────
  // conversations/messages.ts (11 lectures, 10 applications) a été découpé
  // en fichiers frères par #4284 ; les quatre entrées ci-dessous se
  // partagent EXACTEMENT ces deux totaux (6+1+2+2=11 lectures,
  // 6+0+2+2=10 applications) — aucune lecture ni application n'a été
  // ajoutée ni retirée, seul le fichier a changé. L'écart d'une unité entre
  // lectures et applications, jusqu'ici anonyme dans le compte global du
  // fichier unique, se trouvait sur `messages-list-query.ts` :
  // `enrichForwardedMessagesForList` y relit le message SOURCE d'un
  // transfert par id direct (`where: { id: { in: … } }`), gardée par sa
  // propre réciprocité (`resolveForwardSourceGateForReader`) mais pas par
  // `applyPersonalHistoryHiding` — le même écart qu'avant le découpage,
  // seulement plus précisément localisé.
  //
  // #3616 a fermé l'écart, EN MÉMOIRE plutôt qu'en `where` : les messages
  // sources d'une même page peuvent appartenir à plusieurs conversations, et
  // `applyPersonalHistoryHiding` ne merge qu'un SEUL `where`. Le
  // `applications: 0` ci-dessous reste donc exact au sens du balayage
  // TEXTUEL (`applyPersonalHistoryHiding(` littéral) — la couverture réelle
  // est portée par `loadPersonalHistoryHidingByConversation` et gardée par
  // `ROUTE_IN_MEMORY_HIDING_SURFACES` plus bas, même patron que
  // `ConversationBridgeService.ts` côté service.
  'conversations/messages-list.ts': { kind: 'applies', reads: 4, applications: 4 },
  // #16684 — la résolution de la fenêtre `around` a quitté `messages-list.ts`
  // pour le module de la loi de curseur ; les deux comptes ci-dessus BAISSENT
  // d'autant : la surface s'est DÉPLACÉE, elle ne s'est pas ajoutée.
  //
  // `reads: 1` alors que le module ouvre DEUX requêtes de page (la moitié
  // ancienne et la moitié récente) : elles partagent UN helper littéral, donc le
  // balayage TEXTUEL n'en voit qu'une — et c'est précisément ce que la garde
  // veut, le masquage personnel étant appliqué dans ce helper unique, donc aux
  // deux moitiés par construction. Chaque moitié le porte dans son propre
  // `where` et non à la fin : sans cela, `take: halfLimit` remplirait sa moitié
  // de messages masqués puis les perdrait, et la fenêtre rendrait moins que
  // demandé sans le dire. La lecture de la CIBLE (`findFirst`) ne porte que le
  // plancher d'historique, comme avant ce lot : une cible masquée entre dans la
  // liste d'ids et la page finale la retire par `personalWhereClause`.
  'conversations/messages-cursor-window.ts': { kind: 'applies', reads: 1, applications: 1 },
  'conversations/messages-list-query.ts': { kind: 'applies', reads: 1, applications: 0 },
  'conversations/messages-pin.ts': { kind: 'applies', reads: 2, applications: 2 },
  'conversations/messages-search.ts': { kind: 'applies', reads: 2, applications: 2 },
  // #9899 — les traductions partagées d'une page de messages DEMANDÉS par id
  // (`GET /conversations/:id/shared-translations`). Une lecture, `applications:
  // 0` : le masquage n'entre pas dans un `where`, il est JUGÉ en mémoire, message
  // par message, par la loi de lecture (`readerMayReadMessages` — plancher
  // d'historique ET masquage personnel, `whenHidingUnreadable: 'refuse'`), et
  // seules les traductions des messages que le lecteur lit sont servies. Les
  // marqueurs de `ROUTE_IN_MEMORY_HIDING_SURFACES` en sont la preuve.
  'conversations/shared-translations.ts': { kind: 'applies', reads: 1, applications: 0 },
  'conversations/threads.ts': { kind: 'applies', reads: 1, applications: 2 },

  // `messages-list-views.ts` — le résolveur d'ids des VUES de la collection
  // unique (#4340). La recherche a DEUX moitiés, une par fichier (#26457), et chacune
  // porte son `applyPersonalHistoryHiding` : le terme dans le contenu, puis dans les traductions.
  //
  // Le masquage y est appliqué UNE SECONDE FOIS — le site partagé de
  // `messages-list.ts` le pose déjà sur la page finale. La redondance est
  // MESURÉE, pas supposée : retirer le masquage du seul résolveur ci-dessous
  // ne fait tomber AUCUN témoin (le site partagé couvre), le retirer du seul
  // site partagé en fait tomber trois (la recherche survit), et le retirer des
  // DEUX en fait tomber quatre. Deux gardes indépendantes sur le même chemin,
  // et c'est le régime voulu pour une porte qui sert quatre vues.
  'conversations/messages-list-views.ts': { kind: 'applies', reads: 1, applications: 1 },
  'conversations/messages-list-translated-term.ts': { kind: 'applies', reads: 2, applications: 1 },

  // ── Exemptes, avec leur raison ────────────────────────────────────────────
  // #26456 — l'aperçu d'une ligne, qui était imbriqué dans la lecture des conversations.
  'conversations/search.ts': { kind: 'exempt', reads: 1, why: "L'aperçu lu est remplacé par `resolveVisibleLastMessages`, gardé par PREVIEW_SURFACES." },
  'conversations/utils/list-rows.ts': { kind: 'exempt', reads: 1, why: 'Rend la ligne à ses deux routes, qui la résolvent chacune : gardées par PREVIEW_SURFACES.' },
  // `sync.ts` → `sync/messages.ts` (#4171, intégré pendant ce lot : le
  // fichier unique est devenu un répertoire). Même lecture, même raison,
  // seul le CHEMIN a changé — vérifié : `sync/messages.ts` porte encore
  // exactement les deux `prisma.message.findMany` et le même appel à
  // `loadPersonalHistoryHidingByConversation` que l'ancien `sync.ts`.
  'sync/messages.ts': {
    kind: 'exempt',
    reads: 2,
    why:
      "Le delta `/sync` filtre APRÈS le keyset, en JS, pour ne pas faire reculer " +
      'le curseur `(updatedAt, id)` — cf. `loadPersonalHistoryHidingByConversation` ' +
      'dans `syncMessages`. Le flux `deleted` (tombstones) reste non filtré à ' +
      "dessein : retirer un message déjà masqué est un no-op côté client.",
  },
  'conversations/receipts.ts': {
    kind: 'exempt',
    reads: 2,
    why:
      "La collection d'accusés (#4349) ne rend AUCUN contenu de message : ses " +
      'deux lectures servent `{id, senderId, createdAt}` (anti-spoof) et `{id}` ' +
      "(portée `recent`). Elle n'est pas pour autant aveugle au masquage — le " +
      'PLANCHER est appliqué sur les deux chemins (`reader.historyFloor()`, ' +
      'écriture et lecture), et un id situé sous le plancher est refusé en 404. ' +
      "L'exemption porte donc sur le CONTENU, jamais sur l'admission.",
  },
  // conversations/messages-advanced.ts → messages-advanced-reads.ts (#4284,
  // découpage par responsabilité). Même lecture, même raison ; seul le chemin a changé.
  'conversations/messages-advanced-reads.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      'Agrégat de statuts de lecture (id/senderId/createdAt/statusEntries) — ne rend aucun contenu de message. ' +
      'Masquer un message de SA propre vue ne le retire pas de la comptabilité de lecture des autres participants.',
  },
  'conversations/messages-after-read.ts': { kind: 'exempt', reads: 1, why: "Place les messages nommés par l'appelant (id, date) face à son plancher (#26215), et ne rend aucun contenu." },
  'me/export-sections.ts': {
    kind: 'exempt',
    reads: 2,
    why:
      "Export RGPD des messages que l'utilisateur a ÉCRITS (#20163), et leur total sous la MÊME clause (#26460). Le masquage est " +
      "une préférence d'affichage, pas un effacement : l'export doit rendre la donnée " +
      'telle que le responsable de traitement la détient.',
  },
  'user-deletions.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "C'est la route qui ÉCRIT le masquage (`bulk/delete-for-me`) : elle résout " +
      'les ids à masquer. Se filtrer elle-même rendrait un second masquage ' +
      'impossible.',
  },
  'user-stats.ts': {
    kind: 'exempt',
    reads: 2,
    why:
      "Statistiques d'activité sur les messages ENVOYÉS par l'utilisateur. Un " +
      'message retiré de sa vue reste un message qu\'il a envoyé.',
  },
  'links/utils/prisma-queries.ts': {
    kind: 'exempt',
    reads: 3,
    why: 'Analytics de liens de tracking — agrège des URLs, pas des messages lisibles.',
  },
  // admin/agent.ts → admin/agent-configs.ts (#4284, découpage par
  // responsabilité — GET /configs/:conversationId/messages) : même deux
  // lectures, même raison, seul le chemin a changé.
  'admin/agent-configs.ts': { kind: 'exempt', reads: 2, why: 'Surface admin/modération.' },
  // 3 → 4 (`07d57a92ad`) : la quatrième lecture est VOULUE, et elle est une
  // CORRECTION DE SÉCURITÉ, pas une surface nouvelle. #4384 avait fermé la
  // lecture du texte d'un message protégé sur `GET /admin/messages` ; le filtre
  // `?search=` de la MÊME route interrogeait toujours la colonne brute, si bien
  // qu'un modérateur ne pouvait plus LIRE un message à vue unique mais pouvait
  // le DEVINER terme à terme, en observant si la ligne apparaît. Le correctif
  // pré-balaye les candidats (`take: SEARCH_SCAN_CAP`), écarte les lignes
  // protégées par le prédicat PARTAGÉ `messageContentIsProtected`, puis pagine
  // sur les seuls identifiants servables. D'où un `findMany` de plus — sur le
  // chemin AVEC recherche uniquement, le chemin sans recherche gardant sa
  // pagination en base.
  //
  // Ce compte monte donc parce qu'un trou s'est fermé. L'incrémenter en le
  // disant est ce que ce cliquet demande ; le laisser rouge aurait appris à
  // ses lecteurs à le regeler sans lire.
  // 4 → 6 (#6516) : les deux lectures de plus sont les résolveurs de portée
  // de `withOrphanedSenderRepair` (un expéditeur disparu faisait rejeter
  // TOUTE la page admin en 500) — `select: { conversationId: true }`
  // uniquement, rejoué APRÈS l'échec, jamais de contenu à masquer.
  'admin/content.ts': { kind: 'exempt', reads: 6, why: 'Surface admin/modération.' },
  // Onze, INCHANGÉ après #4391 : la lecture de fenêtre de `GET /stats` n'a pas
  // disparu, elle a changé de FORME (`findMany` → `aggregateRaw`). C'est ce
  // que le balayage élargi rend visible.
  'admin/messages.ts': { kind: 'exempt', reads: 11, why: 'Surface admin/modération.' },
  // Déclarée par #4391 en même temps que l'élargissement du balayage : ses
  // quatre lectures sont des `aggregateRaw` (paires de traduction, utilisateurs
  // distincts par langue, volumes quotidiens), invisibles jusque-là.
  'admin/languages.ts': { kind: 'exempt', reads: 4, why: 'Surface admin/modération.' },
  'admin/system-rankings.ts': { kind: 'exempt', reads: 1, why: 'Surface admin/modération.' },
  // `admin/users.ts` a tenu 4 lectures, puis 2, puis AUCUNE — et il sort donc
  // de ce registre. Le trajet, dans l'ordre :
  //   4 → 2 (#4333 c.3) : `GET /admin/conversations/:id/messages` (2 des 4
  //   lectures) est passée en régime SOUVERAIN et a été extraite dans son
  //   propre fichier — voir l'entrée `admin/conversation-messages-sovereign.ts`
  //   ci-dessous, déjà EXEMPTE elle aussi.
  //   2 → 0 (#4284) : les deux portes qui lisent `Report` sont parties dans
  //   `admin/user-reports.ts` (budget de taille). Aucune lecture n'a disparu.
  // La lecture de messages de `admin/user-reports.ts` est la jointure de
  // `GET /admin/users/:userId/reported-messages` : `Report.reportedEntityId`
  // est polymorphe, donc la porte énumère les participations puis les messages
  // de l'utilisateur pour construire son filtre. Deux lectures, exemptées au
  // même titre que leur fichier d'origine.
  'admin/user-reports.ts': { kind: 'exempt', reads: 2, why: 'Surface admin/modération.' },
  // #8876 — `enrichReports` nomme ce qu'un signalement DÉSIGNE : UNE lecture de
  // `Message` par page (auteur, conversation, extrait). Exempte au titre de la
  // surface de modération — le modérateur lit ce que le signalant a vu, et le
  // masquage personnel d'un PARTICIPANT n'a pas à décider de ce qu'un signalement
  // lui montre. Ce qui PART est gardé ailleurs : l'extrait n'est servi qu'avec
  // `canModerateContent`, jamais pour un contenu protégé ou retiré
  // (`messageContentIsProtected`, `deletedAt`).
  'admin/reports-enrichment.ts': { kind: 'exempt', reads: 1, why: 'Surface admin/modération.' },
  // #7845 — deux lectures de COMPTE (`count` des messages envoyés, `findMany`
  // des seuls identifiants pour compter les signalements reçus) : aucune ne
  // sert un message, la fiche d'un membre ne rend que des nombres.
  'admin/user-member-stats.ts': { kind: 'exempt', reads: 2, why: 'Surface admin/modération.' },
  // #11510 — la pellicule de la même lecture SOUVERAINE : UNE lecture des
  // porteurs (`message.findMany` au curseur) pour servir leurs pièces, sous la
  // même projection de protection que la route des messages. Même raison
  // d'exemption que l'entrée ci-dessous.
  'admin/conversation-attachments-sovereign.ts': { kind: 'exempt', reads: 1, why: 'Lecture SOUVERAINE (#11510), même régime que admin/conversation-messages-sovereign.ts.' },
  'admin/conversation-messages-sovereign.ts': {
    kind: 'exempt',
    reads: 2,
    why:
      'Lecture SOUVERAINE (#4333 c.3 : BIGBOSS, motif écrit, tracée dans ' +
      'AdminAuditLog) de l\'INTÉGRALITÉ d\'une conversation à des fins de ' +
      "modération/investigation. Masquer les messages qu'un PARTICIPANT a " +
      "supprimés de SA PROPRE vue irait à l'encontre de l'objet du geste : un " +
      "administrateur enquêtant sur un signalement doit voir le message que " +
      "son auteur a tenté d'effacer de son côté, pas une vue déjà nettoyée par " +
      "l'un des participants. Le masquage PERSONNEL et la protection " +
      "SOUVERAINE (isViewOnce/isBlurred/effectFlags/expiresAt/encryptionMode, " +
      'appliquée par ce fichier) répondent à deux questions différentes.',
  },
  // 4 → 5 (audit 2026-10-04) : `engagementRate` compte les comptes EXPÉDITEURS
  // de la période (`aggregateRaw` sur `Message`) — un dénombrement, aucun contenu.
  'admin/analytics.ts': { kind: 'exempt', reads: 5, why: 'Surface admin/modération.' },
  'admin/dashboard.ts': { kind: 'exempt', reads: 3, why: 'Surface admin/modération.' },
  // #26481 — un dénombrement (`groupBy`), et l'aperçu que `dashboardRecentPreview.ts` résout (PREVIEW_SURFACES).
  'users/dashboardReads.ts': { kind: 'exempt', reads: 1, why: "L'aperçu lu est remplacé par `resolveVisibleLastMessages`, gardé par PREVIEW_SURFACES." },
};

/**
 * Les routes qui reçoivent un aperçu de ligne, et le fichier qui le MASQUE. La
 * lecture vit dans `utils/list-rows.ts` : un dénombrement des lectures ne dit
 * rien de cela, d'où leur déclaration séparée.
 */
// conversations/core.ts → conversations/core-list.ts (#4284 : GET
// /conversations, seule route de ce fichier à porter l'aperçu).
const PREVIEW_SURFACES: Readonly<Record<string, string>> = {
  'conversations/core-list.ts': 'conversations/core-list.ts',
  'conversations/search.ts': 'conversations/search.ts',
  'users/dashboardReads.ts': 'users/dashboardRecentPreview.ts',
};

const SOCKETIO_DIR = join(__dirname, '../../../socketio');

/**
 * La troisième frontière, et la seule que les deux balayages ci-dessus ne
 * pouvaient PAS voir : l'aperçu POUSSÉ.
 *
 * Les deux autres comptent des LECTURES — « ce que l'API rend quand on la
 * questionne ». Un émetteur temps réel ne répond à aucune question : il
 * recalcule le dernier message et le pousse dans la room personnelle de chaque
 * participant. Il n'est ni sous `src/routes/`, ni sous `src/services/`, si bien
 * que `GET /conversations` a longtemps résolu le masquage personnel pendant que
 * le fan-out remettait dans la ligne de liste le message que le lecteur venait
 * d'en retirer. Les deux moitiés du produit se contredisaient selon le canal.
 *
 * Le critère est la forme du défaut, pas le nom du fichier : recalculer un
 * dernier message (`findFirst` + `orderBy createdAt desc`) ET diffuser
 * `conversation:updated`. Une recherche par id (le fichier en contient) n'est
 * pas un recalcul d'aperçu et ne déclenche rien.
 */
const PUSHED_PREVIEW_MARKER = /resolvePersonalPreviewOverrides\s*(<[^>]*>)?\s*\(/;

const SERVICES_DIR = join(__dirname, '../../../services');

/**
 * La couche service, désormais CLASSÉE et non plus seulement dénombrée.
 *
 * Le cycle 108 avait figé ici un inventaire « non couvert », dont le cas
 * nommé était `MessageReadStatusService` : il comptait les non-lus avec pour
 * seul plancher le curseur de lecture, si bien qu'un utilisateur effaçant un
 * historique contenant des messages NON LUS gardait un badge comptant des
 * messages que la liste ne lui montre plus — un compteur que défiler ne peut
 * pas éteindre, puisqu'il n'y a plus rien à défiler. Le cycle 109 l'a corrigé,
 * et la déclaration passe de « combien de lectures » à la même classification
 * que les routes : applique, ou exempt avec sa raison.
 */
const SERVICE_LAYER_SURFACES: Record<string, Classification> = {
  // 7 → 5 lectures, 2 → 1 application (#7199) : les DEUX compteurs batchés
  // (liste et push temps réel) ne lisent plus `prisma.message` eux-mêmes — ils
  // délèguent au calcul partagé `unreadCountsCore.ts`, déclaré ci-dessous.
  // Aucune lecture n'a disparu, elle a changé de fichier ; et l'application
  // TEXTUELLE qui s'en va (`applyPersonalHistoryHiding` sur le chemin de la
  // liste) est remplacée par la fusion EN MÉMOIRE du cutoff dans le plancher,
  // exigée par `IN_MEMORY_HIDING_SURFACES` sur le fichier qui la porte.
  // 5 → 4 (#7451) : le GEL par message est parti dans `messaging/freezeMessageStatus.ts`
  // (déclaré plus bas). La lecture a changé de fichier, pas de nature — elle ne servait déjà aucun contenu.
  // 4 → 3 lectures, 1 → 0 application (#9630) : le compteur UNITAIRE
  // (`getUnreadCount`) est parti, entier, dans `unreadCountOfParticipant.ts`
  // (déclaré ci-dessous) — ce fichier hors budget ne pouvait plus grandir pour
  // y écarter les avis de capture. Aucune lecture n'a disparu.
  // 3 → 4 (#18731) : le balayage de contiguïté de la LIVRAISON n'applique PAS le masquage — décision motivée dans `decisions/2026-11-17-le-curseur-de-livraison-est-le-prefixe-contigu-de-la-remise-18731.md`.
  'MessageReadStatusService.ts': { kind: 'applies', reads: 3, applications: 0 }, // 4 → 3 (#25121) : les RÉSUMÉS d'accusés (ids, dates, aucun contenu) vivent dans le module ci-dessous.
  'messaging/readStatusSummaries.ts': { kind: 'applies', reads: 1, applications: 0 },
  // #9630 — le compteur unitaire : le `count` sous `applyPersonalHistoryHiding`
  // (masquage personnel ET avis de capture non adressés à ce lecteur), plus la
  // lecture des CANDIDATS avis de la fenêtre (identité et marque, aucun contenu)
  // dont il tire ce qu'il écarte — d'où une application pour deux lectures.
  'unreadCountOfParticipant.ts': { kind: 'applies', reads: 2, applications: 1 },
  // #9709 — le rattrapage traduit l'historique pour le lecteur qui ARRIVE : ce
  // qu'il a masqué de sa vue (historique effacé, messages supprimés pour lui)
  // ne lui est pas retraduit. Un invité sans compte n'a rien à masquer.
  'message-translation/ArrivalHistoryBackfill.ts': { kind: 'applies', reads: 1, applications: 1 },
  // #19200 — « En commun », Liens : fenêtre de compte et page ; le masquage personnel est jugé EN MÉMOIRE
  // (`hiddenFromReader`, marqueurs exigés par `IN_MEMORY_HIDING_SURFACES`), la fenêtre compte ce que la page sert.
  'relations/sharedLinks.ts': { kind: 'applies', reads: 2, applications: 0 },

  /**
   * #5759 — les succès de « parole » et « retouche ». Trois lectures, toutes
   * des COMPTES (`message.count`) filtrés sur `sender: { userId }` : ce que le
   * titulaire du succès a lui-même PRODUIT.
   *
   * Exempt pour deux raisons distinctes, et il faut les deux :
   *
   *  1. **rien n'est SERVI.** Ces lectures ne rendent aucun contenu, aucun
   *     auteur, aucun aperçu — seulement un entier comparé à un palier. Il n'y
   *     a donc rien à masquer : le masquage protège ce qu'un lecteur VOIT.
   *  2. **le masquage est personnel, la production ne l'est pas.** Effacer son
   *     historique cache ce qu'on a REÇU ; ça ne défait pas d'avoir envoyé.
   *     Appliquer le masquage ici ferait redescendre un succès parce que
   *     l'utilisateur a nettoyé sa vue — or un succès atteint reste à vie
   *     (règle porteur).
   */
  /**
   * #9315 — le verdict de la route par CHEMIN (`GET /attachments/file/*`). Une
   * lecture, qui ne projette que l'ÉTAT des messages porteurs d'un fichier
   * (`deletedAt`, `expiresAt`, `viewOnceBurnAt`, et le bloc de protection —
   * `isViewOnce`, `isBlurred`, `effectFlags`, `ephemeralDuration` — dont #9600
   * lit la nature pour dire si le fichier se lit par lecteur) pour décider si
   * ses octets peuvent encore partir. L'adresse SIGNÉE (#9600) connaît son
   * lecteur, mais elle sert le fichier d'un message que la liste lui a déjà
   * servi : son lecteur est jugé comme celui des routes par identifiant
   * (`attachmentReadVerdict.ts`, une `findUnique` hors du périmètre de ce garde). Aucun contenu, aucun aperçu, aucun
   * auteur n'est servi par elle : le masquage personnel protège ce qu'un
   * lecteur VOIT dans son historique, et une adresse de fichier n'en est pas
   * une surface (la route ne connaît pas le lecteur, #9315 « aucune
   * authentification exigée »).
   */
  'attachments/fileRouteVerdict.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Projette seulement l'état des messages porteurs d'un fichier (supprimé, " +
      'expiré, vue unique consommée) pour décider si ses octets partent encore ; ' +
      "aucun contenu servi, et la route ne connaît pas le lecteur dont l'historique serait masqué.",
  },
  /**
   * #13100 — le rattrapage du scellement au repos lit les IDENTIFIANTS des
   * messages d'une conversation `server`/`hybrid` pour en sceller les pièces.
   * Il ne sert rien à aucun lecteur : c'est une migration, pas une surface.
   */
  'attachments/atRest/atRestBackfill.ts': {
    kind: 'exempt',
    reads: 2,
    why:
      "Lit seulement les identifiants des messages d'une conversation chiffrée au repos, ou des pièces récentes, pour en sceller " +
      'les pièces sur le disque ; aucun lecteur, aucun contenu servi.',
  },
  /**
   * #26474 — la galerie et la recherche de pièces : l'agrégation ne rend que des
   * identifiants de pièces CANDIDATES. L'appelant les relit sous sa garde, qui
   * porte le masquage : `messageFilter` pour la galerie, le second passage de
   * `routes/attachments/search.ts` pour la recherche.
   */
  'attachments/newestPieces.ts': {
    kind: 'exempt',
    reads: 1,
    why: "Désigne des pièces candidates par leur identifiant ; aucun contenu servi, l'appelant relit chacune sous sa garde.",
  },
  /**
   * #26474 — la page des réactions d'une conversation, sous la même règle que la
   * route qui la relit (`conversations/messages-advanced-reads.ts`, déclarée plus haut).
   */
  'reactions/conversationReactionPage.ts': {
    kind: 'exempt',
    reads: 1,
    why: "Rend des identifiants de réactions et leur compte, jamais un message ; la route relit les lignes sous son plancher d'historique.",
  },
  /**
   * #9646 — relit la protection (cinq colonnes) des messages porteurs de pièces
   * DÉJÀ choisies et filtrées par l'appelant (galerie, détail — plancher et
   * masquage appliqués là), pour signer les adresses de celles qui
   * disparaissent. Elle ne choisit aucun message et n'en sert aucun contenu.
   */
  'attachments/signServedAttachments.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Relit seulement la protection des porteurs de pièces que l'appelant a déjà choisies sous son " +
      'plancher et son masquage, pour en signer les adresses ; aucun message choisi, aucun contenu servi.',
  },
  'achievements/GlobalAchievements.ts': {
    kind: 'exempt',
    reads: 3,
    why:
      'Comptes de la production PROPRE du titulaire (`sender: { userId }`), ' +
      'comparés à un palier de succès. Aucun contenu servi, donc rien à ' +
      "masquer ; et effacer son historique cache ce qu'on a reçu, sans défaire " +
      "d'avoir envoyé — masquer ici ferait redescendre un succès acquis.",
  },

  /**
   * G-122 — le pont ✦ de la ligne de liste. Il NOMME les auteurs des messages
   * non lus : exactement l'ensemble que le badge compte, donc exactement le
   * même masquage. Sans l'application, un auteur dont le lecteur a effacé
   * l'historique reviendrait le nommer dans la phrase du rang : la fuite que le
   * compteur, lui, ne fait plus depuis le cycle 109.
   *
   * `reads: 2` — une fenêtre agrégée par CHEMIN, jamais une lecture par
   * conversation ni par lecteur, ce qui reste l'invariant que ce compte garde :
   *   1. le chemin par lecteur (`applyPersonalHistoryHiding`, compté ci-dessous)
   *   2. le chemin BATCHÉ des viewers (REV-5/B2), qui lit UNE fenêtre commune
   *      pour N lecteurs puis la resserre par lecteur EN MÉMOIRE
   *
   * Le second n'appelle donc pas `applyPersonalHistoryHiding` — il n'aurait rien
   * à y faire, le masquage étant personnel et la requête commune — d'où
   * `applications: 1` et une déclaration dans `IN_MEMORY_HIDING_SURFACES`, seule
   * forme que le balayage puisse prouver sur ce chemin.
   */
  // Faute de cette déclaration, ce fichier passerait pour un lecteur à moitié
  // masqué : deux lectures, une seule application TEXTUELLE.
  'ConversationBridgeService.ts': { kind: 'applies', reads: 2, applications: 1 },

  // #17076 — la raison d'exemption d'avant (« une valeur stockée une fois et lue
  // par tout le monde ») est devenue à moitié fausse : ce fichier a désormais
  // DEUX fenêtres de régimes opposés, lues par `foldByPages` (#26457). `recompute()`
  // reconstruit la ligne PARTAGÉE — rien n'y est par lecteur, donc rien à masquer.
  // `foldFlooredWindow` plie la fenêtre d'UN lecteur, et c'est le régime où
  // `clear-history` et `delete-for-me` veulent dire quelque chose : il applique.
  'ConversationMessageStatsService.ts': { kind: 'applies', reads: 1, applications: 1 },
  'conversationCard.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Décompte des messages d'une carte de conversation (#8099) — un AGRÉGAT " +
      "affiché à côté du nombre de membres, identique pour tout lecteur, jamais " +
      'une liste : aucun message ne sort, seul le nombre. Même raison que ' +
      '`ConversationMessageStatsService.ts`.',
  },
  'ExpiredMessagesCleanupService.ts': {
    kind: 'exempt',
    reads: 2,
    why:
      "Balayage de rétention côté serveur : il détruit les messages arrivés à " +
      "expiration, sans lecteur, et les réponses qui les citent (#8630). Masquer une ligne à la destruction la ferait " +
      'survivre indéfiniment à la préférence d\'affichage d\'un seul utilisateur.',
  },

  // #7451 — les deux moitiés du décompte éphémère. Aucune des deux ne SERT de
  // contenu : le masquage protège ce qu'un lecteur VOIT, et ces lectures ne
  // rendent rien à personne.
  // #7578 — la purge du contenu d'une vue unique : balayage serveur, sans
  // lecteur et de portée GLOBALE (filtré par `viewOnceBurnAt`), qui ne sélectionne
  // ni expéditeur ni contenu servi. Même famille qu'ExpiredMessagesCleanupService.
  'messaging/purgeViewOnceContent.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Purge serveur du contenu d'une vue unique arrivée à échéance, sans lecteur " +
      "et de portée globale (`viewOnceBurnAt`) : elle ne sert rien à personne. " +
      "Masquer ou réparer ici laisserait survivre un contenu que tous ont ouvert.",
  },
  // #11269 — le rattrapage des médias à vue unique lus par tous : même famille
  // que la purge, dont il ne fait que réarmer l'échéance.
  'messaging/viewOnceMediaCatchUp.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Rattrapage serveur, sans lecteur et de portée globale (`isViewOnce`), qui " +
      "réarme l'échéance de purge des vues uniques lues par tous : il ne sert rien " +
      "à personne. Masquer ici laisserait survivre des octets que tous ont ouverts.",
  },
  'messaging/freezeMessageStatus.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Fenêtre du gel d'accusés (`select: { id: true }`) : elle décide quelles " +
      'lignes de statut écrire, pas ce qui est servi. Masquer ici ferait ' +
      "qu'un message effacé de l'historique personnel d'un lecteur ne serait " +
      'jamais marqué livré pour lui — donc compté non lu à vie.',
  },
  // #26474 et #26481 — des ids pour retirer des notifications, et des dénombrements de ce qu'on a ÉCRIT : rien n'est servi.
  'conversations/obsoleteConversation.ts': { kind: 'exempt', reads: 1, why: 'Lit les ids dont les notifications partent avec la conversation : masquer en laisserait survivre.' },
  'messaging/authoredMessages.ts': { kind: 'exempt', reads: 1, why: "Compte les messages ENVOYÉS par la personne : en retirer un de sa vue ne l'efface pas de ce compte." },
  'conversations/globalArrivalsNotice.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Ligne d'arrivées de Meeshy Global (#7740) : relit les messages SYSTÈME " +
      "de la fenêtre (`select: { id, metadata, deletedAt }`) pour retrouver la " +
      "ligne ouverte et y ajouter un arrivant. Écriture serveur, sans lecteur : " +
      "masquer ici ouvrirait une seconde ligne dès qu'un seul membre a effacé la sienne.",
  },
  'game/MissionHabits.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Heures habituelles d'écriture du titulaire pour sa mission personnelle (#9539) : " +
      'ses 150 derniers messages ENVOYÉS, `select: { createdAt: true }`, réduits à un ' +
      "histogramme qui n'entre que dans le tirage de sa plage. Aucun contenu servi, " +
      "à personne ; et effacer son historique cache ce qu'on a reçu, sans défaire " +
      "d'avoir écrit à ces heures-là.",
  },
  'messaging/messagePostSaveEffects.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Anti-répétition de Meeshy Global (#7740) : compare le texte qu'on VIENT " +
      "d'envoyer aux derniers de Global (`select: { content: true }`) pour " +
      'décider du crédit d\'engagement, et ne rend rien. Masquer ici laisserait ' +
      'un lecteur regagner des points en répétant ce qu\'il a effacé chez lui.',
  },
  'onboarding/OnboardingService.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Suggestions d'onboarding (#7729) : ne lit que des `senderId` récents de " +
      'Global pour proposer des personnes à suivre, jamais un contenu servi. ' +
      "Le masquage personnel porte sur l'historique affiché, pas sur qui parle.",
  },
  'traces/storyViewTrace.ts': { kind: 'exempt', reads: 1, why: "Mode fantôme (#25120) : ne lit que les `senderId` des réponses en message à une story, pour savoir qui y a réagi ; aucun contenu servi. Effacer son historique ne défait pas qu'on ait répondu." },
  'relations/pairHistory.ts': { kind: 'exempt', reads: 1, why: "« Notre histoire » (#19378) : des DATES et un comptage, jamais un contenu servi — effacer son historique ne défait pas qu'on se soit parlé." },
  'posts/directContactVisibility.ts': {
    kind: 'exempt', reads: 1,
    why:
      "Lien d'un choisi d'un post ONLY (#14105) : ne lit que les `senderId` des messages qu'il a " +
      "lui-même écrits dans une conversation directe avec l'auteur, pour décider s'il est prévenu, " +
      "jamais un contenu servi. Effacer son historique cache ce qu'on a reçu, sans défaire " +
      "qu'on se soit parlé.",
  },
  'messaging/afterReadDeparture.ts': { kind: 'exempt', reads: 1, why: "Départ du lecteur (#18556) : relit l'ÉTAT de ce qu'il a lu pendant un regard pour le brûler chez lui ; aucun contenu rendu." },
  'messaging/consumeAfterReadMessages.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Consommation flamme-œil (#8302) : elle lit le bitfield et l'expéditeur " +
      "des messages que le lecteur VIENT de voir, et ne rend aucun contenu. " +
      'Un masquage personnel empêcherait ce lecteur de faire disparaître ' +
      'chez lui ce qu\'il a vu — le contraire de la directive.',
  },
  'messaging/quoteHistoryFloor.ts': { kind: 'exempt', reads: 1, why: "Citation d'avant le plancher (#26215) : elle lit l'identifiant et la date des messages CITÉS pour retirer leur citation, et ne rend aucun contenu." },
  'messaging/quoteCascade.ts': {
    kind: 'exempt',
    reads: 2,
    why:
      "Chaîne citée (#8630) : elle lit identifiants, expéditeur et échéance des " +
      "messages CITÉS (vers le haut) et les identifiants des RÉPONSES (vers le bas) " +
      "pour décider ce qui est mort pour un lecteur, et ne rend aucun contenu. " +
      "Masquer ici laisserait vivre, chez qui a effacé l'original de son historique, " +
      "une réponse à un éphémère déjà détruit pour lui.",
  },
  'messaging/attachmentSendAdmission.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Admission des pièces d'un envoi (#9587) : elle lit l'identifiant, la " +
      "conversation et le `clientMessageId` des messages qui PORTENT déjà les " +
      "pièces déclarées, pour reconnaître le réessai idempotent du MÊME envoi. " +
      "Elle ne rend aucun contenu ; masquer ici refuserait le réessai d'un " +
      "envoi de l'auteur sous prétexte qu'il a effacé son propre historique.",
  },
  'messaging/captureNoticeRetention.ts': {
    kind: 'exempt',
    reads: 3,
    why:
      "Durée des avis de capture (#9629) : la cascade relit les avis vivants d'une " +
      "conversation pour avancer leur échéance, le rattrapage relit ceux qui n'en " +
      "ont pas et l'échéance des messages qu'ils nomment. Aucun contenu n'est " +
      "servi : ce sont des écritures d'échéance, pour TOUS les lecteurs à la fois.",
  },
  'messaging/captureNoticeVisibility.ts': {
    kind: 'exempt',
    reads: 2,
    why:
      "Audience des avis de capture (#9629, #9630) : ses deux lectures rendent " +
      "l'identité, l'auteur et la métadonnée des avis vivants, puis l'horloge et " +
      "l'auteur des messages qu'ils nomment — aucun contenu. Le masquage du " +
      "lecteur n'y est pas APPLIQUÉ en `where`, il y est JUGÉ : un avis se sert " +
      "si le lecteur lit le message capturé (`readableByReader` sur SON plancher " +
      "et SON masquage), et les ids refusés rejoignent le masquage de la surface.",
  },
  'messaging/contentCaptureNotices.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Avis de capture (#9617) : il lit la protection et l'expéditeur des " +
      "messages déclarés capturés, et ne rend aucun contenu. Le droit du " +
      "lecteur, masquage personnel COMPRIS, est jugé message par message par " +
      "`readerMayReadMessage` avec `whenHidingUnreadable: 'refuse'` : un " +
      "message masqué pour l'acteur n'est jamais annoncé.",
  },
  'messaging/ephemeralCountdown.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Écriture d'échéance à la réception : elle lit la durée et l'expéditeur " +
      "d'un message que le destinataire VIENT de recevoir, et ne rend aucun " +
      'contenu. Un masquage personnel arrêterait le décompte de ce lecteur — ' +
      'soit exactement le contraire de ce que la directive demande.',
  },

  // #5689 — même famille qu'ExpiredMessagesCleanupService juste au-dessus,
  // pour la même raison : un balayage de purge de compte supprimé, sans
  // lecteur, qui détruit les messages du compte plutôt que de les masquer
  // pour un utilisateur en particulier.
  'messaging/anonymizeDeletedAccountMessages.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Balayage de purge de compte supprimé, à la fin de sa période de grâce : " +
      'il détruit le contenu des messages du compte (destination fixée par ' +
      "privacy.json), sans lecteur. Masquer une ligne à la destruction la " +
      'ferait survivre indéfiniment à la préférence d\'affichage d\'un seul ' +
      'utilisateur — même raisonnement, même exemption.',
  },

  // #6501 — même famille encore : une passe d'INTÉGRITÉ, sans lecteur, qui
  // cherche les messages dont l'expéditeur a disparu pour les réparer.
  'messaging/repairOrphanedMessageSenders.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Réparation d'intégrité, jamais une surface servie : elle cherche, dans " +
      "une conversation entière, les messages dont le Participant expéditeur a " +
      "disparu — un seul fait rejeter la lecture de TOUS les membres. Masquer " +
      "une ligne pour un lecteur la laisserait casser la conversation des autres.",
  },

  // #6516 — le résolveur de PORTÉE partagé par tous les lecteurs qui
  // branchent `withOrphanedSenderRepair` sans connaître leur conversation
  // d'avance. Sa seule lecture ne sert jamais de contenu : `select: {
  // conversationId: true }`, rien de plus — la même raison que
  // `repairOrphanedMessageSenders.ts` juste au-dessus, un cran plus haut.
  'messaging/withOrphanedSenderRepair.ts': {
    kind: 'exempt',
    reads: 1,
    why:
      "Résolveur de portée : lit uniquement `conversationId` pour les messages " +
      "dont l'id est déjà connu, jamais leur contenu ni leur expéditeur. Rien à " +
      'masquer pour un lecteur qui ne reçoit aucun texte.',
  },

  /**
   * #7199 — le calcul de non-lu, extrait de `MessageReadStatusService.ts` pour
   * que la LISTE et le PUSH temps réel comptent par la même implémentation.
   * Sa lecture unique sert les deux badges, donc elle doit masquer : mais elle
   * ne peut pas le faire par un `where`, pour la même raison que
   * `ConversationBridgeService.ts` — UNE requête sert N lecteurs, et le
   * masquage est personnel. D'où `applications: 0` et deux marqueurs EN
   * MÉMOIRE ci-dessous, seule forme que le balayage puisse prouver ici.
   */
  'unreadCountsAcross.ts': { kind: 'applies', reads: 1, applications: 0 }, // #26453 : le même calcul, une ligne par conversation ; masqué par le plancher reçu, marqueurs ci-dessous.
  'unreadCountsCore.ts': { kind: 'applies', reads: 3, applications: 0 }, // 1 → 3 (#26457) : le lecteur seul se compte dans la base, sans message masqué.

  /**
   * #7377 — la liste des favoris de message. Sa lecture unique charge les
   * messages étoilés d'une page qui traverse PLUSIEURS conversations :
   * `applyPersonalHistoryHiding` ne merge qu'un SEUL `where`, d'où
   * `applications: 0` et le masquage appliqué EN MÉMOIRE, conversation par
   * conversation, après le keyset — même forme que `sync/messages.ts`. Les
   * marqueurs de `IN_MEMORY_HIDING_SURFACES` ci-dessous en sont la preuve.
   */
  'messaging/messageStars/StarredMessagesReader.ts': { kind: 'applies', reads: 1, applications: 0 },
  // #14619 — la recherche de la liste des conversations : ses lectures
  // partagent la MÊME disjonction par conversation, où chaque conversation
  // bornée reçoit `applyPersonalHistoryHiding` — une seule application pour
  // toutes, comme `conversations/messages-search.ts`.
  //
  // TROIS depuis #16574 (`cb3e6d2ab`), qui a ajouté les TRANSCRIPTIONS —
  // cliquet resté ROUGE sur `dev` faute de redéclaration. Bien masquée : les
  // trois `findMany` répandent le même `base`, la disjonction qu'a déjà bornée
  // `applyPersonalHistoryHiding`.
  'search/globalMessageSearch.ts': { kind: 'applies', reads: 3, applications: 1 },

  /**
   * #10006 — le retrait du seed World Wide (`removeWorldSeed`,
   * `scripts/world-seed-remove.ts`). Sa lecture unique est un `count` scopé à
   * UNE conversation (le seed), qui ne sert à rien d'autre qu'à REFUSER la
   * purge dès qu'un message existe — jamais à rendre un contenu, un auteur ou
   * un aperçu. Même raison que `attachments/fileRouteVerdict.ts` ci-dessus :
   * rien n'est SERVI, donc rien à masquer.
   */
  'world/worldSeedOperations.ts': { kind: 'exempt', reads: 1, why:
      "Compte les messages d'UNE conversation (le seed World Wide) pour décider " +
      "si sa purge doit être refusée — aucun contenu, auteur ni aperçu servi." },
};

/**
 * Le troisième compteur de non-lus applique le masquage EN MÉMOIRE, pas par un
 * `where` Prisma : la poussée temps réel (`conversation:unread-updated`) fait
 * une requête pour tous les participants à la fois et découpe le résultat par
 * lecteur. Un `applyPersonalHistoryHiding` n'y a donc rien à faire, et le
 * balayage ci-dessus ne peut pas le voir — exactement la forme qui échappe à un
 * dénombrement naïf, d'où sa déclaration séparée (même raison que les aperçus
 * imbriqués plus bas).
 */
const IN_MEMORY_HIDING_SURFACES: Record<string, readonly string[]> = {
  /**
   * #7199 — `exclusiveFloorMsFor(` a suivi le calcul dans `unreadCountsCore.ts`
   * (déclaré juste en dessous). Ce qui reste ici est ce que ce fichier fait
   * encore lui-même : CHARGER le masquage de chaque lecteur, et le REMETTRE au
   * calcul partagé — `unreadFloorFor(` tombe avec elle. #20873 : `proven…(`, pas
   * `load…(` — seule porte qui DIT qu'une lecture n'a pas conclu (3e axe dessous).
   */
  'MessageReadStatusService.ts': [
    'provenPersonalHistoryHidingByUser(',
    'provenPersonalHistoryHidingByConversation(',
    'unreadFloorFor(',
  ],
  'unreadCountOfParticipant.ts': ['provenPersonalHistoryHiding(', 'applyPersonalHistoryHiding('],

  /**
   * Le calcul partagé lui-même. Ses DEUX coupes personnelles sont exigées
   * séparément parce qu'elles se perdent séparément, exactement comme pour
   * `ConversationBridgeService.ts` : `exclusiveFloorMsFor(` fond la coupure
   * d'historique dans le plancher de lecture, `!hidden.has(` écarte un par un
   * les messages effacés pour soi. `!hidden.has(` et non `hiddenMessageIds` :
   * le nom seul survivrait à la suppression du filtre (il reste porté par le
   * type et par la CONSTRUCTION de l'ensemble) — un marqueur doit tomber avec
   * ce qu'il garde.
   */
  'unreadCountsAcross.ts': ['floor.floorMs', 'floor.hiddenMessageIds === null', 'measureUnreadCounts('],
  'unreadCountsCore.ts': ['exclusiveFloorMsFor(', '!hidden.has(', 'floors[0].hiddenMessageIds === null ?'],

  /**
   * #7377 — la liste des favoris CHARGE le masquage de chaque conversation de
   * la page et le remet au verdict de lecture ; le verdict porte les deux
   * coupes, exigées séparément parce qu'elles se perdent séparément : les
   * messages retirés un par un (`hiddenMessageIds.includes(`) et l'historique
   * effacé (`clearHistoryBefore`, comparé en `gte` comme le `where` partagé).
   */
  'messaging/messageStars/StarredMessagesReader.ts': [
    'loadPersonalHistoryHidingByConversation(',
    'readableByReader(',
  ],
  'messaging/messageStars/starredMessageVerdict.ts': [
    'reader.hiding.hiddenMessageIds.includes(',
    'const cutoff = reader.hiding.clearHistoryBefore;',
  ],

  /**
   * La passe par LECTEURS de `buildBridgeDataForViewers` (REV-5/B2) a la MÊME
   * forme : une fenêtre commune à tous les destinataires, donc un masquage qui
   * ne peut pas entrer dans la clause SQL. Il est appliqué en mémoire, lecteur
   * par lecteur. Ses deux coupes personnelles sont exigées SÉPARÉMENT parce
   * qu'elles se perdent séparément — `exclusiveFloorMsFor` fond la coupure
   * d'historique dans le plancher de lecture, `hiddenMessageIds?.has` écarte les
   * messages effacés un par un. Retirer l'un de ces trois marqueurs, c'est faire
   * fuiter dans le pont ✦ d'un lecteur des messages qu'il a effacés pour lui.
   *
   * `hiddenMessageIds?.has(` et non `hiddenMessageIds` : le nom seul est
   * satisfait par la CONSTRUCTION de l'ensemble, vingt lignes plus haut, et
   * survit donc à la suppression de son USAGE — vérifié, le marqueur large reste
   * vert quand on retire le filtre (cycle 62 bis). Un marqueur doit tomber avec
   * ce qu'il garde.
   */
  'relations/sharedLinks.ts': ['loadPersonalHistoryHidingByConversation(', 'hiddenFromReader('],
  'ConversationBridgeService.ts': [
    'loadPersonalHistoryHidingByUser(',
    'exclusiveFloorMsFor(',
    'hiddenMessageIds?.has(',
  ],
};

/**
 * Le même besoin, sous `src/routes/` cette fois (#3616) : l'aperçu de
 * transfert de `messages-list-query.ts` relit son message SOURCE par id, hors
 * du `where` de la liste principale, et ces sources peuvent appartenir à
 * PLUSIEURS conversations dans une même page — `applyPersonalHistoryHiding`
 * ne peut merger qu'un seul `where`. Le masquage du lecteur y est donc
 * appliqué EN MÉMOIRE, par conversation source, exactement comme
 * `ConversationBridgeService.ts` ci-dessus. Sans ces marqueurs, le
 * `applications: 0` déclaré pour ce fichier se relirait comme un trou.
 */
const ROUTE_IN_MEMORY_HIDING_SURFACES: Record<string, readonly string[]> = {
  'conversations/messages-list-query.ts': [
    'loadPersonalHistoryHidingByConversation(',
    'hiddenMessageIds.includes(',
    'clearHistoryBefore',
  ],
  // #9899 — le verdict de lecture vient de `messageReadAccess.ts` (son énoncé
  // unique : plancher et masquage personnel), la route en tient trois choses :
  // l'APPEL, la posture fail-closed, et le FILTRE de ce qu'elle sert. Le nom de
  // l'appel seul survivrait à la suppression de son usage — `readable.has(` est
  // ce qui tombe avec le filtre. La posture figure aux DEUX appels (écriture et
  // lecture) : un marqueur de texte ne dit pas lequel a changé, et ce sont les
  // témoins de comportement de `conversation-shared-translations*.test.ts` (« le
  // masquage personnel de l'appelant ne répond pas ») qui tiennent chacun d'eux.
  'conversations/shared-translations.ts': [
    'readerMayReadMessage(',
    'readerMayReadMessages(',
    "whenHidingUnreadable: 'refuse'",
    'readable.has(',
  ],
};

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return entry === '__tests__' ? [] : walk(full);
    return full.endsWith('.ts') ? [full] : [];
  });

const countMatches = (source: string, pattern: RegExp): number =>
  (source.match(new RegExp(pattern.source, 'g')) ?? []).length;

const scan = () => {
  const files = walk(ROUTES_DIR);
  return files
    .map((full) => ({
      relative: full.slice(ROUTES_DIR.length + 1),
      source: readFileSync(full, 'utf8'),
    }))
    .map((file) => ({
      ...file,
      reads: countMatches(file.source, MESSAGE_READ),
      applications: countMatches(file.source, APPLY_HIDING),
    }))
    .filter((file) => file.reads > 0);
};

describe('personal history hiding — dénombrement des surfaces de lecture', () => {
  it('refuses to pass on an empty scan', () => {
    expect(scan().length).toBeGreaterThan(5);
  });

  it('declares every route file that reads messages — no undeclared surface', () => {
    const undeclared = scan()
      .filter((file) => SURFACES[file.relative] === undefined)
      .map((file) => file.relative);

    expect(undeclared).toEqual([]);
  });

  it('declares no surface that has stopped reading messages', () => {
    const scanned = new Set(scan().map((file) => file.relative));
    const stale = Object.keys(SURFACES).filter((relative) => !scanned.has(relative));

    expect(stale).toEqual([]);
  });

  it('counts exactly the reads each surface declares', () => {
    const drift = scan()
      .filter((file) => SURFACES[file.relative]?.reads !== file.reads)
      .map((file) => `${file.relative}: declared ${SURFACES[file.relative]?.reads}, found ${file.reads}`);

    expect(drift).toEqual([]);
  });

  it('counts exactly the hiding applications each filtered surface declares', () => {
    const drift = scan()
      .filter((file) => SURFACES[file.relative]?.kind === 'applies')
      .filter((file) => {
        const declared = SURFACES[file.relative] as Extract<Classification, { kind: 'applies' }>;
        return declared.applications !== file.applications;
      })
      .map((file) => `${file.relative}: found ${file.applications}`);

    expect(drift).toEqual([]);
  });

  it('leaves no hiding application in a surface declared exempt', () => {
    const contradictions = scan()
      .filter((file) => SURFACES[file.relative]?.kind === 'exempt' && file.applications > 0)
      .map((file) => file.relative);

    expect(contradictions).toEqual([]);
  });

  it('gives every exemption a stated reason', () => {
    const unexplained = Object.entries(SURFACES)
      .filter(([, classification]) => classification.kind === 'exempt')
      .filter(([, classification]) => (classification as { why: string }).why.trim().length < 20)
      .map(([relative]) => relative);

    expect(unexplained).toEqual([]);
  });

  const scanServices = () =>
    walk(SERVICES_DIR)
      .map((full) => {
        const source = readFileSync(full, 'utf8');
        return {
          relative: full.slice(SERVICES_DIR.length + 1),
          source,
          reads: countMatches(source, MESSAGE_READ),
          applications: countMatches(source, APPLY_HIDING),
        };
      })
      .filter((file) => file.reads > 0)
      .sort((a, b) => a.relative.localeCompare(b.relative));

  it('classe chaque lecteur de messages de la couche service — aucun ne reste tacite', () => {
    const scanned = scanServices();

    expect(scanned.length).toBeGreaterThan(0);
    // Les DEUX côtés trient par `localeCompare`, comme `scanServices`.
    // `Array.prototype.sort()` nu compare par point de code : il range toute
    // minuscule APRÈS toute majuscule, et les deux ordres ne coïncidaient ici
    // que par accident — tant qu'aucune surface ne vivait dans un
    // sous-répertoire à initiale minuscule autre que `messaging/`. La première
    // qui l'a fait (`achievements/`, #5759) a révélé la divergence : le témoin
    // rougissait sur un ORDRE, en accusant un contenu qui, lui, était juste.
    expect(scanned.map((f) => f.relative)).toEqual(
      Object.keys(SERVICE_LAYER_SURFACES).sort((a, b) => a.localeCompare(b)),
    );
  });

  it('compte exactement les lectures et les applications que la couche service déclare', () => {
    const drift = scanServices()
      .filter((file) => {
        const declared = SERVICE_LAYER_SURFACES[file.relative];
        if (declared === undefined) return true;
        if (declared.reads !== file.reads) return true;
        return declared.kind === 'applies'
          ? declared.applications !== file.applications
          : file.applications > 0;
      })
      .map((file) => `${file.relative}: ${file.reads} lectures, ${file.applications} applications`);

    expect(drift).toEqual([]);
  });

  it('tient les applications EN MÉMOIRE, que le balayage ne peut pas voir', () => {
    const missing = Object.entries(IN_MEMORY_HIDING_SURFACES).flatMap(([relative, markers]) => {
      const source = readFileSync(join(SERVICES_DIR, relative), 'utf8');
      return markers.filter((marker) => !source.includes(marker)).map((marker) => `${relative}: ${marker}`);
    });

    expect(missing).toEqual([]);
  });

  it('tient les applications EN MÉMOIRE côté routes (#3616), que le balayage ne peut pas voir', () => {
    const missing = Object.entries(ROUTE_IN_MEMORY_HIDING_SURFACES).flatMap(([relative, markers]) => {
      const source = readFileSync(join(ROUTES_DIR, relative), 'utf8');
      return markers.filter((marker) => !source.includes(marker)).map((marker) => `${relative}: ${marker}`);
    });

    expect(missing).toEqual([]);
  });

  it('résout le masquage sur les aperçus POUSSÉS, hors de portée des deux balayages', () => {
    const scan = (dir: string): string[] =>
      readdirSync(dir).flatMap((entry) => {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          return entry === '__tests__' ? [] : scan(full);
        }
        if (!entry.endsWith('.ts')) return [];
        const source = readFileSync(full, 'utf8');
        const recomputesPreview =
          /message\.findFirst\s*\(/.test(source) && /orderBy:\s*\{\s*createdAt:\s*'desc'\s*\}/.test(source);
        const pushesConversationUpdated = source.includes('CONVERSATION_UPDATED');
        if (!recomputesPreview || !pushesConversationUpdated) return [];
        return PUSHED_PREVIEW_MARKER.test(source) ? [] : [full.slice(SOCKETIO_DIR.length + 1)];
      });

    expect(scan(SOCKETIO_DIR)).toEqual([]);
  });

  it('resolves every row preview a route receives, which counting reads cannot see', () => {
    const receiving = walk(ROUTES_DIR)
      .map((full) => ({ relative: full.slice(ROUTES_DIR.length + 1), source: readFileSync(full, 'utf8') }))
      .filter(({ source }) => /await (completeListRows|loadRowRelations)\(/.test(source) && !/export async function loadRowRelations/.test(source))
      .map(({ relative }) => relative);
    const unmasked = Object.values(PREVIEW_SURFACES)
      .filter((resolver) => !readFileSync(join(ROUTES_DIR, resolver), 'utf8').includes('resolveVisibleLastMessages('));

    expect(receiving.sort()).toEqual(Object.keys(PREVIEW_SURFACES).sort());
    expect(unmasked).toEqual([]);
  });
});
