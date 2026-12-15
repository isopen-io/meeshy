## 2026-12-15 : un jeton volé et rafraîchi par le voleur se détecte — la session porte une génération, le jeton aussi, et le rejeu d'une génération périmée révoque (#24001)

### Contexte

Depuis #23996, l'échéance d'une session utilisée glisse : un voleur ACTIF, qui
rafraîchit lui-même le jeton volé, n'était plus borné que par la révocation.
La borne d'âge du jeton (#23996) n'éteint que le jeton dormant.
`POST /auth/refresh` accepte un jeton expiré par construction et rendait un
jeton neuf à quiconque en présentait un authentique, autant de fois qu'il le
voulait, sans que le titulaire ni le serveur n'en sachent rien.

### Décision

`UserSession` porte quatre colonnes, toutes optionnelles :
`tokenGeneration` (la dernière génération émise), `tokenGenerationConfirmedAt`
(le premier usage vu de cette génération), `tokenGenerationRotatedAt` (la
dernière rotation) et `tokenGenerationRotatedBy` (l'origine de cette rotation,
HMAC de l'adresse et de l'agent — jamais en clair). Le JWT porte le claim `gen`
à CHAQUE émission rattachée à une session, `0` à l'ouverture. Un
rafraîchissement réussi incrémente la génération et rend un jeton qui la porte.
Loi unique : `services/auth/session-generation.ts` (`generationStanding`).

| le jeton présenté est | au rafraîchissement | sur une requête ordinaire (REST, socket, TUS) |
|---|---|---|
| **courant** (`gen` = génération de la ligne) | la génération avance de 1, la confirmation s'efface, la rotation est horodatée et signée de son origine | admis ; confirme la génération à son premier usage |
| **précédent** (`gen` = ligne − 1), dans la grâce | rend un jeton de la génération COURANTE, sans avancer — sauf rotation prouvée (`holder:`) et présentateur sans preuve : `401 SESSION_TOKEN_SUPERSEDED` | admis |
| **précédent**, hors grâce, génération courante JAMAIS utilisée, présentateur qui prouve le `sessionToken` (origine non différente) | rend la génération courante, sans avancer, sans limite de temps | refusé, sans révoquer |
| **précédent** hors grâce, ou **plus ancien** — origine DIFFÉRENTE connue | **rejeu** : session révoquée, `401 SESSION_REVOKED`, titulaire prévenu | refusé (401 générique), sans révoquer |
| **précédent** hors grâce, ou **plus ancien** — même origine, ou origine inconnue | `401 SESSION_TOKEN_SUPERSEDED`, la session vit, `SecurityEvent` `SESSION_TOKEN_STALE_PRESENTED` | refusé, sans révoquer |
| **en avance** (ligne restaurée d'une sauvegarde) | la ligne se resynchronise au-dessus du jeton | admis |
| **sans claim `gen`**, ligne jamais tournée | courant : la ligne passe en génération 1 | admis |
| **sans claim `gen`**, émis APRÈS la dernière rotation | resynchronisé : rend la génération courante, sans avancer | admis |
| **sans claim `gen`**, émis AVANT la dernière rotation | `401 SESSION_TOKEN_SUPERSEDED`, jamais de révocation ni d'e-mail (sauf pendant la grâce de la PREMIÈRE rotation, où il vaut la génération 0) | refusé, sans révoquer |

- **La grâce de la génération précédente a deux bornes.** Elle court jusqu'à
  60 s (`SESSION_GENERATION_GRACE_MS`) après le premier usage de la courante —
  le temps des requêtes parallèles déjà en vol — et, la courante n'ayant jamais
  servi, jusqu'à 5 min + 60 s après la rotation
  (`SESSION_ROTATION_UNCONFIRMED_GRACE_MS`) : **une rotation vaut confirmation
  après cinq minutes**, et une confirmation tardive ne rouvre rien. Cinq
  minutes couvrent ce qui se rejoue vraiment — la réponse perdue (les trois
  clients rejouent à la requête suivante, en secondes), le compte quitté
  pendant le vol (`CancellationError`, `Renewal.Abandoned`, `abandoned`), une
  application rendormie puis réveillée dans la foulée — et ferment le
  contournement de l'audit : un voleur qui rafraîchit sans jamais utiliser le
  jeton rendu ne garde plus l'ancien indéfiniment. Passé la borne, il doit se
  servir du jeton courant, et c'est le titulaire qui devient « périmé », donc
  détecté à son prochain rafraîchissement.
- **Une réémission hors motif se journalise.** Chaque génération courante
  rendue à un porteur de la précédente depuis une autre origine que celle de
  la rotation, ou plus de deux minutes après elle (`SESSION_REISSUE_LATE_MS`),
  écrit `SESSION_TOKEN_REISSUE_SUSPECT` (MEDIUM), une fois par session et par
  génération. Journal seul.
- **Deux rafraîchissements concurrents du même jeton rendent la même
  génération.** L'écriture est conditionnelle (`updateMany` sur la génération
  LUE) : un seul avance la ligne ; l'autre relit, se trouve « précédent » et
  reçoit la génération courante. Après trois écritures perdues, ou une écriture
  qui lève, la ligne est RELUE et le jeton porte la génération qu'elle dit
  (jamais un maximum calculé) ; si la relecture lève aussi, il garde la
  génération lue à l'entrée.
