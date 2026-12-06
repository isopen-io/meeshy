## Un port de `SocketRateLimiter` déclare ce qu'il UTILISE (#22274)

**Date** : 2026-12-06 · **Statut** : en vigueur · **Cliquet** :
`src/__tests__/security/socket-limiter-wide-port-ratchet.test.ts` (inventaire VIDE)

### La décision

Toute déclaration de CONSOMMATION du limiteur socket — champ de dépendance,
paramètre de fonction — déclare `Pick<SocketRateLimiter, …>` sur les méthodes
qu'elle appelle, jamais la classe entière ni
`ReturnType<typeof getSocketRateLimiter>`.

Trois rôles tiennent légitimement la classe entière, et le cliquet les reconnaît
par leur FORME, pas par leur fichier : la **fabrique** (`getSocketRateLimiter():
SocketRateLimiter` — elle PRODUIT le singleton), le **porteur** du singleton
(`let rateLimiterInstance: SocketRateLimiter | null`), et l'**instanciation**
(`new SocketRateLimiter()`).

### Pourquoi : la largeur du port décide de ce que le compilateur peut dire

Ce n'est pas une préférence de style. La largeur du port déclaré décide du code
d'erreur rendu à un double partiel, et le seul typecheck des fichiers de test en
muselle quatre.

| méthodes manquantes au double | code | muselé par le gate A (#6160) |
|---|---|---|
| 1 | `TS2741` | non — **VU** |
| 2 ou 3 | `TS2739` | non — **VU** |
| 4 et plus | `TS2740` | **OUI — MUET** |

`CODES_MUETS` de `tsc-never-loaded-tests-ratchet.test.ts` vaut
`{TS2322, TS2339, TS2345, TS2740}` ; ts-jest ne typecheque plus rien depuis
#10203 (`isolatedModules`). Le gate A est donc aveugle exactement au-delà de
trois méthodes manquantes — et **la capacité à voir un double partiel est
inversement proportionnelle à la taille de la perte.**

C'est ce qui explique #21946 : en faisant passer `checkSocketRateLimit` de
`checkLimit` à `spend`, le lot n'a touché AUCUNE déclaration, parce que le
paramètre déclarait déjà les sept méthodes. Zéro diagnostic, onze doubles tombés
au runtime. Contre un port narrow, le même changement aurait exigé d'élargir le
`Pick`, et chaque double aurait rendu `TS2741` : mesuré en situ, le compte du
gate A passe de 76 à 78 et il rougit.

### Les trois sites narrowés par ce lot, et ce qu'ils utilisaient

| site | déclarait | utilise | déclare désormais |
|---|---|---|---|
| `utils/socket-rate-limiter.ts` (paramètre de `checkSocketRateLimit`) | `SocketRateLimiter` | `spend` | `Pick<SocketRateLimiter, 'spend'>` |
| `socketio/call-client-reports.ts` | `ReturnType<typeof getSocketRateLimiter>` | rien — relaie à `checkSocketRateLimit` (5 sites) | idem |
| `socketio/call-media-toggle.ts` | `SocketRateLimiter` | rien — relaie (1 site) | idem |

Les seize appelants de `checkSocketRateLimit` passent soit le singleton réel
(`CallEventsHandler.rateLimiter`, inféré), soit l'une de ces deux dépendances :
aucun ne passe un `Pick<…, 'checkLimit'>`, donc le narrowing ne referme aucune
porte. `call-media-toggle` n'a aucun double aujourd'hui — c'était un piège armé,
pas une panne.

### Ce que cette décision NE fait pas

- **Elle ne retire pas `TS2740` de la muselière.** #6160 l'a instruit : le
  compter ferait du gate A un cliquet sur 14 000+ diagnostics de mocks partiels
  qui ne prédisent aucune panne. La réparation est la largeur du port, pas la
  muselière.
- **Elle ne garde pas un double derrière un CAST.**
  `as unknown as CallClientReportDeps` annule le port quelle que soit sa
  largeur. `call-client-reports-capture-journal.test.ts` est dans ce cas ; il est
  déjà converti à `limiterInstanceDouble` par #21946. La classe « un cast d'objet
  de dépendances annule son port » reste ouverte, et n'est pas de ce lot.
- **Elle ne juge pas un champ sans ANNOTATION.**
  `private rateLimiter = getSocketRateLimiter()` (`CallEventsHandler`) tient le
  singleton par inférence : rien ne s'y injecte, aucune suite ne le double, et le
  balayage lit des déclarations plutôt que de deviner des inférences.
- **Elle ne convertit pas les quinze doubles injectés de #22161**, dont les
  dépendances déclarent déjà `Pick<SocketRateLimiter, 'checkLimit'>` : leur
  littéral est complet contre son contrat, et les remplacer par un double de sept
  méthodes aurait remplacé une narrowness délibérée par du bruit — plus, par
  construction, ce que le cycle 239 a mesuré d'un double complet (« il REMPLACE
  ce que la suite observait »). #22161 est fermée en doublon de prémisse.

### Preuve

`socket-limiter-wide-port-ratchet.test.ts` — écrit ROUGE sur la tête de `dev`
(les trois sites ci-dessus nommés par le balayage), vert après narrowing, avec sa
borne de non-vacuité avant la règle et un **gel de type** par `@ts-expect-error`
qui rougit dans les deux sens : l'erreur attendue disparaît ⇒ `TS2578`, que le
gate A ne muselle pas.
