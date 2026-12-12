## Ce qu'un refus de `call:join` prouve : deux questions, deux défauts OPPOSÉS (#23458, #23460)

**Date** : 2026-12-12 · **Issues** : #23458, #23460 · **Suivi** : #23461 (portage iOS /
Android), #23524 (les quatre refus d'entrée) · **Milestone** : « Un appel vidéo tient en
qualité et en énergie, passe derrière tout pare-feu, et dit sa qualité »

### Contexte

Un client qui a une jointure d'appel en vol doit savoir, du seul accusé de `call:join`,
s'il reste une ligne `CallParticipant` à quitter. La passerelle met un code à TOUTE
exception de ce verbe (`parseCallHandlerError`, qui coupe au premier deux-points et rend
le message ENTIER quand il n'y en a pas) : **un code n'est donc pas, en soi, une preuve
d'absence de participation.** Une ligne laissée derrière est une présence que les autres
voient, et qu'aucun des quatre niveaux de `CallCleanupService` ne balaie TANT QUE LA
SESSION VIT — ils terminent une SESSION, aucun ne balaie par PARTICIPANT. La formulation
exacte est PIRE que l'absolu : une ligne qui ne BAT jamais sort du relevé de
`getStaleHeartbeats`, donc le niveau 4 ne peut plus juger la session — il exige autant de
participants périmés que de participants — et elle survit jusqu'au plafond horaire du
niveau 2. **Un fantôme tient la session ouverte** (#23535).

Jusqu'à ce lot, la règle vivait dans une constante de `apps/web`
(`REFUS_QUI_PROUVE_LA_FIN`, trois codes) et ne répondait qu'à la question du vol
ABANDONNÉ. Le vol COURANT — celui qu'on n'a pas raccroché — ne devait jamais rien, et
« Participant not found after joining » est levé APRÈS que `joinCall` a créé la
participation et que la socket a rejoint la room.

### Décision

**La loi vit dans `@meeshy/shared` — `types/call-join-refusal.ts` — et elle classe un
refus en quatre, chaque classe portant la preuve relevée sur la passerelle.**

| classe | codes | ce qu'elle établit |
|---|---|---|
| `rien-a-quitter` | `CALL_ENDED`, `CALL_NOT_FOUND`, `CALL_NOT_ACTIVE` | l'appel est fini : il n'y a plus rien à quitter |
| `aucune-ligne` | `NOT_A_PARTICIPANT`, `MAX_PARTICIPANTS_REACHED`, `CALL_STATE_CONFLICT` | aucune ligne n'a été écrite — refus avant la transaction, ou transaction ANNULÉE |
| `refus-d-entree` | `NOT_AUTHENTICATED`, `PERMISSION_DENIED`, `RATE_LIMIT_EXCEEDED`, `VALIDATION_ERROR` | refusé à la porte, avant toute lecture de l'appel |
| `sans-preuve` | **le DÉFAUT** — « Participant not found after joining », `NO_ACK`, et toute levée du bloc post-écriture | rien n'est prouvé |

**Et les deux questions du registre des vols ont des défauts OPPOSÉS :**

- **« puis-je renoncer à la dette inscrite ? »** (vol ABANDONNÉ, dont `abandon()` a
  inscrit la dette) — défaut **NON**. Seule une preuve y renonce
  (`refusProuveRienAQuitter` : `rien-a-quitter` ∪ `aucune-ligne`).
- **« ai-je laissé une ligne derrière moi ? »** (vol COURANT, qui ne doit rien encore) —
  défaut **OUI** (`refusPeutAvoirEcrit` : la classe `sans-preuve`).

Chacun se trompe du côté sûr : on ne renonce à une dette que sur preuve, et on n'en
contracte une que faute de preuve. L'asymétrie qui les décide : un départ de trop est
absorbé par l'idempotence de `call:end` quand l'appel est terminal, et sur un appel
VIVANT il fait ce que le lecteur local vient de demander — il raccroche ; un départ qui
MANQUE laisse un fantôme, et le symptôme est muet.

**Le défaut `sans-preuve` est la moitié qui compte.** Les refus post-écriture de
`call:join` n'ont PAS de code à eux : la passerelle les attrape et leur code est le
premier segment du MESSAGE de l'erreur. Une loi qui ne ferait payer que des codes
ÉNUMÉRÉS laisserait passer exactement la famille qui crée des fantômes.

### Alternatives écartées

- **Une seule question, un seul défaut (« payer sauf preuve », les deux chemins).**
  Cohérent, et net-négatif : un vol COURANT refusé par `RATE_LIMIT_EXCEEDED` enverrait
  alors un `call:end` inutile — un aller-retour, un `call:error NOT_A_PARTICIPANT` en
  retour, et un jeton sur le seau `CALL_LEAVE` de 20/min que `call:end` PARTAGE avec le
  vrai raccroché — au moment précis où la passerelle vient de dire qu'il dépense trop.
  **Et `call:end` ne REND pas son jeton** : `call-leave-budget.rendre()` n'est appelé que
  par `call:leave` et `call:force-leave` (#23404), jamais par le gestionnaire de
  `call:end`, dont la branche `NOT_A_PARTICIPANT` se tait. Tout départ dû à tort coûte
  donc un jeton non remboursable sur le seau du raccroché — ce qui inclut `NO_ACK` et le
  repli `UNKNOWN` de `decodeAck`. L'arbitrage tient (l'ignorance n'est pas une preuve),
  et c'est une raison de plus de ne pas étendre le défaut « payer » au-delà de ce qu'il
  couvre.
- **Faire entrer les quatre `refus-d-entree` dans le jeu de preuve.** Ils prouvent
  l'absence de ligne eux aussi. Les y mettre change le compte d'un témoin GELÉ par
  #22438 ; élargir le jeu de preuve est la direction DANGEREUSE (#23429) et se décide
  code par code, dans son lot : **#23524**.
- **Garder la loi dans `apps/web`.** La passerelle doit pouvoir CONFRONTER sa source à la
  classification, et le portage iOS / Android (#23461) a besoin d'UNE autorité à
  refléter.

### Un troisième axe, trouvé en relisant le diff : ce qu'un refus fait de l'appel LOCAL

La dette d'un vol courant suppose que l'échec ABANDONNE la participation. C'est vrai de
trois des quatre chemins de jointure (`afterJoinAck` → `finish('failed', code)`) et FAUX
de la rejointe de reconnexion, dont le rappel ne traite que `CALL_ENDED` et absorbe tout
autre code : la personne est dans l'appel, le média passe en P2P, et un accroc de
réauthentification ne doit pas y mettre fin. Y contracter la dette enverrait `call:end`
pour un appel EN COURS — pire que le fantôme corrigé.

`EffetDuRefus` (`ferme-l-appel` | `laisse-l-appel-vivant`) est donc déclaré par chaque
appelant de `requestJoin`, et il est REQUIS : aucun des deux défauts possibles n'est sûr,
donc le choix ne se devine pas — il se dit au site qui connaît la suite.

### Conséquences

- `apps/web/src/lib/calls/join-flights.ts` consomme la loi ; `lost()` disparaît, `NO_ACK`
  étant un `sans-preuve` comme un autre.
- La passerelle porte un cliquet de SOURCE —
  `services/gateway/src/__tests__/security/call-join-refusal-classes.test.ts` — qui coupe
  le gestionnaire `call:join` et `joinCallAttempt` à l'endroit où la participation est
  écrite, et refuse qu'une PREUVE devienne atteignable après l'écriture (une exception
  déclarée : `CALL_STATE_CONFLICT`, dont la transaction a été annulée) comme qu'un refus
  antérieur tombe dans le défaut.
- iOS et Android ne tiennent PAS encore la règle : #23461, ouverte.
