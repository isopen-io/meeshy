## Entrer en Sang vaut accord à tout ce que le Sang ouvre

**Date** : 2026-12-21 · **Issue** : #25261 · **Dimensions** : 1 (Sécurité), 12 (Simplicité d'usage)

### La décision du porteur

> « Entrer en Sang vaut accord pour tout : OUI. L'accord est compris dans les CGU. »
> (2026-12-21)

Et, plus tôt : « si on ne veut pas, on ne rejoint pas de cercle de Sang ».

### Contexte

Le rituel du Sang (`POST /relations/:userId/ritual`, `services/relations/bloodRitual.ts`)
acceptait deux corps de confirmation :

- `{ acceptsBloodBundle: true, version }`, l'accord à la liste versionnée de ce que le
  Sang ouvre (#20362). Il écrit `bloodBundleAcceptedAt` et `bloodBundleVersion` ;
- quatre booléens (`listeningTitle`, `locationLive`, `locationHistory`,
  `locationProximity`), le corps des clients publiés. Il scellait le Sang sans écrire
  aucun accord, et ses « non » étaient appliqués (décision par défaut B, #20367).

Un Sang scellé par les quatre booléens était donc un Sang SANS accord : le fantôme de
position y restait appliqué (`bloodLocationVeil.ts`) et le verrou n'y tenait pas
(`bloodLock.ts`). Le porteur a tranché que cet état ne doit pas exister.

### Décision

**Seule la confirmation `{ acceptsBloodBundle: true, version }` à la version courante
scelle un Sang, et elle enregistre l'accord des deux membres, daté du scellement.**

- Les quatre booléens ne scellent plus rien, QUELLES QUE SOIENT leurs valeurs, même
  quatre « oui » : `409 RELATION_RITUAL_INVALID`, rien n'est écrit, l'état du rituel
  n'avance pas, la demande reste en attente, la paire reste Proche, l'autre n'apprend
  rien, et le rituel se rejoue.
- Une confirmation STOCKÉE de l'autre (état Redis, 60 s de vie) ne compte que si elle
  nomme l'accord à la liste COURANTE. Quatre booléens écrits avant ce lot, un contenu
  illisible ou une version périmée valent « pas confirmé » : rien ne se scelle, et
  aucun accord n'est fabriqué à la place de la personne.
- Inchangés : `409 RELATION_BLOOD_BUNDLE_OUTDATED` pour une version périmée,
  `400 RELATION_CONSENT_REQUIRED` pour tout autre corps, et la protection du mineur
  (`minorProtectedBetween`) : sous elle, les colonnes du rituel s'écrivent, JAMAIS
  l'accord (C7, ré-audit #20361 constat 2).
- Aucune porte de LECTURE ne change (`bloodBundleAcceptedOf`, `bloodLock.ts`,
  `bloodLocationVeil.ts`, `emitterFeatureAccess.ts`).

« Entrer en Sang vaut accord » devient vrai PAR CONSTRUCTION : il n'existe plus
d'entrée sans accord, hors la paire sous protection d'un mineur.

### Pourquoi le serveur exige la v2, et ne déduit pas l'accord de quatre « oui »

Une première version de ce lot écrivait l'accord à partir de quatre « oui ». La note de
conformité l'a écartée : l'accord enregistré est la preuve de la liste MONTRÉE. Un
client à quatre interrupteurs montre quatre partages, sous « Chaque partage est
refusable » et « Le mode fantôme te cache » : y enregistrer l'accord à la liste
fabriquerait la preuve d'une liste que la personne n'a pas vue, sous des promesses
contraires. Un client qui ne montre pas la liste ne scelle donc pas de Sang.

### Pourquoi l'accord est ÉCRIT à l'entrée, plutôt que déduit du niveau à la lecture

- Les portes de lecture auditées (#20361, #20364) lisent l'accord écrit. Le déduire du
  niveau les aurait toutes rouvertes, et la protection du mineur avec elles : elle tient
  précisément parce qu'un Sang sous protection n'a pas d'accord.
- La date et la version de l'accord sont la preuve de ce qui a été accepté, et quand. Un
  niveau n'en porte aucune.
- Un nouveau rituel réécrit l'accord à sa propre date : l'acceptation d'un rituel passé
  n'y survit pas.

### Le code du refus, choisi sur ce que les clients affichent

Seuls les clients publiés envoient les quatre booléens, donc seuls eux reçoivent ce
refus. Le code se choisit sur ce qu'ils en font (lu le 2026-12-21) :

| code | iOS (`BloodRitualViewModel`) | Android (`BloodRitualController`) | web (`blood-ritual.ts`) |
|---|---|---|---|
| `426 UPGRADE_REQUIRED` | porte de mise à jour de TOUTE l'app (`UpgradeGateSignal`, sur le statut) | écran sans sortie (`UpgradeRequiredInterceptor`, sur le statut) | — |
| `RELATION_CONSENT_REQUIRED` | retour aux interrupteurs | retour aux interrupteurs | retour aux interrupteurs |
| `RELATION_BLOOD_BUNDLE_OUTDATED` | fin, « Le rituel n'est plus possible… » | code inconnu : « tiens encore l'écran », en boucle | code inconnu : idem |
| un code neuf | code inconnu : « tiens encore l'écran », en boucle | idem | idem |
| **`RELATION_RITUAL_INVALID`** | **fin, « Le rituel n'est plus possible… »** | **fin, même texte** | **fin, même texte** |

- 426 bloquerait toute l'application alors qu'aucune version publiée ne porte encore la
  v2 (#20362) : il n'y a pas de mise à jour à proposer.
- `RELATION_CONSENT_REQUIRED` renvoie aux interrupteurs ; les tourner tous ne passe pas.
- Un code inconnu fait rejouer la confirmation à chaque tenue de l'autre.

`RELATION_RITUAL_INVALID` est le seul code que les trois clients lisent comme une FIN.
Son texte côté client est générique et ne dit pas « mets à jour » ; le `message` servi
le dit (« Mets à jour Meeshy pour entrer en Sang… ») pour les journaux et pour tout
client qui le lirait. Les clients v2 n'envoient jamais les quatre booléens et ne
reçoivent donc jamais ce refus. Une fois la v2 publiée, `appVersionFloorPreHandler`,
déjà posé sur la route, peut relever la version minimale.

### Ce que devient un Sang sans accord

- Il ne se CRÉE plus.
- Une paire scellée avant ce lot en est un. En production : aucune, mesuré le
  2026-12-20 (0 paire de Sang). Sur le staging, une telle paire donne son accord par
  `PUT /relations/:userId/blood-bundle`.
- Pour elle, la décision par défaut B (#20367) continue de valoir : celui qui n'a pas
  accepté la liste garde le retrait partage par partage.

### Conséquences

- **Coût mesuré** : 0 paire de Sang en production le 2026-12-20. Tant que les rituels
  des trois clients ne sont pas passés en v2 (#20362), aucun Sang ne peut se sceller en
  production.
- **`BLOOD_BUNDLE_VERSION`** : changer la liste exige désormais, dans le même lot, de
  mettre à jour les conditions d'utilisation et de recueillir de nouveau les accords
  enregistrés.
- **#23353** : « le rituel qui refuse la proximité retire aussi » n'a plus de cas. Le
  rituel n'écrit plus jamais de partage fermé ; le retrait des alertes « tout près »
  reste attaché à la baisse et au réglage par personne.
- **#20359** : la condition « pas de défaut actif avant l'accord pour les quatre
  consentements du rituel » se lit désormais au rituel lui-même, qui n'ouvre le Sang
  qu'avec l'accord.