- **L'origine d'une rotation est une preuve d'APPAREIL, pas une adresse**
  (`services/auth/session-rotation-origin.ts`). Un mobile change d'adresse
  (Wi-Fi, 4G), un CGNAT la partage, et l'agent d'une application est commun à
  tous les utilisateurs d'une version. Aucun client n'envoie d'identifiant
  d'appareil unique : `X-Meeshy-Device` est un MODÈLE, et `utils/new-device.ts`
  ne lit que des champs dérivés de l'agent. La seule preuve liée à l'appareil
  que les trois clients envoient à `/auth/refresh` est le `sessionToken` du
  corps (iOS : trousseau, optionnel ; Android : `saved.sessionToken` ; web :
  quand il n'est pas vide), comparé au hachage de `UserSession.sessionToken` de
  la session NOMMÉE. La rotation écrit `holder:<réseau>` quand son auteur l'a
  présenté, `net:<réseau>` sinon (`<réseau>` = HMAC adresse + agent).

  | la rotation gagnante | celui qui présente le jeton périmé | verdict |
  |---|---|---|
  | avec preuve | avec preuve | **même** appareil : 401 doux, événement LOW |
  | SANS preuve | avec preuve | **différente** : on le SAIT — révocation, e-mail |
  | avec preuve | sans preuve | inconnu : 401 doux, événement MEDIUM (la session est chez son titulaire ; le refus suffit) |
  | sans preuve | sans preuve, session WEB | le réseau tranche : identique ⇒ doux, différent ⇒ révocation |
  | sans preuve | sans preuve, mobile ou plateforme inconnue | inconnu : 401 doux, événement MEDIUM — jamais de révocation |
  | empreinte nue (version précédente) ou absente | avec preuve | inconnu : 401 doux |

  La plateforme se lit sur la LIGNE de session (`platform` ∈ `web`, `pwa`),
  jamais sur un en-tête de la requête jugée. Le 401 doux écrit
  `SESSION_TOKEN_STALE_PRESENTED` une fois par session et par heure ; une
  répétition monte d'un cran (LOW → MEDIUM, MEDIUM → HIGH), puis se tait.
  Limite écrite : qui a volé le JWT ET le `sessionToken` est indiscernable du
  titulaire.
- **Un secret d'empreinte indisponible dégrade en « origine inconnue »**
  (donc 401 doux sur rejeu) et se journalise en `error` ; `/auth/refresh` ne
  rend pas 500. La garde de démarrage existe bien : `server.ts` appelle
  `readerKeySecret()` au lancement, et la passerelle refuse de démarrer en
  production comme en staging sans `READER_KEY_HMAC_SECRET` d'au moins 32
  caractères. Le repli couvre ce qu'elle ne couvre pas (tests, scripts).
- **Seul le rafraîchissement révoque.** La porte des requêtes ordinaires
  (`session-admission.ts`, partagée par REST, socket et TUS) REFUSE un jeton
  périmé mais ne révoque ni ne prévient : elle lisait déjà la ligne de session à
  chaque requête (quatre colonnes de plus dans le même `select`, aucune lecture
  ajoutée). La confirmation coûte UNE écriture conditionnelle par génération,
  jamais une par requête.
- **Le rejeu** (`services/auth/session-replay-response.ts`) : la session est
  fermée par `invalidateSession` (motif `token_replay`), ses sockets coupées,
  un `SecurityEvent` `SESSION_TOKEN_REPLAY` (HIGH, BLOCKED) écrit, et le
  titulaire prévenu par `sendSecurityAlertEmail` (type
  `session_closed_token_replay`, au plus un e-mail par compte et par heure).
  Une écriture de révocation qui lève se journalise en `error`.
- **`token_replay` ne retire pas sa confiance à l'APPAREIL.** Il ne figure pas
  dans `SESSION_REVOCATION_REASONS` : c'est un jeton qui a fui, pas un appareil
  que quelqu'un a désavoué, et le titulaire qui se reconnecte depuis le même
  appareil ne reçoit pas en plus une alerte « nouvel appareil ».
- **Les appareils chiffrés et les jetons push de la session partent avec
  elle**, comme à toute fin de session : un appareil rattaché à une session
  fermée est retiré par le balayage de toute façon, et un push ne doit pas
  atteindre une session fermée. Ce qui rendait ce retrait injustifié était la
  révocation à tort — fermée par les règles ci-dessus —, pas le retrait.
- **La coupure du socket** annonce `session_expired`, avec le message de la
  table commune : ni `admin_revoke` (personne de l'équipe n'a agi), ni texte
  composé sur place. Le motif propre `security_revoke` est une demande à la
  plateforme partagée (`AuthSessionRevokedEventData`) ; les trois clients
  tolèrent un motif inconnu (iOS `.unknown`, Android `fromWire`, web `null`) et
  ferment la session quand même.
- **Autre pays** : `SESSION_REFRESH_COUNTRY_CHANGED` (MEDIUM), au plus une fois
  par jour, par session et par pays. Journal seul.
- Les trois types d'événement sont classés `unproven` (`security-event-view.ts`).

### Rétrocompatibilité et retour arrière

- Jeton sans `gen` et session sans champ sont COURANTS l'un pour l'autre : le
  parc livré ne voit rien, son premier rafraîchissement le fait passer en
  génération 1. Aucune migration.
- **Un jeton sans claim n'est pas un rejeu avant le butoir.** Le nouveau
  serveur pose `gen` à chaque émission ; un jeton qui n'en porte pas vient d'un
  serveur d'avant la rotation. Émis après la dernière rotation (deux versions
  pendant un déploiement, retour arrière), il est resynchronisé, et la
  réémission écrit `SESSION_TOKEN_REISSUE_SUSPECT` (cause `unversioned`, une
  fois par session et par génération). Émis avant, il reçoit le 401 doux et
  écrit `SESSION_TOKEN_STALE_PRESENTED` (`unversioned: true`) : un jeton
  d'avant le lot, volé puis rafraîchi par le voleur, laisse donc une trace
  quand le titulaire se présente.
