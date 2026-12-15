## 2026-12-15 : une session utilisée ne se ferme plus — le rafraîchissement glisse l'échéance de la session NOMMÉE, de la durée de sa classe (#23996)

### Contexte

`POST /auth/refresh` ne repoussait l'échéance que d'une session de CONFIANCE
présentée par son `sessionToken` (`findTrustedSession`), de 365 jours écrits en
dur dans la route. Une session d'application (365 j) ou de navigateur (30 j)
sans confiance gardait son échéance de naissance : elle se fermait à date fixe,
même ouverte chaque jour. `extendSessionExpiry` (`SessionService`) n'a aucun
appelant.

### Décision

Un rafraîchissement RÉUSSI repousse l'échéance de la session que le jeton
nomme (`sid`) — à défaut de `sid`, de la session de confiance présentée, comme
avant — de la durée de SA classe :

| classe | durée | lue sur |
|---|---|---|
| confiance | `SESSION_EXPIRY_TRUSTED_DAYS` (365) | `isTrusted` |
| application mobile | `SESSION_EXPIRY_MOBILE_DAYS` (365) | `userAgent` / `deviceType` de la LIGNE |
| navigateur | `SESSION_EXPIRY_DESKTOP_DAYS` (30) | idem |

- **Une seule loi de durée** : `sessionLifetimeDays` (`services/SessionService.ts`)
  rejoue `getSessionExpiryDays`, la loi de naissance, sur ce que la ligne a
  gardé. Les 365 jours en dur de la route sont retirés.
- **La classe est DÉCLARATIVE à l'ouverture** : elle vient de ce que le client
  dit de lui-même en ouvrant sa session (`User-Agent`, `X-Meeshy-Platform`) et
  de la confiance qu'il demande (`rememberDevice`). Rien de cela n'est une
  preuve : un client qui s'annonce application à la connexion naît en classe
  application. Ce que ce lot garantit est plus étroit — AU RAFRAÎCHISSEMENT, la
  classe se lit sur la LIGNE, jamais sur la requête : un `User-Agent` de
  rafraîchissement ne promeut pas une session ouverte en navigateur.
- **L'application Android native est une application.** Elle déclare
  `X-Meeshy-Platform: android` sous le `User-Agent` par défaut d'OkHttp
  (`okhttp/4.12.0`), que l'analyse range en `desktop` : sa session naissait en
  classe navigateur (30 j). `mergeClientHeaders` (`services/GeoIPService.ts`)
  lit ce mot BRUT — le relevé nettoyé l'écarte, `CLIENT_PLATFORMS` ne nommant
  que la coque, et `app-version-floor` le lit déjà ainsi — et pose
  `type: 'mobile'`, comme pour iOS. Chrome sur Android et la coque
  (`android-shell`) restent des navigateurs. `packages/shared` n'est pas
  touché ; `UserSession.platform` reste nul pour l'application native tant que
  `CLIENT_PLATFORMS` ne l'apprend pas (lot de la plateforme partagée).
- **Borne d'âge du jeton** : un jeton dont `now − iat` dépasse la durée de la
  classe de sa session est refusé (`tokenOutlivedSessionClass`), par le même
  `401 SESSION_REVOKED` qu'une session révoquée ou échue — le code que les
  trois clients lisent déjà. La route accepte un jeton EXPIRÉ par construction
  (`ignoreExpiration`) : sans borne, un jeton dormant exfiltré restait
  rafraîchissable tant que son propriétaire tenait la session en vie. Un client
  légitime tient toujours un jeton plus jeune (chaque rafraîchissement lui en
  rend un neuf, et sans rafraîchissement pendant cette durée la session serait
  échue). Un `iat` absent ou illisible est refusé. Le refus précède l'adoption
  et le glissement.
