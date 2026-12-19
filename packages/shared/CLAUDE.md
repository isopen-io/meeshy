# packages/shared - Shared Types & Schema

> ## ⛔ Aucune feature sans issue — règle de démarrage (directive 2026-08-26)
> **Avant d'écrire la première ligne d'une feature, d'une amélioration ou d'un correctif non trivial**, ouvrir (ou retrouver) son **issue** dans `isopen-io/meeshy`, la placer dans un **milestone précis** (nommé par le résultat attendu, avec échéance) et l'inscrire au projet « Meeshy — pilotage » (https://github.com/orgs/isopen-io/projects/1) avec `Status = In Progress`. Le commit qui livre la ferme (`Closes #n`) avec sa preuve (gate, mesure, PR). **Une tâche sans issue n'existe pas ; un travail sans milestone n'est pas planifié.** Ce qu'on découvre en chemin (dette, dimension non mûre, suivi) devient une issue à son tour — jamais une ligne dans un fichier ou une page. Détail : § « Pilotage du développement » du `CLAUDE.md` racine.

## Purpose
Single source of truth for TypeScript types, Prisma schema, encryption, validation, and Socket.IO event definitions shared across all services.

## Structure
```
types/              → 46+ TypeScript type files
  index.ts          → Public API exports
  socketio-events.ts → Facade: re-exporte socketio-events/ (adresse stable)
  socketio-events/   → Un fichier par domaine + event-names.ts (constantes)
                       et event-maps.ts (ServerToClient/ClientToServer)
  message.ts        → GatewayMessage, UIMessage types
  conversation.ts   → Conversation + related types
  user.ts           → User types
  preferences/      → User preference types
utils/              → Validation, errors, language config
  validation.ts     → Zod schemas (CommonSchemas)
  languages.ts      → 60+ language definitions with TTS/STT caps
  errors.ts         → ErrorCode enum + createError helper
encryption/         → Signal Protocol & E2EE
  SharedEncryptionService.ts
  CryptoAdapter.ts
prisma/
  schema.prisma     → MongoDB schema (THE source of truth)
  client/           → Generated Prisma client
```

## Schema Field Notes

### `Conversation.firstMessageSentAt: DateTime?`
`null` on a `direct` conversation means no message has been sent yet — the DM stays silent/invisible to every participant except its creator until the first message flips the field (see `services/gateway/decisions.md` § "Un DM direct créé sans message reste silencieux jusqu'au premier envoi", 2026-08-10). Non-`direct` conversations never set this field.

**Absent vs `null` trap**: this field was added by migration and never backfilled — every `Conversation` document created before 2026-08-10 has the field **ABSENT**, not `null`. On the MongoDB connector, Prisma's `{ firstMessageSentAt: null }` matches ONLY documents where the field is present-and-null; it does NOT match documents where the field is absent. Crucially, negating it does not fix this: `NOT: { firstMessageSentAt: null }` ALSO excludes absent-field documents on this connector (Prisma wraps scalar filters, negated or not, so absent-field documents never match either form) — it only matches documents where the field is explicitly present-and-non-null. A query deciding DM visibility therefore MUST be written as an OR of both cases: `OR: [{ NOT: { firstMessageSentAt: null } }, { firstMessageSentAt: { isSet: false } }]` (already-set ⇒ visible OR absent-legacy ⇒ visible) — same idiom as `deletedForMe` in `services/gateway/src/routes/conversations/core.ts`. A bare positive `firstMessageSentAt: null` check alone would incorrectly hide every pre-migration conversation, and a bare `NOT: { firstMessageSentAt: null }` alone would incorrectly hide them too (this was a real pre-merge bug, corrected 2026-08-10). The guarded writes that flip the field on first message (the null-guard CAS pattern) correctly use the positive form instead, since they intentionally target ONLY conversations that had the field explicitly initialized to `null` at creation time — a legacy conversation with the field absent is not a candidate for the flip and does not need one (it's already visible via the OR-based read-side check above).

### `@default([])` sur une liste scalaire ne dit RIEN de l'existant (#23627)