- **Butoir daté : `UNVERSIONED_TOKEN_WINDOW_CLOSES_AT` = 2027-02-15.** À partir
  de cette date, « sans claim + émis avant la rotation + origine différente
  connue » vaut rejeu et révoque comme un jeton à claim. Pourquoi cette date :
  le lot est en staging le 2026-12-15 ; deux mois laissent la promotion en
  production, puis plus de trente jours (la durée d'une session de bureau, le
  butoir de `LEGACY_SID_MAX_TOKEN_AGE_MS`) pour que tout client vivant ait
  rafraîchi une fois et porte un claim. Si la promotion glisse au-delà du
  2027-01-15, la date se repousse dans le même lot. Un retour arrière APRÈS le
  butoir reste couvert : ses jetons sont postérieurs à la rotation, donc
  resynchronisés.
- **Procédure de retour arrière** : (1) redéployer l'image précédente — elle
  ignore les quatre colonnes et le claim, rien à défaire en base ; ses
  rafraîchissements rendent des jetons sans claim et ne font plus tourner les
  lignes ; (2) ne PAS effacer les colonnes : au redéploiement du lot, chaque
  jeton sans claim émis entre-temps est postérieur à la dernière rotation de sa
  ligne, donc resynchronisé à son premier rafraîchissement ; (3) aucune purge
  de session, aucun e-mail. Ce qui n'est pas couvert pendant l'intervalle : la
  détection elle-même.
