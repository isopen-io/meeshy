# `e2ee-signal/` — le signal chiffré d'une conversation e2ee (#13142, #18940)

`signal.vectors.json` fixe, à l'octet près, le JSON qu'un appareil chiffre pour un SIGNAL (réaction, frappe, accusé,
progression de lecture, modification, suppression pour tous, vue unique ouverte, épinglage) : version sous la clé `s`
(jamais `v`, pour qu'un client antérieur ne le lise pas comme un message), conversation REQUISE, auteur obligatoire pour
être admis, une action inconnue reconnue et jamais appliquée.

Même forme, mêmes verdicts et même rejeu que le contenu d'un message : voir `../e2ee-content/README.md`.
Source TS : `packages/shared/types/e2ee-content.ts` ; référence Swift : `packages/MeeshySDK/Sources/MeeshyE2EE/E2EESignal.swift`.

## La position en direct (`live-location.vectors.json`, #24660)

Trois actions, `live-location-point`, `live-location-stop` et `live-location-key`, dans un fichier À PART : `signal.vectors.json` reste
identique à l'octet, parce que chaque client réencode ses cas et qu'aucun ne lit encore ces genres. Elles restent HORS de
l'union des signaux connus : un lecteur qui ne les connaît pas les rend `unknown-kind`, les règle sans les afficher, et
leur en-tête ne garde aucune coordonnée (`cases[].legacy`).

Un point se décrit lui-même (`shareId`, `startedAt`, `expiresAt`, `seq`) : un appareil ajouté en cours de partage
l'affiche sans la carte. Bornes, toutes INCLUSES et fixées par des cas admis : latitude [-90, 90], longitude [-180, 180],
fenêtre (0, 480 min], cap [0, 360), `sentAt` dans la fenêtre à une minute près (`clockToleranceMs`), `shareId` en
base64url canonique de seize octets. `readings[]` : un point hors de ces bornes est refusé ENTIER (`invalid-fields`) ;
l'état du téléphone (`device`), lui, se lit champ par champ comme en clair (#23812) — une batterie hors palier ou un
réseau d'une version ultérieure tombe SEUL, la position reste ; une clé à `null` se lit absente, une clé étrangère n'est
pas recopiée, un point mal placé est jugé par l'ouverture ordinaire. L'encodeur refuse tout champ hors contrat.

### La clé d'une époque (`live-location-key`, lot 3a)

Les points sont scellés par les Sender Keys de libsignal, une distribution par ÉPOQUE. Le
`SenderKeyDistributionMessage` de chaque époque part par la session par paire, rangé, dans ce troisième signal, lui
aussi HORS de l'union : un lecteur antérieur le règle en genre inconnu, et son en-tête ne garde ni `distribution`, ni
`distributionId`, ni `epoch`. Champs, tous requis : `shareId`, `distributionId` (UUID v4 minuscule, motif
`distributionIdPattern`, à confronter à `distributionId()` de la distribution désérialisée), `epoch` (`UInt32`,
`epochMax`), `distribution` (base64 standard CANONIQUE, `distributionBytes` octets décodés, octet de tête
`distributionVersionByte`), `startedAt`, `expiresAt` (mêmes bornes et même lien avec `sentAt` que le point). Le cas
`key` porte une distribution RÉELLE de la libsignal 0.106.2 (96 octets), dont la clé de chaîne ne sert qu'à ce vecteur.

**Tout s'indexe par l'AUTEUR.** libsignal ne lie pas un `distributionId` à son créateur : n'importe quel membre peut
forger une distribution sous celui d'un autre. Le lien d'une clé s'indexe donc par `(conversationId, authorUserId,
authorDeviceId, distributionId)`, l'auteur étant celui de l'enveloppe par paire ; le registre des partages, l'arrêt et
les points s'indexent par `(auteur, shareId)` — tous les membres connaissent le `shareId` d'un autre par sa carte.
Indexer par `distributionId` ou par `shareId` seul laisserait un membre écraser ou usurper le partage d'un autre.

**Chaque genre a son canal** (`pairwiseReadings`) : l'arrêt et la clé voyagent par paire, un point par paire est
refusé (`wrong-channel`) ; le canal des points refuse tout genre autre que le point (`not-a-point`).

Ce que la passerelle voit d'une clé : une enveloppe rangée au palier 1024 (une clé fait ~460 octets canoniques), sans
réveil — donc l'instant de chaque rotation. Le trafic du relais révèle déjà le partage ; ce n'est pas un secret de plus.

### Le clair d'un point au palier (`pointPadding`, lot 3a)

Avant `groupEncrypt`, le clair d'un point fait EXACTEMENT `paddedBytes` (512) octets : son JSON canonique en UTF-8,
puis des espaces. Le remplissage LÈVE au-delà (`refusals`) et sur tout autre genre ; le canal des points refuse un
clair d'une autre taille et tout genre autre que le point. Un point ne tient au palier qu'une fois QUANTIFIÉ par son
émetteur (`quantization`) : coordonnées à 7 décimales, précision, altitude, vitesse et cap à 1, égalités loin de zéro,
-0 écrit 0, cap ramené dans [0, 360), mesure de magnitude au moins 1e9 retirée seule, mesure non finie retirée seule,
précision, vitesse ou cap NÉGATIFS (la sentinelle `-1` de `CLLocation`) retirés seuls — l'altitude, elle, peut être
négative. `point-longest` est le plus long point quantifié possible (486 octets) **avec des identifiants d'en-tête de
24 caractères** ; `point-raw-over-the-tier` le même point réaliste à la précision du double (524 octets).

L'émetteur n'a qu'UNE entrée (`prepared`) : quantifier puis remplir, ou rien. Un point qui ne peut pas partir (position
hors contrat, palier dépassé) est SAUTÉ ; le partage continue, un point manqué se rattrape au suivant.

Pièges de portage mesurés à l'audit : `kotlin.math.round` arrondit les égalités au PAIR, les vecteurs les fixent LOIN
de zéro ; Kotlin écrit `35.0` et `1.0E-7` là où JS écrit `35` et `1e-7` (la marge du palier tient, au plus ~489 octets).
Un destinataire relit le JSON sans le réécrire : une écriture divergente ne casse aucune lecture.

Rejeu : `packages/shared/__tests__/e2ee-live-location.test.ts` (TS) ; lecteurs TS `openPairwiseE2EELiveLocationSignal`
(canal par paire), `openSealedE2EELiveLocationPoint` (canal des points) et `openE2EELiveLocationSignal` (le contrat seul,
sans canal) ; émetteur `prepareE2EELiveLocationPoint` (`packages/shared/types/e2ee-live-location.ts`).