Un défaut de schéma s'applique à l'ÉCRITURE d'une ligne neuve. Il ne pose rien
sur les lignes qui PRÉCÈDENT la colonne — mesuré : **796 des 1 214 `CallSession`
n'avaient pas `invitedUserIds`** malgré son `@default([])` (#22268). Ce schéma
l'écrit lui-même d'une autre liste : `GameSeason.creditedSteps` est « absent
d'une saison d'avant le sceau ».

Conséquence, et c'est la seule qui compte : **une négation (`NOT`) sur une liste
scalaire écarte ces lignes en silence**, et il n'existe **aucun remède au niveau
de la clause** — `isSet` n'existe pas sur une liste scalaire, `equals: []`
n'apparie que la liste PRÉSENTE et vide, et `isEmpty` devient un `$size` que
MongoDB REFUSE quand la clé manque (`P2010`, #23626). Les deux seuls remèdes
sont un AVAL qui reprend l'absence (relecture positive, lecture-écriture en
transaction) ou une REPRISE des lignes — portée par
`scripts/migrations/mongodb/022_backfill_fields_read_under_negation.js`, qui est
le site UNIQUE de ces reprises (le dépôt a DEUX répertoires de migrations, et
#23627 a écrit un doublon pour n'avoir regardé que l'autre). **Cette migration
ne s'exécutait pas** : sa première instruction ombrait le global `db` et jetait
avant toute écriture, et le lanceur ne la listait même pas — réparé par #23683,
mais son EXÉCUTION reste à faire.

Chaque négation de liste de la passerelle porte donc son VERDICT écrit, par site,
dans `services/gateway/src/__tests__/negated-filter-on-absent-field-guard.test.ts`
(`NEGATIONS_DE_LISTE`) : `voulue` quand écarter l'absence est juste — la raison
disant si c'est l'absence qui le veut ou un aval qui la reprend — et `reprise`
quand c'est un défaut qu'aucune clause ne ferme, avec son issue. `@default([])`
y est relevé et confronté au schéma, mais il n'absout plus aucun site.

## Socket.IO Event Convention
**Format**: `entity:action-word` (colons + hyphens, NEVER underscores)

```typescript
// packages/shared/types/socketio-events/event-names.ts
export const SERVER_EVENTS = {
  MESSAGE_NEW: 'message:new',
  REACTION_ADDED: 'reaction:added',
  TYPING_START: 'typing:start',
  // ...
};

export const CLIENT_EVENTS = {
  MESSAGE_SEND: 'message:send',
  MESSAGE_SEND_WITH_ATTACHMENTS: 'message:send-with-attachments',
  REACTION_ADD: 'reaction:add',
  // ...
};

export const ROOMS = {
  conversation: (id: string) => `conversation:${id}`,
  user: (id: string) => `user:${id}`,
  feed: (id: string) => `feed:${id}`,
  call: (id: string) => `call:${id}`,
};
```

## Message Types
- **GatewayMessage**: Backend/API model (aligned with Prisma)
- **UIMessage**: Frontend display model (visual state included)
- Convert: `gatewayToUIMessage()`, access: `getDisplayContent(msg, lang)`

## API Response Standard
```typescript
interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
  code?: string;
  pagination?: { total, offset, limit, hasMore };
}
```

## Status Types
```typescript
type ProcessStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled';
type DeliveryStatus = 'sent' | 'delivered' | 'received' | 'read';
type TranslationStatus = ProcessStatus | 'cached';
```

## Role Hierarchy
- Global: BIGBOSS (100) > ADMIN (80) > MODERATOR (60) > AUDIT (40) > ANALYST (30) > USER (10)
- Member: admin > moderator > member

## Validation (Zod)
```typescript
export const CommonSchemas = {
  mongoId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  conversationType: z.enum(['direct', 'group', 'public', 'global']),
  messageContent: z.string().min(1).max(10000),
  messageType: z.enum(['text', 'image', 'file', 'audio', 'video', 'location', 'system']),
};
```

## Type Safety Rules
- **No `any`** - Use `unknown` with validation
- **All properties `readonly`** where possible
- **Branded types** for sensitive IDs: `type ConversationId = string & { __brand: 'ConversationId' }`
- **JSDoc with `@see schema.prisma`** references
- **Single export location** - avoid duplicating types
- **No redundant boolean + timestamp pairs** - use nullable `DateTime?`: `null` = false, non-null = true with timestamp (e.g. `deletedAt` NOT `isDeleted` + `deletedAt`)

## Adding New Types
1. Create file in `types/new-type.ts`
2. Export from `types/index.ts`
3. Add JSDoc + `@see schema.prisma` reference
4. Use `readonly` properties
5. Run `npm run build` in shared/

## Adding Socket.IO Events
1. Add constant to `SERVER_EVENTS` or `CLIENT_EVENTS` in `types/socketio-events/event-names.ts`
   — sauf pour les domaines que le web lit dès sa première peinture (présence « regarde »,
   session, consentement d'enregistrement) : leur nom va dans `*-event-names.ts`, que les deux
   cartes répandent, pour que le socle n'importe pas la carte entière (#9966)
2. Define data interface (e.g., `ReactionUpdateEventData`) in `types/socketio-events/<domaine>.ts`
3. Add to `ServerToClientEvents` or `ClientToServerEvents` in `types/socketio-events/event-maps.ts`
   (le SEUL fichier qui cite tous les domaines — c'est l'assemblage, pas un domaine)
4. Use pattern: `entity:action-word`

**`SERVER_EVENTS` ou `CLIENT_EVENTS`, pas les deux** — sauf si les DEUX sens
existent réellement, c'est-à-dire s'il existe à la fois un émetteur client et un
`socket.on(...)` côté gateway pour l'accueillir. Déclarer un nom dans les deux
maps « au cas où » fabrique un contrat que rien n'honore : `user:status` y a
figuré des deux côtés alors que c'est un événement SERVEUR→client pur (la
présence est DÉRIVÉE par le backend depuis `isOnline` + `lastActiveAt`, cf.
`utils/user-presence.ts` — aucun client ne l'annonce), retiré au cycle 60. Une
déclaration parasite comme celle-là est aussi ce qui empêche d'écrire un garde
« tout `CLIENT_EVENTS` a un handler gateway » sans liste d'exemptions.

**Ce garde existe depuis le 2026-11-14 (#18499)** : `socket-event-handler-gate`
ferme le bout SERVEUR de la direction MONTANTE, que les cinq cliquets voisins
laissaient ouvert —
un nom de `CLIENT_EVENTS` sans `socket.on` est un canal que le contrat AFFIRME
et que **Socket.IO laisse tomber sans lever la moindre erreur**. Il est à deux
sens : une dette neuve rougit chez celui qui l'écrit, et un canal qui gagne son
écouteur doit SORTIR de l'inventaire. Il tient aussi `CALL_EVENTS`
(`types/video-call.ts`) dans la portée des gardes : c'est une SECONDE carte de
noms de fil, et c'est celle que la passerelle importe — un nom ajouté à l'une et
pas à l'autre échappait à tous les cliquets. Le scan « la passerelle épelle-t-elle
ce nom ? » est un site UNIQUE (`__tests__/ci/socket-payload-shape/gateway-event-names.ts`),
partagé avec `socket-event-emitter-gate`.

**Et le bout CLIENT de la même direction est fermé depuis le 2026-11-28 (#20791)** :
`socket-event-client-emitter-gate` demande « quel `CLIENT_EVENTS` n'est ÉMIS par
aucun client ? ». Une direction a deux bouts, comme la descendante — qui a les
siens depuis #18342 — et cette phrase-ci a dit « la direction MONTANTE est
fermée » pendant deux semaines alors qu'un seul des deux l'était.

Le prix n'est pas le même aux deux bouts, et c'est le point : sans ÉCOUTEUR, un
canal SE TAIT ; sans ÉMETTEUR, c'est l'inverse du silence — un `socket.on`
vivant, sa validation Zod, son seau de débit, ses gardes et ses témoins,
**maintenus pour un appelant qui n'existe pas**. Mesuré à l'ouverture : **dix
canaux servis sans appelant**, dont les transports SOCKET de l'édition, de la
suppression et des deux sens de la réaction d'un message (les clients passent par
REST), les deux canaux montants du Signal Protocol, et l'authentification
MANUELLE du socket. Aucun retrait n'est demandé — la rétrocompatibilité (#9223)
l'interdit sans mesure de parc ; l'inventaire demande que la liste soit connue.

**Deux pièges, tous deux payés en écrivant la garde :**

- **Le relevé partagé `eventsNamedByClients` était AVEUGLE aux noms sans
  deux-points** — fermé depuis le 2026-11-28 (#20808). Sa regex de littéral
  exigeait la forme `entity:action`, et **QUATRE** noms déclarés ne la suivent
  pas : `authenticate` et `heartbeat` côté `CLIENT_EVENTS`, `error` et
  `authenticated` côté `SERVER_EVENTS` (ce dernier par `session-event-names.ts`,
  une des cartes de domaine que `SERVER_EVENTS` répand). #20791 n'en nommait que
  TROIS, et c'est la leçon 261 appliquée à l'inventaire d'un angle mort : sa
  seconde affirmation — « ce sont LES noms » — n'avait pas été vérifiée.
  Au premier jet, la garde a inventorié `heartbeat` comme un canal sans
  émetteur : **il en a DEUX** (iOS `safeEmit("heartbeat", …)` à 30 s, Android
  `socket.emit(EVENT_HEARTBEAT, …)` avec son écoute de l'ack). Un inventaire
  porte une AFFIRMATION, et celle-là aurait été fausse pour la forme d'une regex.
- **Un nom sans deux-points se cite en POSITION, jamais par la présence du mot**
  (#20808). Le premier remède de #20791 balayait la SOUS-CHAÎNE (« ce nom
  apparaît-il entre guillemets sous une racine cliente ? ») : il troquait un faux
  NÉGATIF contre un faux POSITIF, et c'est le pire des deux dans un cliquet — vert
  pour la mauvaise raison. Les quatre noms sont des mots ORDINAIRES que le
  vocabulaire produit emploie déjà ailleurs : `glyph: 'heartbeat'` (icône d'admin
  web), `StickerAnimation.HEARTBEAT("heartbeat")` (autocollants Android),
  `tone: 'error'`, `response["error"]` (clé de dictionnaire iOS),
  `session.status === 'authenticated'`, une colonne SQLite `"authenticated"`.
  **Les deux émetteurs réels du battement pouvaient disparaître sans qu'aucune
  garde bronche.** Le relevé vit donc dans le helper PARTAGÉ — les TROIS gardes
  avaient le même angle mort — et ne crédite que deux formes mesurées : l'argument
  d'un verbe de socket (`safeEmit("heartbeat", …)`, le verbe étant l'identifiant
  entier ou son suffixe camelCase, jamais une sous-chaîne, sans quoi
  `section('monitoring', …)` compterait) et la valeur d'une constante de nom
  d'événement (`private const val EVENT_ERROR = "error"`).

  > **Le deux-points n'est pas une convention de forme : c'est ce qui rend un
  > littéral AUTO-IDENTIFIANT comme nom d'événement.**

  La fausse ABSENCE que l'angle mort produisait était déjà VIVANTE chez le
  voisin : `socket-event-platform-parity-gate` inventoriait `error` comme absent
  d'Android — « surfaces que le WEB SEUL porte aujourd'hui » — quand
  `SocketManager.kt:265` y branche `socket.on(EVENT_ERROR)`. Les deux chemins du
  relevé manquaient le même site pour deux raisons : la constante est LOCALE au
  fichier Kotlin, donc hors de la carte `SocketEventNames`, et sa valeur n'a pas
  de deux-points.
- **Et le doc-comment de la passerelle affirmait, lui, qu'« Android n'a jamais
  émis de heartbeat applicatif » et que le canal « ne subsiste que pour iOS ».**
  Les deux sont mesurés faux, et c'est en les confrontant au relevé qu'on l'a su.
  C'est la leçon du cycle 94 : *un commentaire qui ÉNONCE une contrainte est une
  affirmation, et se vérifie comme telle* — ici il décrivait le parc des clients,
  ce que rien ne tenait à jour.

**Et le septième cliquet garde ce que les six premiers ne peuvent pas voir**
(`socket-seq-lockstep-gate`, #18602, 2026-11-15). Les six répondent « ce NOM
existe-t-il de part et d'autre ? » ; le curseur `_seq` n'est pas un champ
déclaré par événement mais une propriété TRANSVERSE du transport, estampillée
par `emitWithSeq` et par rien d'autre — donc hors de portée des six par
construction.

La règle qu'il porte est écrite dans le doc-comment d'`emitWithSeq` : **le
`_seq` est per-user GLOBAL, pas per-event, donc un client qui n'observe qu'un
SOUS-ENSEMBLE des événements estampillés voit un trou à chaque événement non
observé.** Un curseur global observé partiellement est pire que pas de curseur :
il fabrique des trous là où rien n'a été perdu, et chaque faux trou coûte une
resynchronisation au client qui le croit. C'est aussi ce qui MOTIVE
`announceReadBulk` / `announceDeletedBulk`, qui émettent PLAIN délibérément.

Le cliquet dérive des sources les deux ensembles — ce que la passerelle
estampille, ce que chaque client observe — et rougit sur l'écart dans les deux
sens. **Ajouter un appelant à `emitWithSeq` le fait tomber en nommant les
plateformes à étendre dans le même train de release** : c'est là que l'état se
lit, et plus dans un commentaire. Quatre doc-comments du dépôt (dont celui du
contrat, `types/socketio-events/notification.ts`) affirmaient que le web
observait en nommant `notification-socketio.singleton.ts`, un fichier de
l'application web LEGACY sortie au #7668 — mesuré, `apps/web` n'observe aucun
curseur (#18601). Le quatrième racontait sa propre erreur ANTÉRIEURE sur
Android : **corriger une énumération ne lui donne aucun moyen de rester vraie**,
et le récit de sa faute passée la rend plus crédible, pas moins (leçon
`tasks/lessons/2026-11-15-une-enumeration-corrigee-reste-une-enumeration.md`).

Deux points de forme, parce qu'ils ont été payés en écrivant la garde :

- **Les deux côtés ne sont pas symétriques.** Côté passerelle, fail-CLOSED : un
  site `emitWithSeq(` dont l'événement n'est pas résoluble se nomme en rouge.
  Côté client, une occurrence non liée est ignorée sur une plateforme
  inventoriée (un client cite son tracker aussi pour le construire ou le
  remettre à zéro) et ROUGE sur une plateforme qui observe.
- **Une affirmation d'ABSENCE se mesure sur les OCCURRENCES, jamais sur le
  relevé enrichi.** L'inventaire « cette plateforme n'observe aucun curseur » a
  d'abord été mesuré sur le relevé LIÉ : ajouter un observateur au web laissait
  le témoin VERT, l'occurrence neuve n'étant rattachée à aucune route. Le second
  sens du cliquet ne pouvait pas tomber dans le sens qu'il nommait.

## Lois d'apparence — ce qu'un avatar porte, la bannière d'une entité (#22621, #22624)

Deux lois dimensionnent ce que les trois clients peignent autour d'une identité. **Aucun écran ne garde de cote à lui** : il lit la loi, ou sa garde rougit.

| loi | source | ce qu'elle rend |
|---|---|---|
| `resolveAvatarAdornments({ nominal, outerRadius?, here? })` | `utils/avatar-adornments.ts` (`AVATAR_ADORNMENT_LAW`) | liseré, point de présence, humeur, pastille de cercle, batterie et son niveau, téléphone injoignable, orbite « en écoute » — taille, seuil d'apparition et ancre, mesurés sur l'EMPREINTE de l'avatar, jamais sur le visage peint |
| `resolveEntityBanner({ surface, width, avatar? })` | `utils/entity-banner.ts` (`ENTITY_BANNER_LAW`) | la hauteur d'une bannière (largeur ÷ 3, bornée par `ribbon` / `strip` / `link` / `card` / `hero`) et la morsure de l'avatar qui la chevauche (moitié de son empreinte) |

- **Changer une taille = changer la loi, puis régénérer** : `bun run avatar-adornments:generate`, `bun run entity-banner:generate`. Les miroirs Swift (`packages/MeeshySDK/Sources/MeeshySDK/Appearance/`), Kotlin (`apps/android/core/model/…/{avatar,banner}/`) et les cas de référence (`design/appearance/*-fixtures.json`) portent « GÉNÉRÉ » en tête : **ils ne s'éditent jamais à la main**, et `__tests__/*-mirrors.test.ts` rougit sur tout écart avec le rendu (`…:check` fait de même hors vitest).
- **Un générateur ne peut pas oublier une constante** : `scripts/law-mirror-kit.ts` lit l'objet de la loi et refuse un gabarit qui cite une constante inconnue ou en omet une. Ajouter une constante à la loi sans l'employer dans les gabarits rougit à la génération.
- **Les trois clients rejouent le même fichier de cas** (vitest ici, Swift Testing dans `MeeshySDKTests/Appearance/`, JUnit dans `:core:model`). Un cas ajouté au générateur est rejoué partout sans rien écrire d'autre.
- **Une fixture qui change rejoue les miroirs natifs** : `__tests__/ci/appearance-fixtures-native-triggers.test.ts` lit le dossier `design/appearance/` et exige que `sdk-tests.yml` et `android.yml` se déclenchent sur chacune de ses fixtures (`push` et `pull_request`). Côté Swift, un test lit une fixture par le littéral `"packages/shared/…"` : c'est ce que reconnaît `sdk-tests-shared-inputs.test.ts`.
- **Un nouvel écran entre seul dans la garde** : sur chaque client, la garde de source dérive ses hôtes par ce qu'ils RENDENT (un badge sur un avatar, une bannière peinte), pas par une liste. Ce qui ressemble à une bannière sans en être une s'inscrit au registre d'exemptions avec sa raison, et une exemption périmée rougit.
- **Une nouvelle loi d'apparence suit le même moule** : objet de constantes + fonction pure + générateur sur le kit + deux rejeux natifs. Décision : `decisions/2026-12-07-une-loi-d-apparence-vit-dans-shared-et-ses-miroirs-natifs-sont-generes-22621.md` ; planche : `docs/product/avatar-ornements-tailles.md`.

## Build
```bash
npm run build   # TypeScript → dist/ (ESM + declarations + source maps)
```
- Entry: `@meeshy/shared` (main index)
- Subpath imports: `@meeshy/shared/types/*`, `@meeshy/shared/utils/*`, `@meeshy/shared/encryption/*`

## Language Support
- 60+ languages with metadata (name, flag, TTS/STT/voice cloning capabilities)
- Helper functions: `getLanguageInfo()`, `getLanguagesWithTTS()`, `getSupportedLanguageCodes()`
- Language mappings for NLLB: `'en' → 'eng_Latn'`, `'fr' → 'fra_Latn'`, etc.

## Architectural Decisions
Voir `decisions.md` dans ce rpertoire pour l'historique des choix architecturaux (TypeScript strict, branded types, type vs interface, Socket.IO events, GatewayMessage vs UIMessage, Zod, encryption DI, ESM, langues, rles, MongoDB/Prisma, API response) avec contexte, alternatives rejetes et consquences.

## Pilotage & maturité (règle transverse — détail dans le `CLAUDE.md` racine)
- **Le pilotage se fait EXCLUSIVEMENT sur GitHub** (projet « Meeshy — pilotage », milestones, issues) : toute tâche de ce répertoire est une issue au titre sémantique, passée `In Progress` au démarrage et fermée par le commit qui la livre (`Closes #n`). Pas de `todo.md`, pas de page « progress » ; les artifacts servent aux brouillons, au design et aux comptes rendus — jamais à l'état.
- **Chaque feature est portée à maturité sur les treize dimensions** (sécurité, performance, mémoire, fluidité, accessibilité, cohérence de positionnement, facilité d'usage, UX, compatibilité, utilité, maintenabilité, simplicité d'usage, complétude). Ici, les témoins qui comptent d'abord : UNE définition par type et par règle (maintenabilité — les résolveurs de Prisme sont des sites uniques), compatibilité ascendante des types lus par les trois clients, Zod à chaque frontière de confiance (sécurité), aucune jumelle divergente (cohérence).
- **La complexité se paie dans le code, jamais chez l'utilisateur.** Une lenteur, une saccade, une action sans feedback immédiat sont des bugs, pas de la dette : ils ont au moins la priorité de la feature qu'ils dégradent. Le commentaire de clôture d'une issue dit quelles dimensions sont mûres et ouvre une issue par dimension restante.

## Quality Gate
Codex will review your output once you are done. Self-evaluate and ensure consistent, coherent code before marking any task as complete.
