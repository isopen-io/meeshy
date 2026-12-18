# Outillage de staging E2EE — rotation de la clé d'un contact (#18982, #24342)

`e2ee-rotate-contact-identity.mjs` **joue un serveur compromis** sur un
environnement de **STAGING** pour provoquer, sur un appareil réel, ce qu'aucun
chemin honnête ne produit :

- **#18982** — republier une **identité fraîche sous un numéro d'appareil déjà
  connu** du compte A, puis déposer à B un `PreKeySignalMessage` chiffré sous
  cette identité. Le téléphone de B remplace la clé qu'il connaissait pour A et
  affiche **« La clé de sécurité de A a changé »**.
- **#24342** (`--nouvel-appareil`) — ajouter un appareil sous un **numéro jamais
  vu** et écrire depuis lui. Sert à constater qu'aujourd'hui **rien ne signale**
  un nouvel appareil d'un contact dans le fil.

## Pourquoi un outil, et pas l'API publique

L'API publique **ne permet pas** de republier une identité fraîche sous un
numéro d'appareil existant — c'est voulu, fail-closed :

- `POST /e2ee/devices` exige la preuve de possession de la clé privée
  (`assertBinding`), mais `placeDevice`/`claimSlot` ne **remplacent jamais** une
  place active : une identité nouvelle prend la plus petite place **libre**,
  donc un **nouveau** numéro d'appareil (`freeSlot`, `E2EEDirectory.ts`).
- Le relais d'enveloppes (`E2EEEnvelopeRelay.admit`) impose **Sesame** :
  l'ensemble adressé doit correspondre **exactement** à l'annuaire. Une identité
  imposteur n'y est pas ⇒ `409 E2EE_DEVICES_MISMATCH`.

L'outil écrit donc **directement dans MongoDB de staging**, comme le ferait un
serveur compromis — **sans ajouter aucune route ni porte à la passerelle**.
Collections touchées : `E2EEDevice` (identité republiée ou appareil neuf),
`E2EEOneTimePreKey` (réservation atomique d'une pré-clé de B, comme le bundle),
`Message` (une ligne, contenu `[Encrypted]`), `MessageEnvelope` (l'enveloppe
opaque adressée à l'appareil de B).

## Prérequis

- Node 22, dépendances installées (`bun install` à la racine) : l'outil résout
  `@signalapp/libsignal-client` dans `packages/shared/node_modules` /
  `services/gateway/node_modules`, et le driver `mongodb` à la racine.
- La **chaîne de connexion MongoDB de staging dans l'environnement** :
  `MEESHY_STAGING_MONGODB_URI` (sinon `DATABASE_URL`, sinon `MONGODB_URI`).
  **Jamais en argument, jamais dans le dépôt.** `MEESHY_DB` force le nom de base
  si l'URI ne le porte pas.
- Deux comptes de test déjà appariés et chiffrés de bout en bout — A (celui dont
  la clé va « changer », ex. `e2ee_un`) et B (le téléphone sous recette). B doit
  avoir **déjà** une session E2EE avec A (ils se sont écrit une fois).

## Garde fail-closed

Rien ne tourne sans `--je-suis-sur-staging`, et `--hote` doit être
`staging.meeshy.me`, `localhost` ou `127.0.0.1`. Tout ce qui ressemble à la
production (`gate.meeshy.me`, `meeshy.me`) est refusé — y compris si c'est la
chaîne MongoDB, et pas seulement `--hote`.

## Commandes

À blanc (n'écrit rien, dit ce qu'il ferait) :

```bash
MEESHY_STAGING_MONGODB_URI='mongodb://…/meeshy_staging' \
node scripts/staging/e2ee-rotate-contact-identity.mjs \
  --je-suis-sur-staging --hote staging.meeshy.me --a-blanc \
  --compte-a <ObjectId A> --compte-b <ObjectId B>
```

Provoquer la bannière #18982 (rotation sous l'appareil existant de A) :

```bash
MEESHY_STAGING_MONGODB_URI='mongodb://…/meeshy_staging' \
node scripts/staging/e2ee-rotate-contact-identity.mjs \
  --je-suis-sur-staging --hote staging.meeshy.me \
  --compte-a <ObjectId A> --compte-b <ObjectId B> \
  --conversation <ObjectId conv> \
  --journal /tmp/e2ee-staging-restore.json
```

Recette #24342 (appareil neuf, non signalé) : ajouter `--nouvel-appareil`.
Options utiles : `--appareil-de-a N` (viser un numéro précis de A),
`--appareil-de-b M`, `--texte "…"`, `--sans-message` (enveloppe sans ligne
`Message`). Sans `--conversation`, l'outil cherche la conversation que A et B
partagent (refuse s'il y en a zéro ou plusieurs).

## Ce que l'on doit voir sur le téléphone de B

- **#18982** : à la réception (socket) ou au prochain rattrapage, le fil de la
  conversation avec A affiche **« La clé de sécurité de A a changé »**
  (`PeerSecurityKeyAlerts`, gravé par `MeeshySignalProtocolStore.saveIdentity`
  quand la clé passe à `REPLACED_EXISTING`).
- **#24342** : **aucune** bannière — c'est le constat. Un appareil neuf de A
  n'est, aujourd'hui, signalé nulle part dans le fil.

## Remettre le compte en état

La rotation #18982 **casse le déchiffrement de l'appareil réel de A sous ce
numéro** : la session E2EE de B pointe désormais l'imposteur, et l'annuaire
publie la clé de l'imposteur pour A.N. Pour réparer :

- **Le plus simple** : si `--journal <fichier>` a été passé, l'outil y a écrit
  la ligne `E2EEDevice` d'origine. La restaurer :

  ```bash
  MEESHY_STAGING_MONGODB_URI='mongodb://…/meeshy_staging' \
  node scripts/staging/e2ee-rotate-contact-identity.mjs \
    --je-suis-sur-staging --hote staging.meeshy.me \
    --restaurer --journal /tmp/e2ee-staging-restore.json
  ```

  Puis, sur l'appareil réel de A, **réenrôler** (rouvrir l'app relance
  l'enrôlement) et, sur B, repartir d'un message neuf de A : la nouvelle session
  PQXDH repart proprement. La restauration ne défait pas la session de B ; elle
  rend seulement l'annuaire cohérent.

- **Sinon** : sur l'appareil réel de A, **réinstaller / réenrôler** l'appareil
  (il reprend sa place avec son identité réelle, `E2EEDirectory` #12593), et sur
  B, attendre le prochain `PreKeySignalMessage` réel de A — qui déclenchera, lui
  aussi, une bannière de changement de clé (la session guérit en repassant par
  la vraie identité). L'enveloppe et le message injectés se purgent d'eux-mêmes
  (accusé de réception, ou balayage 30 jours).

## Tests

`__tests__/e2ee-rotate-contact-identity.test.mjs`, lancé en CI par le job
**`quality`** de `.github/workflows/ci.yml` (étape « E2EE staging tool guard
(#18982) », `node --test`) : garde d'hôte fail-closed, analyse des arguments,
ancrage de l'encodeur sur le vecteur partagé `E2EEContent v1`, et un **témoin
bout en bout local, sans réseau** — un store libsignal « B » qui connaît A.N
sous une clé reçoit le `PreKeySignalMessage` produit par l'outil sous une
identité fraîche et rend **`IdentityChange.ReplacedExisting`**.

```bash
node --test scripts/staging/__tests__/e2ee-rotate-contact-identity.test.mjs
```