- **L'écriture est conditionnelle** (`services/auth/session-sliding.ts`,
  `updateMany`) : ligne du porteur (`userId`), `isValid: true`, `expiresAt`
  encore dans le futur à l'instant d'écrire. Glisser ne ressuscite rien ; les
  refus de la route (révoquée, invalide, échue, compte supprimé, délai de
  grâce, âge minimal) sont tous EN AMONT et inchangés.
- **L'écriture est bornée** : elle n'a lieu que si l'échéance y gagne plus d'un
  jour (`SESSION_SLIDE_MIN_GAIN_MS`). Au plus une écriture par jour et par
  session, aucune requête sinon (borne en mémoire sur l'échéance lue, redite
  dans le `where` pour toutes les instances), et jamais un raccourcissement.
- **Adoption (#10477)** : une session de lien encore en attente est adoptée
  d'abord, à l'échéance mise de côté ; le gain se mesure contre CETTE échéance,
  jamais contre la fenêtre courte. Elle n'est donc ni allongée ni raccourcie
  par le rafraîchissement qui l'adopte.
- **Rétrocompatibilité** : aucun champ de requête ni de réponse ne change.

### Ce que cela change, et ce que cela ne change pas

- La session nommée glisse désormais ; une session de confiance présentée À
  CÔTÉ d'un jeton qui en nomme une autre ne glisse plus par ce
  rafraîchissement (elle glisse par le sien).
- `lastActivityAt` n'est plus réécrit à chaque rafraîchissement d'une session
  de confiance : il avance avec le glissement (au plus une fois par jour) et,
  pour le reste, par l'échantillonneur de la porte d'authentification
  (`session-activity.ts`, quart d'heure), qui nomme la même session par `sid`.
- Le repli « sans `sid` » est gardé par cohérence mais n'est plus atteignable :
  la fenêtre de transition des jetons hérités est close depuis le 2026-09-30
  (`LEGACY_SID_WINDOW_CLOSES_AT`).

### Conséquence de sécurité assumée

Une session de navigateur n'a plus de durée de vie MAXIMALE : tant qu'elle est
rafraîchie au moins une fois tous les 30 jours, elle vit. Un jeton volé et
activement rafraîchi aussi (voir « Reste ouvert »). Les bornes qui restent sont la révocation (session, « toutes
les autres », changement de mot de passe), le plafond de sessions par compte et
l'inactivité de la durée de la classe. Une durée de vie absolue, si le porteur
en veut une, est une décision produit distincte.

### Reste ouvert

- **Rotation de génération (voleur ACTIF).** La borne d'âge éteint un jeton
  dormant ; elle ne voit pas un voleur qui rafraîchit régulièrement : il tient
  toujours un jeton jeune, comme le propriétaire. Le détecter demande une
  génération par session, incrémentée à chaque rafraîchissement et portée par
  le jeton (réutilisation d'une génération dépassée ⇒ session révoquée), avec
  une tolérance pour les rafraîchissements concurrents d'un même client. Non
  fait dans ce lot. **Livré par #24001** (décision du même jour).
- **Plafond de sessions à mesurer.** Des sessions qui ne se ferment plus
  s'accumulent jusqu'à `MAX_SESSIONS_PER_USER` (10) : la fréquence à laquelle
  ce plafond évince une session encore utilisée n'est pas mesurée.
- **Durée de vie absolue** d'une session rafraîchie : décision produit distincte.
- **Lignes Android déjà ouvertes** : nées `desktop` sous `okhttp`, elles
  gardent la classe navigateur (elles glissent de 30 j) jusqu'à la prochaine
  connexion ; rien sur la ligne ne les distingue d'un client OkHttp quelconque.

### Preuve

`src/__tests__/unit/routes/auth/refresh-slides-named-session-23996.test.ts`
(par la route, lectures et écritures évaluées par `helpers/mongo-where`),
`src/__tests__/unit/services/session-class-android-native-23996.test.ts` (loi
de durée), `magic-link.test.ts` (témoin P7-3 repointé sur `updateMany`).