- Aucun champ de requête ne change. Le claim est additif ; les trois décodeurs
  clients ne lisent que `exp`. Le code `SESSION_TOKEN_SUPERSEDED` est neuf : un
  client livré le lit comme un 401 de rafraîchissement ordinaire.
- **Relevé des trois clients (2026-12-15)** : tous REMPLACENT leur jeton par
  celui de la réponse — iOS `AuthManager.refreshSession`, Android
  `SessionRefresher.renewLocked`, web `createSessionRenewer`. Les extensions iOS
  lisent le jeton du trousseau et ne rafraîchissent pas.

### Ce qui a changé après l'audit adversarial

Le premier jet révoquait tout jeton sans claim présenté sur une ligne tournée
(révocation en masse après un retour arrière), révoquait le second porteur
légitime d'une même origine, admettait la génération précédente sans limite
tant que la courante n'était pas confirmée, annonçait `admin_revoke` avec un
message anglais en dur, rangeait `token_replay` parmi les motifs qui désavouent
l'appareil, calculait un maximum au lieu de relire après une rotation manquée,
et laissait `invalidateSession` échouer en silence. Les sept sont corrigés
ci-dessus.

### Ce qui a changé après le second audit

- L'origine n'est plus adresse + agent : c'est la possession du `sessionToken`
  (tableau ci-dessus) ; le réseau ne tranche plus que pour une session web sans
  preuve des deux côtés. Un mobile sans preuve n'est jamais révoqué.
- Tout 401 doux écrit un `SecurityEvent`, jeton sans claim compris, et la
  répétition monte de gravité ; la réémission `unversioned` aussi.
- Butoir daté des jetons sans claim (2027-02-15).
- Une ligne en génération > 0 SANS `tokenGenerationRotatedAt` (tournée par le
  premier jet, présente sur staging) est une rotation ÉCHUE : sa génération
  précédente ne vit que par la grâce de confirmation, et un jeton sans claim y
  est dépassé (401 doux, jamais de révocation : l'empreinte y manque).
- Les lignes tournées par la version déjà fusionnée gardent leur empreinte nue
  (64 hexadécimaux) : elle se compare comme un réseau pour le web, et ne
  contredit jamais une preuve d'appareil.

### Ce qui a changé après le troisième audit

- **La réémission de grâce exige la preuve que la rotation a donnée.** Quand la
  rotation porte `holder:`, un jeton précédent présenté SANS `sessionToken`
  valide ne reçoit plus la génération courante, même dans la grâce : `401
  SESSION_TOKEN_SUPERSEDED` et `SESSION_TOKEN_STALE_PRESENTED` (MEDIUM).
  Une rotation faite sans preuve (`net:`, ou empreinte nue d'une ligne déjà
  tournée sur staging) réémet comme avant.
- **Une génération jamais utilisée se réémet à son titulaire, sans limite de
  temps.** `tokenGenerationConfirmedAt` nul (N+1 jamais présentée à une porte),
  rotation datée, jeton juste derrière (N), présentateur qui prouve le
  `sessionToken`, origine non « différente » : la génération courante est
  réémise, la ligne n'avance pas. C'est la réponse de rafraîchissement perdue
  puis rejouée des heures plus tard. La borne « la rotation vaut confirmation
  après 5 minutes » reste entière pour un présentateur SANS preuve, et pour les
  portes ordinaires (REST, socket, TUS), qui ne lisent aucune preuve. Une
  rotation faite sans preuve et rejouée avec preuve reste « origine
  différente » : révoquée hors grâce, jamais réémise sans limite.
- **Deux porteurs du `sessionToken`, hors grâce** (la génération a été
  utilisée) : signature du vol complet. `SESSION_TOKEN_STALE_PRESENTED` part en
  MEDIUM, puis HIGH à la répétition, et le titulaire reçoit alors l'e-mail
  `session_token_reuse_suspected` (la session reste ouverte, il est invité à la
  fermer lui-même), dédupliqué avec l'e-mail de rejeu (un par heure et par
  compte). Le LOW ne reste qu'au repli réseau d'une session web sans preuve.
