# Les SDK tiers de Meeshy : un contrat, deux langages (Swift et TypeScript) (design)

> Demande porteur du 2026-11-28 : « définir une SDK Swift et une autre TypeScript pour
> Meeshy afin de l'utiliser par des applications tierces, notamment un projet interne
> qui va utiliser Meeshy comme base d'outils SAV des organisations de sa marketplace »,
> puis « il faut s'assurer que la SDK soit bien définie ».
> Statut : **BROUILLON à valider par le porteur**. Rien n'est construit.
> Ce document DÉFINIT les SDK. Il complète
> `2026-11-14-identite-client-et-plateforme-b2b-design.md` (le socle serveur, noté
> « design B2B » ci-dessous) et le corrige sur deux points : le SDK Swift entre en v1
> (son § 6 l'excluait), et le passage de main robot → humain reçoit un état explicite
> (son § 3.3 ne le posait pas).

## 0. Ce que « bien défini » veut dire ici

Un SDK est défini quand six choses sont écrites et vérifiables par une machine :

1. **son périmètre** : ce qu'il fait, ce qu'il ne fait pas (§ 2) ;
2. **son modèle d'authentification** : qui tient quel secret (§ 3) ;
3. **sa surface publique** : chaque ressource, chaque méthode, chaque événement, avec
   la portée exigée, identique dans les deux langages (§ 4, § 5) ;
4. **ses garanties** : idempotence, ordre, reconnexion, erreurs, compatibilité (§ 7) ;
5. **sa preuve** : un contrat unique et des vecteurs de conformité que les deux SDK
   rejouent (§ 8) ;
6. **ce qu'il exige du serveur**, lot par lot (§ 9).

## 1. État mesuré le 2026-11-28 (sur `dev`, `829707d0`)

| Élément | Mesure | Conséquence |
|---|---|---|
| `packages/MeeshySDK` | 213 `static let shared`, 34 fichiers citant `meeshy.me` ou l'App Group, dépendances GRDB, WebRTC, Lottie, libsignal | inutilisable par un tiers ; on ne le publie pas, on écrit un paquet neuf et léger |
| `MeeshySDK.initialize(apiURL:bundleId:)` | configure un singleton global `MeeshyConfig.shared` | deux clients dans un même processus sont impossibles |
| `packages/shared` | `private`, `UNLICENSED`, types et catalogue de chemins, aucun client HTTP | la matière première du SDK TypeScript, pas un SDK |
| Catalogue d'endpoints | `packages/shared/api/endpoints.ts`, généré depuis `route-manifest.json`, avec générateurs Swift et Kotlin | les deux SDK dérivent leurs chemins de la même source |
| OpenAPI | générée et servie sur `/docs` | base du portail de documentation |
| Authentification d'un tiers | aucune : ni application, ni portée, ni échange de jeton | les SDK dépendent des lots 1 et 4 du design B2B |
| Robot nommé, organisation, guichet | `UserRole.AGENT`, `Participant.type: 'bot'`, `agentType: 'support'` déclarés, jamais branchés | dépendent des lots 3, 6, 8 |

## 2. Périmètre

### 2.1 Ce que les SDK v1 font

La messagerie d'une organisation, de bout en bout, sans interface imposée :

- conversations d'organisation : lister, lire, créer, clore ;
- messages : lire (paginé), envoyer, modifier, supprimer, marquer lu ;
- pièces jointes : téléverser, lire ;
- participants : lister, ajouter, retirer ;
- temps réel : nouveaux messages, modifications, frappe, lecture, participants ;
- **traduction (le Prisme)** : chaque message est servi dans la langue du lecteur,
  avec l'original accessible ;
- **prise en charge** : robot, demande d'humain, prise, restitution, clôture (§ 6) ;
- côté serveur de la plateforme : organisations enfants, identités gérées, jetons,
  robots, guichets, webhooks.

### 2.2 Ce que les SDK v1 ne font pas

- **Pas d'interface.** Aucun composant visuel. Un kit de vues est un lot ultérieur,
  décidé sur demande du pilote.
- **Pas de chiffrement de bout en bout.** Une conversation de guichet est en mode
  serveur (le robot et la traduction serveur exigent le clair). Aucun libsignal dans
  les SDK, donc aucune contrainte AGPL (#11548).
- **Pas d'appels audio/vidéo**, pas de stories, de posts, de fil, de jeu, de packs,
  de présence sociale, de contacts. Le SDK n'expose rien du graphe social.
- **Pas de persistance imposée.** Le SDK ne pose ni base locale ni App Group. Il
  offre une interface de cache optionnelle que l'application branche si elle veut.
- **Pas de Kotlin en v1.** Même contrat, lot ultérieur.

## 3. Modèle d'authentification : qui tient quel secret

Deux mondes, deux points d'entrée, et une règle : **un secret d'application ne vit
jamais dans une application distribuée**.

```
serveur de la plateforme                         application du tiers (web, iOS)
  MeeshyPlatform(clientId, clientSecret)           MeeshyClient(tokenProvider)
        │ client credentials                              │ jeton d'identité gérée
        │ provisionne, échange un jeton ───jeton───▶      │ (court, à portée)
        ▼                                                 ▼
                      passerelle Meeshy (REST + Socket.IO)
```

| Point d'entrée | Où il tourne | Secret | Langage |
|---|---|---|---|
| `MeeshyPlatform` | serveur de la plateforme | `clientSecret` de l'Application | **TypeScript seul** |
| `MeeshyClient` | navigateur, application iOS, React Native | jeton court d'une identité gérée, obtenu par `tokenProvider` | TypeScript et Swift |

- `tokenProvider` est une fonction fournie par l'application : elle appelle SON
  serveur, qui appelle `MeeshyPlatform.identities.createToken(externalId)`. Le SDK
  l'invoque à la connexion, avant expiration, et sur `401` ou `auth:token-expired`.
  Un seul rafraîchissement à la fois, les requêtes en attente rejouées une fois.
- Le SDK Swift n'a **pas** de `MeeshyPlatform` : une application iOS ne porte jamais
  de secret d'application. C'est un refus de conception, pas un oubli.
- Chaque requête porte `X-Meeshy-SDK: <langage>/<version>` pour la mesure d'usage et
  la politique de version minimale.

## 4. Surface publique côté application : `MeeshyClient`

Même noms, mêmes paramètres, mêmes erreurs dans les deux langages. La colonne
« portée » est celle que le jeton doit porter (design B2B § 4.2).

### 4.1 Construction

```ts
// TypeScript
const meeshy = new MeeshyClient({
  tokenProvider: async () => (await fetch('/api/meeshy-token')).text(),
  preferredLanguages: ['fr', 'en'],          // facultatif : sinon ceux de l'identité
  baseUrl: 'https://gate.meeshy.me',         // facultatif
  cache: undefined,                          // facultatif : MeeshyCache
})
```

```swift
// Swift
let meeshy = MeeshyClient(
    configuration: .init(preferredLanguages: ["fr", "en"]),
    tokenProvider: { try await myBackend.meeshyToken() }
)
```

Une instance par identité. Aucun état global : deux instances coexistent.

### 4.2 Ressources et méthodes

| Ressource | Méthode | Effet | Portée |
|---|---|---|---|
| `me` | `get()` | l'identité courante, ses langues, son organisation | `profile:read` |
| `me` | `update({ displayName, avatar, languages })` | met à jour l'identité | `profile:write` |
| `conversations` | `list({ cursor, limit, status })` | conversations de l'identité, paginées | `conversations:read` |
| `conversations` | `get(id)` | une conversation et sa prise en charge | `conversations:read` |
| `conversations` | `create({ deskId?, participants?, subject?, metadata? })` | ouvre une conversation d'organisation | `conversations:write` |
| `conversations` | `close(id)` | clôt (§ 6) | `conversations:write` |
| `messages` | `list(conversationId, { before, limit })` | historique paginé, résolu par le Prisme | `conversations:read` |
| `messages` | `send(conversationId, { text, attachments?, replyTo?, clientMessageId? })` | envoie ; rend le message optimiste puis confirmé | `messages:send` |
| `messages` | `edit(id, { text })` / `delete(id)` | modifie, supprime | `messages:send` |
| `messages` | `markRead(conversationId, upTo)` | accusé de lecture | `conversations:read` |
| `attachments` | `upload(file, { onProgress })` | téléverse, rend une référence à joindre | `messages:send` |
| `participants` | `list(conversationId)` | participants, avec `kind: 'user' \| 'guest' \| 'bot'` | `conversations:read` |
| `participants` | `add(conversationId, ref)` / `remove(conversationId, ref)` | fait entrer, retire | `participants:write` |
| `typing` | `start(conversationId)` / `stop(conversationId)` | signal de frappe | `messages:send` |
| `handoff` | `requestHuman(conversationId, { reason? })` | le client demande un humain (§ 6) | `messages:send` |
| `handoff` | `take(conversationId)` / `release(conversationId)` / `transfer(conversationId, to)` | réservé aux agents de l'organisation (§ 6) | `handoff:write` |

### 4.3 Le message servi : le Prisme dans le type

Le SDK ne laisse pas l'application réécrire la résolution de langue. Chaque message
porte ce qu'il faut afficher et ce qui a été écrit :

```ts
type Message = {
  id: string
  conversationId: string
  sender: { participantId: string; kind: 'user' | 'guest' | 'bot'; displayName: string }
  source: 'user' | 'agent' | 'app' | 'system'   // 'agent' : réponse d'un modèle
  displayed: { text: string; language: string; isTranslated: boolean }
  original: { text: string; language: string }
  attachments: Attachment[]
  createdAt: string
  editedAt: string | null
  status: 'sending' | 'sent' | 'failed'         // local, pour l'optimiste
  clientMessageId: string
}
```

- `displayed` est résolu par la descente du Prisme sur `preferredLanguages`
  (`resolvePrismTranslation`, `packages/shared/utils/conversation-helpers.ts`), et
  par son miroir Swift. Aucune traduction ne correspond ⇒ `displayed` vaut
  `original` et `isTranslated` est faux.
- `sender.kind === 'bot'` et `source` permettent à l'application d'étiqueter le
  robot. Le SDK ne masque jamais qu'un message vient d'un robot.
- `messages.translations(id)` rend toutes les traductions disponibles, pour un geste
  « voir l'original » ou « autre langue ».

### 4.4 Temps réel

Une seule connexion Socket.IO par instance, ouverte par `meeshy.connect()`, fermée
par `meeshy.disconnect()`.

```ts
const off = meeshy.on('message:new', (m) => { /* Message */ })
meeshy.conversation(id).on('typing:start', ({ participantId }) => {})
```

```swift
for await event in meeshy.events(in: conversationId) {
    switch event { case .messageNew(let m): ...; case .handoffChanged(let h): ... }
}
```

| Événement SDK | Charge | Origine serveur |
|---|---|---|
| `message:new`, `message:edited`, `message:deleted` | `Message` | `message:new`, `message:edited`, `message:deleted` (existants) |
| `message:translated` | `Message` avec `displayed` recalculé | `message:translation` (existant) : traduction arrivée après le message |
| `typing:start`, `typing:stop` | `{ conversationId, participantId }` | `typing:start`, `typing:stop` (existants) |
| `conversation:read` | `{ conversationId, participantId, upTo }` | `read-status:updated` (existant) |
| `participant:joined`, `participant:left` | `Participant` | `conversation:participant-joined`, `conversation:participant-left` (existants) |
| `conversation:handoff-changed` | `Handoff` (§ 6) | **nouveau**, lot 8 |
| `connection:state` | `'connecting' \| 'connected' \| 'reconnecting' \| 'offline'` | local au SDK |

Les noms suivent la convention du dépôt (`entité:action-avec-tirets`). Le SDK
n'expose que cette liste : un événement serveur absent du tableau n'atteint pas
l'application.

## 5. Surface publique côté serveur : `MeeshyPlatform` (TypeScript)

| Ressource | Méthode | Effet | Portée |
|---|---|---|---|
| `organizations` | `create({ externalId, name })` / `get` / `list` / `delete` | organisations enfants de la marketplace (une par vendeur) | `organizations:write` |
| `members` | `add(orgId, { userId \| externalId, role })` / `remove` / `list` | membres et rôles (`owner`, `admin`, `agent`, `viewer`) | `organizations:write` |
| `identities` | `upsert(orgId, { externalId, kind, displayName, languages })` | provisionne un client ou un agent | `identities:write` |
| `identities` | `createToken(orgId, externalId, { scopes?, ttl? })` | échange de jeton pour `MeeshyClient` | `identities:write` |
| `identities` | `delete(orgId, externalId)` / `export(orgId, externalId)` | effacement et export (RGPD) | `identities:write` |
| `desks` | `create(orgId, { name, languages, botId?, assignment })` / `update` / `list` | guichets | `desks:write` |
| `bots` | `create(orgId, { name, avatar, mode: 'meeshy-agent' \| 'webhook', instructions? })` | robot nommé | `bots:write` |
| `bots` | `createToken(botId)` | jeton pour qu'un automate du tiers écrive en tant que robot | `bots:write` |
| `conversations` | `create`, `get`, `list(orgId, { deskId?, handling? })`, `close` | vue de l'organisation | `conversations:read/write` |
| `messages` | `send(conversationId, { as: botId, text })` | le robot du tiers répond | `messages:send` |
| `webhooks` | `create({ url, events })` / `list` / `delete` | abonnements | `webhooks:manage` |
| `webhooks` | `verify(rawBody, headers, secret)` | vérifie la signature HMAC et l'horodatage ; fonction pure, sans réseau | aucune |

Le catalogue des événements de webhook est celui du § 4.4, plus
`identity:claimed` (un invité rattache un compte) et `conversation:created`.

## 6. La prise en charge : robot, humain, et le passage de main

C'est la demande centrale du pilote, et elle doit être un **état servi**, pas une
convention entre applications.

### 6.1 L'état

```ts
type Handoff = {
  handling: 'bot' | 'waiting-human' | 'human' | 'closed'
  assignee: { participantId: string; displayName: string } | null   // l'agent humain
  requestedAt: string | null      // quand un humain a été demandé
  requestedBy: 'customer' | 'bot' | 'rule' | 'agent' | null
  reason: string | null
  since: string                   // début de l'état courant
}
```

### 6.2 Les transitions

```
            requestHuman (client, robot, règle du guichet)
   bot ───────────────────────────────────────────────▶ waiting-human
    ▲                                                        │ take (agent)
    │ release (agent)                                        ▼
    └────────────────────────────────────────────────────  human ──transfer──▶ human (autre agent)
   tout état ──close──▶ closed ──nouveau message du client──▶ bot (ou waiting-human sans robot)
```

| Transition | Qui | Effet |
|---|---|---|
| `requestHuman` | le client, le robot (il ne sait pas répondre), une règle du guichet (mot-clé, délai, langue) | `waiting-human` ; les agents du guichet sont notifiés |
| `take` | un agent de l'organisation, membre ou non de la conversation | `human` ; l'agent entre comme participant ; `assignee` posé |
| `transfer` | l'agent assigné ou un `admin` | `assignee` change ; l'ancien agent peut rester ou sortir |
| `release` | l'agent assigné | retour à `bot` |
| `close` | l'agent, le client, la plateforme | `closed` |

### 6.3 Les règles, tenues par le SERVEUR

- **En `human`, le robot se tait.** La passerelle refuse (`409 HANDOFF_HUMAN_ACTIVE`)
  tout message `source: 'agent'` ou `'app'` d'un robot dans une conversation en
  `human`. La règle est côté serveur et fail-closed : un SDK ou un automate fautif ne
  peut pas faire parler le robot par-dessus un humain.
- **En `waiting-human`, le robot peut patienter** (« un conseiller arrive ») mais ne
  traite plus la demande : comportement du mode `meeshy-agent`, laissé au tiers en
  mode `webhook`.
- **Un `take` concurrent a un seul gagnant** : le second reçoit
  `409 HANDOFF_ALREADY_TAKEN` avec l'`assignee` élu.
- **Le robot ne parle jamais au nom d'un humain** (design B2B § 3.3, #9925) : dans une
  conversation d'organisation, l'emprunt d'identité de `services/agent` est éteint.
- Chaque transition est un message système dans le fil (visible des deux côtés,
  traduit par le Prisme) et un événement `conversation:handoff-changed`.
- Un ancien client Meeshy qui ne connaît pas `handoff` voit un groupe ordinaire et
  des messages système : rien ne casse (rétrocompatibilité, #9223).

## 7. Garanties

| Sujet | Garantie |
|---|---|
| Idempotence d'envoi | `clientMessageId` généré par le SDK ; un renvoi après coupure ne crée pas de doublon ; sur `409 CLIENT_MESSAGE_ID_TAKEN` le SDK rend le message existant (#19993) |
| Optimiste | `send` rend aussitôt un message `sending`, puis `sent` ou `failed` avec la même identité |
| Ordre | les messages d'une conversation sont rendus par `createdAt` serveur, jamais par l'horloge locale |
| Reconnexion | recul exponentiel borné ; à la reconnexion le SDK rattrape l'écart par REST depuis le dernier message reçu, puis émet les manquants : aucun message perdu entre deux connexions |
| Hors ligne | les envois sont mis en file (FIFO) et vidés à la reconnexion ; la file est en mémoire, ou dans `MeeshyCache` si l'application en branche un |
| Erreurs | un seul type, `MeeshyError { code, status, message, retryAfter? }`, dérivé du format plat `{ success, error, code }` ; les codes sont une énumération publiée |
| Quotas | sur `429`, le SDK respecte `Retry-After` et ne rejoue qu'une fois |
| Version | semver ; une méthode publique ne disparaît qu'après une version majeure et une période de dépréciation ; l'API reste `/api/v1` et rétrocompatible |
| Confidentialité | le SDK ne journalise ni jeton ni contenu ; aucune télémétrie hors `X-Meeshy-SDK` |

## 8. Un contrat, deux langages : comment on empêche la divergence

Le dépôt a déjà payé le prix de miroirs qui divergent (Prisme, présence). Les SDK
naissent donc avec une source unique et une preuve mécanique.

1. **Le contrat** : `packages/shared/sdk/contract.ts` déclare chaque ressource,
   méthode, paramètre, portée, événement et code d'erreur des § 4 à 7. Les chemins
   viennent du catalogue d'endpoints existant.
2. **La génération** : les couches de transport (chemins, types de charge, codes
   d'erreur, noms d'événements) sont générées pour TypeScript et Swift, comme le
   sont déjà les endpoints. Seule la couche d'ergonomie est écrite à la main.
3. **Les vecteurs de conformité** : `packages/shared/sdk/vectors/*.json` décrit des
   scénarios (charge serveur reçue ⇒ objet public attendu ; suite de transitions de
   prise en charge ⇒ états attendus ; descente du Prisme sur un rang autre que le
   premier ⇒ `displayed` attendu). Les deux SDK les rejouent dans leur suite de
   tests. Un vecteur ajouté rougit les deux tant qu'ils ne le passent pas.
4. **Le cliquet de surface** : la surface publique de chaque SDK est figée dans un
   fichier (rapport API pour TypeScript, `diagnose-api-breaking-changes` pour Swift).
   Un changement de surface non déclaré fait échouer la CI.
5. **Un exemple exécuté** : une application d'exemple par langage (un fil de SAV
   minimal avec passage de main) compilée en CI contre le staging.

## 9. Les paquets, et ce qu'ils exigent du serveur

| Paquet | Emplacement | Cibles | Dépendances |
|---|---|---|---|
| `@meeshy/client` (npm) | `packages/client` | Node 20+, navigateurs, React Native ; ESM et CJS ; exports `MeeshyClient` et `MeeshyPlatform` (ce dernier sous `@meeshy/client/platform`, pour qu'il n'entre jamais dans un bundle navigateur) | `socket.io-client` seul |
| `MeeshyClient` (SwiftPM) | `packages/MeeshyClientSwift`, paquet SÉPARÉ de `MeeshySDK` | iOS 16+, macOS 13+, Swift 6 | `socket.io-client-swift` seul |

Le paquet Swift est séparé parce que SwiftPM résout toutes les dépendances d'un
paquet : le loger dans `MeeshySDK` imposerait WebRTC, GRDB, Lottie et libsignal à
chaque tiers. L'application iOS de Meeshy garde `MeeshySDK` ; la convergence des deux
est une dette nommée, pas un préalable.

| Capacité du SDK | Lot serveur requis (design B2B § 7) |
|---|---|
| `MeeshyPlatform` s'authentifie, portées | 1 (Application et jetons à portée) |
| `organizations`, `members` | 3 (Organisation et membres) |
| `identities`, `tokenProvider` | 4 (Identités gérées et échange de jeton) |
| `bots`, étiquette du robot | 6 (Robot nommé) |
| `webhooks` | 7 (Webhooks sortants) |
| `desks`, `handoff` | 8 (Guichet et intervention), **étendu par le § 6 de ce document** |

Ordre de construction proposé : contrat et vecteurs d'abord (aucune dépendance
serveur, c'est ce qui rend le SDK « défini »), puis le serveur lots 1, 3, 4, puis
`@meeshy/client` côté application sur les routes existantes, puis 6 et 8 avec la
prise en charge, puis le SDK Swift sur le même contrat, puis 7.

## 10. Lots des SDK (chaque lot = une issue)

| # | Lot | Résultat attendu | Dépend de |
|---|---|---|---|
| S1 | Contrat et vecteurs | Le contrat des SDK est écrit dans `packages/shared/sdk`, avec ses vecteurs de conformité | ce document validé |
| S2 | `@meeshy/client`, côté application | Une page web d'exemple lit et écrit dans une conversation avec un jeton d'identité gérée, en temps réel, traduite | S1, lots 1 et 4 |
| S3 | `@meeshy/client/platform` | Le serveur d'une plateforme crée un vendeur, un client, un robot, et obtient un jeton | S1, lots 1, 3, 4, 6 |
| S4 | Prise en charge | Le robot répond, le client demande un humain, un agent prend, le robot se tait, l'agent rend la main | S2, lots 6 et 8 |
| S5 | `MeeshyClient` Swift | Une application iOS d'exemple fait S2 et S4 sur le même contrat et passe les mêmes vecteurs | S1, S2 |
| S6 | Portail et publication | Les deux SDK sont publiés, documentés, avec guide de démarrage et exemples | S2 à S5, décision de licence |

## 11. Décisions à trancher par le porteur

En plus des dix de #18337 :

1. **Licence des SDK.** Recommandation : MIT, comme le dépôt, possible parce que les
   SDK n'embarquent pas libsignal. Tranche la décision 7 de #18337 pour les SDK.
2. **Le SDK Swift entre-t-il en v1 ?** Ce document dit oui (demande du 2026-11-28),
   en paquet séparé. Le design B2B disait non.
3. **Qui peut demander un humain ?** Recommandation : le client toujours, le robot
   quand il ne sait pas, une règle de guichet en option. Refuser au client ce droit
   est un choix produit à dire.
4. **Un kit de vues en plus du SDK sans interface ?** Recommandation : non en v1 ; le
   pilote dessine ses vues. À rouvrir s'il le demande.
5. **Le pilote interne : web, iOS, ou les deux d'abord ?** Fixe l'ordre de S2 et S5.

## 12. Sources

- `docs/superpowers/specs/2026-11-14-identite-client-et-plateforme-b2b-design.md`, #18337
- `packages/shared/api/endpoints.ts`, `packages/shared/api/build-swift-endpoints.ts`
- `packages/shared/types/socketio-events.ts`
- `packages/shared/utils/conversation-helpers.ts` (`resolvePrismTranslation`)
- `packages/MeeshySDK/Package.swift`, `Sources/MeeshySDK/Configuration/MeeshyConfig.swift`
- `packages/shared/prisma/schema.prisma` (`Participant`, `UserRole.AGENT`, `Message.messageSource`, `AgentConfig`)
- #12940, #9925, #14742, #19993, #11548, #9223
