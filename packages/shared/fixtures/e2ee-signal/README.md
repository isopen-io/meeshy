# `e2ee-signal/` — le signal chiffré d'une conversation e2ee (#13142, #18940)

`signal.vectors.json` fixe, à l'octet près, le JSON qu'un appareil chiffre pour un SIGNAL (réaction, frappe, accusé,
progression de lecture, modification, suppression pour tous, vue unique ouverte, épinglage) : version sous la clé `s`
(jamais `v`, pour qu'un client antérieur ne le lise pas comme un message), conversation REQUISE, auteur obligatoire pour
être admis, une action inconnue reconnue et jamais appliquée.

Même forme, mêmes verdicts et même rejeu que le contenu d'un message : voir `../e2ee-content/README.md`.
Source TS : `packages/shared/types/e2ee-content.ts` ; référence Swift : `packages/MeeshySDK/Sources/MeeshyE2EE/E2EESignal.swift`.

## La position en direct (`live-location.vectors.json`, #24660)

Deux actions, `live-location-point` et `live-location-stop`, dans un fichier À PART : `signal.vectors.json` reste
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

Rejeu : `packages/shared/__tests__/e2ee-live-location.test.ts` (TS) ; lecteur TS `openE2EELiveLocationSignal`
(`packages/shared/types/e2ee-live-location.ts`).