- Les hachés de `sessionToken` se comparent en temps constant
  (`timingSafeEqual`).
- **Une session ouverte sur le web ne devient jamais mobile par déclaration** :
  `clientInfoChanges` n'écrit plus `platform` quand la ligne dit `web` ou `pwa`
  et que le client déclare autre chose. Sans cela, celui qui gagne une rotation
  pouvait déclarer une plateforme mobile et éteindre le repli réseau.

### Limites assumées

- **Vol complet (JWT + `sessionToken`) : indiscernable.** Les deux ordres :
  le voleur tourne le premier, avec preuve, et le titulaire en retard reçoit la
  même génération tant qu'elle n'a pas servi, puis un 401 doux dès que le
  voleur s'en sert ; le titulaire tourne le premier, et le voleur est dans la
  même position. Aucun des deux n'est révoqué : la génération ne voit que des
  alertes (MEDIUM, HIGH, e-mail à la répétition). Seule une preuve liée au
  matériel (clé d'appareil) lèverait cette limite.
- **Anciens clients mobiles sans `sessionToken` : aucune détection.** Sans
  preuve d'aucun côté et hors web, le verdict est « inconnu » : 401 doux et
  événement, jamais de révocation.
- Une réponse perdue sur un client qui ne prouve rien (web sans `sessionToken`,
  ancien mobile) se ferme toujours après 5 minutes + 60 secondes : il se
  reconnecte.

### Reste ouvert, et non vérifié

- **Non vérifié** : MongoDB réel (l'atomicité repose sur `updateMany`
  conditionnel ; les témoins l'exercent contre un monde qui évalue le `where`),
  deux instances de passerelle, les envois de fond iOS (trousseau verrouillé :
  un rafraîchissement de fond part alors SANS `sessionToken`, et un rejeu
  ultérieur avec preuve du même appareil serait lu « origine différente »), et
  la valeur réelle de `UserSession.platform` sur les sessions Android natives.
- Le 401 doux déconnecte localement un client seul porteur de sa session
  (application suspendue entre son rafraîchissement et l'enregistrement du
  jeton rendu) : il se reconnecte, sans alerte ; la session orpheline s'éteint
  à son échéance.
- L'adoption inter-onglets côté web (relire le jeton persisté sur
  `SESSION_TOKEN_SUPERSEDED`).
- Le motif socket `security_revoke` (plateforme partagée).
- Pas de notification in-app sur les autres appareils du titulaire.
- Un voleur qui tient le jeton COURANT reste indiscernable jusqu'au premier
  rafraîchissement de l'un des deux (pour JWT + `sessionToken`, voir « Limites
  assumées »).
- Le gel de `platform` vaut pour le relevé au rafraîchissement et à la socket ;
  une session web dont la ligne n'a PAS de plateforme (ancien client) peut
  encore en recevoir une mobile.
- Durée de vie absolue d'une session et plafond de sessions : inchangés
  (#23996).

### Preuve

`src/__tests__/unit/services/session-generation-24001.test.ts` (loi, jetons
sans claim, rotation, concurrence, tentatives épuisées, confirmation, porte),
`src/__tests__/unit/routes/auth/refresh-rotates-session-generation-24001.test.ts`
(par la route : rotation, rejeu, même origine, réémission suspecte, coupure
socket, relecture après échec, autre pays),
`src/__tests__/unit/routes/auth/session-generation-chain-24001.test.ts` (vrai
jeton, vraie route, vrai `middleware/auth`, vrai `AuthHandler`),
`src/__tests__/unit/services/session-invalidate-logs-24001.test.ts`,
`src/__tests__/unit/services/session-rotation-origin-24001.test.ts` (verdict
d'origine, butoir).
