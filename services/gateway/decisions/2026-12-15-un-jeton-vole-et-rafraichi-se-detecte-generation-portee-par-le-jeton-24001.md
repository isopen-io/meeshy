## 2026-12-15 : un jeton volé et rafraîchi par le voleur se détecte — la session porte une génération, le jeton aussi, et le rejeu d'une génération périmée révoque (#24001)

### Contexte

Depuis #23996, l'échéance d'une session utilisée glisse : un voleur ACTIF, qui
rafraîchit lui-même le jeton volé, n'était plus borné que par la révocation.
La borne d'âge du jeton (#23996) n'éteint que le jeton dormant.
`POST /auth/refresh` accepte un jeton expiré par construction et rendait un
jeton neuf à quiconque en présentait un authentique, autant de fois qu'il le
voulait, sans que le titulaire ni le serveur n'en sachent rien.

### Décision

`UserSession` porte `tokenGeneration` (la dernière génération émise) et
`tokenGenerationConfirmedAt` (le premier usage vu de cette génération). Le JWT
porte le claim `gen`. Un rafraîchissement réussi incrémente la génération et
rend un jeton qui la porte. Loi unique : `services/auth/session-generation.ts`
(`generationStanding`).

| le jeton présenté est | au rafraîchissement | sur une requête ordinaire (REST, socket, TUS) |
|---|---|---|
| **courant** (`gen` = génération de la ligne) | la génération avance de 1, la confirmation s'efface | admis ; confirme la génération à son premier usage |
| **précédent** (`gen` = ligne − 1), courante NON confirmée | rend un jeton de la génération COURANTE, sans avancer | admis |
| **précédent**, courante confirmée depuis ≤ 60 s | idem | admis |
| **précédent**, courante confirmée depuis > 60 s | **rejeu** : session révoquée, `401 SESSION_REVOKED`, titulaire prévenu | refusé (401 générique), SANS révoquer |
| **plus ancien** (ligne − 2 ou moins) | **rejeu**, idem | refusé, sans révoquer |
| **en avance** (ligne restaurée d'une sauvegarde) | la ligne se resynchronise au-dessus du jeton | admis |

- **La grâce n'est pas qu'une durée : elle est d'abord une CONFIRMATION.** Une
  fenêtre purement temporelle révoquerait un client légitime dont la réponse de
  rafraîchissement s'est perdue (coupure, application suspendue, onglet fermé)
  et qui rejoue son ancien jeton une heure ou dix jours plus tard — et lui
  enverrait une alerte d'intrusion. Elle révoquerait aussi le compte qu'iOS,
  Android et le web QUITTENT pendant le vol d'un rafraîchissement : les trois
  abandonnent alors le jeton rendu et gardent l'ancien (`CancellationError`,
  `Renewal.Abandoned`, `abandoned`). La génération précédente reste donc
  admise tant que la courante n'a été vue chez PERSONNE ; elle ne tombe que
  60 secondes (`SESSION_GENERATION_GRACE_MS`) après le premier usage de la
  courante, le temps des requêtes parallèles déjà en vol.
- **Deux rafraîchissements concurrents du même jeton rendent la même
  génération.** L'écriture est conditionnelle (`updateMany` sur la génération
  LUE) : un seul avance la ligne ; l'autre relit, se trouve « précédent, non
  confirmé » et reçoit la génération courante. Aucune génération divergente.
- **Seul le rafraîchissement révoque.** La porte des requêtes ordinaires
  (`session-admission.ts`, partagée par REST, socket et TUS) REFUSE un jeton
  périmé mais ne révoque ni ne prévient : elle lisait déjà la ligne de session à
  chaque requête (deux colonnes de plus dans le même `select`, aucune lecture
  ajoutée), et les trois clients rejouent avec leur jeton courant un 401 reçu
  sur un jeton qu'ils ont déjà remplacé. Un jeton volé puis dépassé par le
  rafraîchissement du titulaire meurt donc en une minute au lieu de vivre
  jusqu'à 24 h. La confirmation coûte UNE écriture conditionnelle par
  génération (≈ une par jour et par session), jamais une par requête ; une
  session jamais rafraîchie (génération 0) n'en écrit aucune.
- **Le rejeu** (`services/auth/session-replay-response.ts`) : la session est
  fermée par `invalidateSession` (motif `token_replay`, appareils chiffrés et
  jetons push retirés avec elle), ses sockets coupées (`disconnectSession`), un
  `SecurityEvent` `SESSION_TOKEN_REPLAY` (HIGH, BLOCKED) écrit, et le titulaire
  prévenu par le gabarit d'alerte de sécurité existant
  (`sendSecurityAlertEmail`, type `session_closed_token_replay`, langue de
  cadrage, au plus un e-mail par compte et par heure). Aucun canal créé.
  `token_replay` rejoint `SESSION_REVOCATION_REASONS` : l'appareil d'une
  session fermée pour rejeu ne fait plus reconnaître une connexion suivante.
- **Autre pays** : un rafraîchissement dont l'adresse attestée se lit dans un
  pays différent de `UserSession.country` écrit `SESSION_REFRESH_COUNTRY_CHANGED`
  (MEDIUM), au plus une fois par jour, par session et par pays. Journal seul :
  rien n'est refusé, `UserSession.country` n'est pas réécrit.
- Les deux types sont classés `unproven` (`security-event-view.ts`) : celui qui
  présente le jeton n'a pas prouvé être le titulaire, sa trace ne lui est pas
  servie.
- **La rotation a lieu APRÈS toutes les preuves** (compte, délai de grâce, âge
  minimal), avant l'émission. Le rejeu, lui, se juge dès la lecture de la
  session. Une écriture de rotation qui LÈVE ne ferme rien : le jeton rendu
  garde la génération lue (comme le glissement de #23996).

### Rétrocompatibilité

- Un jeton SANS `gen` se lit génération 0 ; une session SANS champ aussi. Ils
  sont donc COURANTS l'un pour l'autre : le parc livré et les sessions
  ouvertes ne voient rien, et leur premier rafraîchissement les fait passer en
  génération 1. Aucune migration. Les jetons d'ouverture (connexion, 2FA,
  inscription, lien) ne portent pas le claim.
- Un jeton sans `gen` présenté sur une session déjà en génération 2 ou plus,
  ou en génération 1 confirmée depuis plus d'une minute, est un rejeu comme un
  autre : c'est un jeton que son client a remplacé.
- Aucun champ de requête ni de réponse ne change. Le claim est additif ; les
  trois décodeurs clients ne lisent que `exp`.
- **Relevé des trois clients (2026-12-15)** : tous REMPLACENT leur jeton par
  celui de la réponse et ne présentent plus l'ancien au rafraîchissement — iOS
  `AuthManager.refreshSession` (`applySession`, un seul vol par session),
  Android `SessionRefresher.renewLocked` (`tokenStore.jwt = newJwt`, sous
  verrou), web `createSessionRenewer` (`renewToken` + `persistRenewed`, un seul
  vol). Les extensions iOS lisent le jeton du trousseau et ne rafraîchissent
  pas.

### Ce que la rotation SUPPOSE, et qui n'est pas tenu partout

**Un seul porteur par session.** Deux contextes qui tiennent chacun leur copie
du jeton d'une même session et rafraîchissent chacun de leur côté sont
indiscernables d'un titulaire et d'un voleur.

- **Deux onglets web** partagent `meeshy.session` et « aucun ne suit l'autre »
  (`apps/web/src/lib/api/session.ts`) : l'onglet resté sur l'ancien jeton en
  mémoire le présentera au rafraîchissement et fera révoquer la session des
  deux. Le web ne rafraîchissait pas avant #23996 (aucun appel à
  `/auth/refresh` sur `dev`) : le défaut naît avec le module de renouvellement
  de ce même lot, et se ferme côté web — avant de renouveler, adopter le jeton
  persisté s'il a changé pour la même session. **À faire avant toute promotion.**
- Un trousseau iOS restauré sur un second appareil clone le jeton : le premier
  des deux qui rafraîchit en second fait fermer la session. C'est le
  comportement voulu.

### Reste ouvert

- L'adoption inter-onglets du web (ci-dessus) — préalable.
- Le motif socket de la coupure est `admin_revoke`, faute d'un motif propre
  dans `AuthSessionRevokedEventData` (`packages/shared`) ; aucun client ne
  branche sur ce motif. Un motif `security_revoke` est une demande à la
  plateforme partagée.
- Pas de notification in-app sur les AUTRES appareils du titulaire : l'e-mail
  et l'historique de sécurité seulement.
- Un voleur qui tient le jeton COURANT reste indiscernable jusqu'au premier
  rafraîchissement de l'un des deux (24 h au plus). La rotation détecte la
  divergence, elle ne l'empêche pas.
- L'atomicité repose sur `updateMany` conditionnel de MongoDB ; les témoins
  l'exercent contre un monde qui évalue le `where`, pas contre le connecteur.
- Durée de vie absolue d'une session et plafond de sessions : inchangés
  (#23996).

### Preuve

`src/__tests__/unit/services/session-generation-24001.test.ts` (loi, rotation,
concurrence, confirmation, porte des requêtes ordinaires),
`src/__tests__/unit/routes/auth/refresh-rotates-session-generation-24001.test.ts`
(par la route : rotation, rejeu, révocation, événement, e-mail, autre pays).
