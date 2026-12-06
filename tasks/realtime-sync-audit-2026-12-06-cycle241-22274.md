# Cycle 241 — Le port déclarait sept méthodes pour en consommer une, et c'est cette largeur qui a rendu #21946 invisible au compilateur (#22274)

**Date** : 2026-12-06 · **Branche** : `claude/exciting-planck-688e6f` ·
**Issue** : #22274 · **Ferme en doublon de prémisse** : #22161 ·
**Instruit par** : #21946 (le lot qui a cassé onze doubles), #22029 (le cliquet
aîné), #6160 (le seul typecheck des tests), #10203 (celui qui l'a rendu unique)

## Comment ce cycle a choisi son lot — et pourquoi il ne l'a pas fait

Cinquième fois de suite que la routine n'a pas eu à chercher : le cycle 240
désignait #22161 nommément, avec son relevé, sa table et son plan en trois
points. J'ai pris ce lot, et **la première mesure a fait tomber sa prémisse
centrale.**

#22161 affirmait que onze doubles de test injectés
(`rateLimiter: { checkLimit: async () => true }`) « réénumèrent la surface d'une
classe qui en a sept ». Une commande dit le contraire :

```
$ grep -rn "rateLimiter.*:" src --include=*.ts | grep -v __tests__ | grep SocketRateLimiter
src/socketio/call-preview-events.ts:40:  readonly rateLimiter: Pick<SocketRateLimiter, 'checkLimit'>;
… neuf autres déclarations identiques
```

**Le littéral est COMPLET contre son contrat.** La dépendance déclare un port
d'UNE méthode, délibérément ; le double en fournit une. Convertir ces sites à un
double de sept méthodes aurait remplacé une narrowness voulue par du bruit — et
ajouté le défaut que le cycle 239 a mesuré d'un double complet : « il REMPLACE ce
que la suite observait ».

Et le relevé était faux aussi sur sa PORTÉE : #22161 annonçait onze sites, une
regex d'une ligne en rend **seize**. Les cinq de plus étaient narrow comme les
autres, donc sans conséquence sur la conclusion — mais un relevé faux de 45 % sur
un périmètre cité comme exhaustif aurait suffi à faire écrire « inventaire
fermé » à qui l'aurait repris.

## Alors pourquoi onze doubles sont-ils tombés ?

Parce que le site qui est tombé n'avait pas de port narrow. Mesuré, il y en
avait **trois** dans toute la passerelle, et tous les trois déclaraient sept
méthodes pour en consommer une :

| site | déclarait | utilise réellement |
|---|---|---|
| `utils/socket-rate-limiter.ts:702` (paramètre de `checkSocketRateLimit`) | `SocketRateLimiter` | `spend`, et rien d'autre |
| `socketio/call-client-reports.ts:67` | `ReturnType<typeof getSocketRateLimiter>` | **rien** — il relaie à `checkSocketRateLimit` (5 sites) |
| `socketio/call-media-toggle.ts:21` | `SocketRateLimiter` | **rien** — il relaie (1 site) |

Le second est celui que #21946 a cassé.

## Le mécanisme, mesuré : la largeur du port décide du CODE d'erreur

Le seul typecheck des fichiers de test en muselle quatre, et l'un d'eux est
exactement celui qu'un port large produit.

| méthodes manquantes au double | code rendu | muselé par le gate A |
|---|---|---|
| 1 | `TS2741` | non — **VU** |
| 2 ou 3 | `TS2739` | non — **VU** |
| **4 et plus** | **`TS2740`** | **OUI — MUET** |

`CODES_MUETS` de `tsc-never-loaded-tests-ratchet.test.ts` vaut
`{TS2322, TS2339, TS2345, TS2740}` ; ts-jest ne typecheque plus rien depuis
#10203 (`isolatedModules`, la suite tombant de 584 s à 268 s). Le gate A est donc
le SEUL typecheck des tests, et sa cécité commence à la quatrième méthode
manquante.

> **Un port qui déclare plus large que son usage convertit une erreur de
> COMPILATION en panne d'EXÉCUTION.** Contre `Pick<…, 'checkLimit'>`, faire
> passer un corps à `spend` EXIGE d'élargir le `Pick`, et chaque double rend
> alors `TS2741` — vu. Contre la classe entière, le même changement ne touche
> AUCUNE déclaration : zéro diagnostic, onze doubles au tapis.

Deux mesures l'établissent, et elles sont de nature différente :

- **En sondage isolé** (un `tsc` sur quatre assignations) : la table ci-dessus,
  ligne par ligne.
- **En situ** : en élargissant d'UNE méthode un vrai port narrow
  (`call-live-frame-events.ts`), la suite reste **VERTE** — `isolatedModules` ne
  typechèque plus rien — et c'est le gate A qui parle, `TS2741` sur
  `call-live-frame-events.test.ts:55`, compte **76 → 78**. La propriété que
  #22161 voulait outiller par un balayage statique était donc déjà gardée, par
  le compilateur, partout où le port est narrow.

**Et la propriété est contre-intuitive, ce qui est le cœur du défaut** : la
capacité du gate à voir un double partiel est INVERSEMENT proportionnelle à la
taille de la perte. Un double qui rate une méthode est attrapé ; un double qui en
rate cinq passe. Personne ne cherche la cécité du côté des ports les plus larges,
qui sont justement ceux où elle est totale.

## Ce que le lot livre

1. **Les trois ports narrowés à `Pick<SocketRateLimiter, 'spend'>`** — ce qu'ils
   utilisent, mesuré. Les seize appelants de `checkSocketRateLimit` passent soit
   le singleton réel (`CallEventsHandler.rateLimiter`, inféré), soit l'une des
   deux dépendances : aucun ne passe un `Pick<…, 'checkLimit'>`, donc le
   narrowing ne referme aucune porte.
2. **Le cliquet `socket-limiter-wide-port-ratchet.test.ts`**, à inventaire VIDE,
   écrit ROUGE sur la tête de `dev` (il nommait les trois sites) et vert après.
   Son discriminant porte sur la PRODUCTION — un type déclaré — là où #22161
   cherchait la forme d'un littéral de test, qui n'est pas décidable.
3. **Un gel de TYPE** par `@ts-expect-error`, vérifié dans les deux sens : un
   double à une méthode contre `Pick<…, 'spend'>` EST une erreur (pas de
   `TS2578`), et un double correct en rend une (`TS2578` paraît). C'est le seul
   témoin du fichier qui s'exécute chez le compilateur, et il faut qu'il y soit :
   `isolatedModules` rend un `expect()` d'exécution incapable de dire quoi que ce
   soit d'une assignation.
4. **La décision écrite** —
   `decisions/2026-12-06-un-port-du-limiteur-declare-ce-qu-il-utilise-22274.md`.

## Trois choses apprises en posant l'instrument

- **Une sous-chaîne n'est pas une référence de type.** Le premier rouge du
  balayage classait la FABRIQUE elle-même en port large :
  `getSocketRateLimiter` CONTIENT `SocketRateLimiter`. D'où une borne de « nom
  nu » par lookbehind d'identifiant.
- **Une garde de validité n'est pas neutre dans l'ORDRE.** Cette même borne,
  posée en tête, rejetait `ReturnType<typeof getSocketRateLimiter>` — la seule
  forme qui a réellement cassé #21946 — avant que le cas qui la reconnaît ne soit
  atteint. Ce n'est pas la leçon de #22029 (« chercher le défaut avant de
  reconnaître le conforme ») : c'est son voisin, une précondition juste qui
  décide de ce que les cas suivants auront le droit de voir. Attrapé par le
  témoin de non-vacuité, écrit avant la règle comme le dépôt l'exige.
- **Le discriminant est SOUSTRACTIF, et un témoin le gèle** : on retire de la
  ligne chaque forme légitime, puis on regarde si le nom survit. Une ligne qui
  porte un `Pick<>` ET un port large rend donc `port-large` — sans quoi le
  cliquet se contournerait en mettant les deux sur la même ligne, exactement
  l'échappatoire que #22029 avait trouvée par mutation.

## Et le gel de type a échoué d'abord — sur une mesure que j'avais faite « dans les deux sens »

Le premier jet du gel écrivait `Pick<SocketRateLimiter, 'spend'>` ←
`{ checkLimit }`, et j'avais vérifié l'instrument par un sondage isolé qui
rendait bien `TS2741` sur l'assignation fautive et `TS2578` sur l'assignation
correcte. **Mesuré dans le projet, il ajoutait DEUX erreurs au gate A** — 76 →
78, et c'était le septième rouge de la suite complète :

```
socket-limiter-wide-port-ratchet.test.ts(69,1): error TS2578: Unused '@ts-expect-error' directive.
socket-limiter-wide-port-ratchet.test.ts(71,3): error TS2353: Object literal may only specify
  known properties, and 'checkLimit' does not exist in type 'Pick<SocketRateLimiter, "spend">'.
```

La cause est une différence de FORME entre le sondage et le site. Le sondage
assignait `{ a }` à `Pick<Full, 'a' | 'b'>` — un `Pick` qui CHEVAUCHE le double,
donc `a` est une propriété connue, seule `b` manque, et le diagnostic est
`TS2741` posé sur la **déclaration**. Le site écrivait `{ checkLimit }` à
`Pick<…, 'spend'>` — aucun chevauchement, donc `checkLimit` est une propriété
**excédentaire** : `TS2353`, posée sur la ligne de la **propriété**. La
directive, elle, n'avait pas bougé : elle couvre la ligne suivante, pas
l'intérieur du littéral.

> **Un code d'erreur et sa POSITION dépendent de la forme exacte de
> l'assignation, pas de la famille à laquelle on la range.** Et une directive de
> suppression est posée sur une LIGNE : une erreur qui change de ligne échappe à
> une garde qui, elle, est restée en place. « Vérifié dans les deux sens » était
> vrai — d'une forme voisine.

C'est la règle du dépôt sur la PORTÉE d'une mesure (« un compte est une
affirmation, et sa portée en est une aussi »), rencontrée là où elle est le plus
facile à manquer : j'avais une mesure, elle était juste, et elle ne portait pas
sur ce que j'écrivais. La réparation modélise désormais le scénario RÉEL — un
port narrow élargi d'une méthode, contre un double qui satisfaisait l'ancien —
donc le `Pick` chevauche, le code est `TS2741`, et la déclaration tient sur UNE
ligne pour qu'aucun diagnostic ne puisse atterrir hors de la portée de la
directive. Remesuré : **76, et zéro erreur imputable à mes deux fichiers.**

Le discriminant qui a permis de le trancher vaut d'être noté. La suite complète
rendait **7 suites rouges pour 18 témoins**, là où le `CLAUDE.md` en documente
**6 pour 17** (les binaires `heif-convert` / `avifenc` / `jpegtran`, absents du
conteneur). Les six documentées, rejouées seules, rendent exactement 17.
**C'est l'écart d'UN qui a nommé le coupable** — sans le compte écrit dans le
`CLAUDE.md`, et sans sa PORTÉE (« mesuré sur la suite ENTIÈRE »), le septième
rouge se serait fondu dans « les rouges connus du conteneur ». Le cycle 240
avait remesuré ce compte de « trois suites, 4 rouges » à « six suites, 17 » en
disant pourquoi ; c'est ce qui l'a rendu utilisable ici.

## Ce que ce lot ne fait PAS

- **Il ne retire pas `TS2740` de la muselière.** #6160 l'a instruit : le compter
  ferait du gate A un cliquet sur 14 000+ diagnostics de mocks partiels qui ne
  prédisent rien. La réparation est la largeur du port.
- **Il ne garde pas un double derrière un CAST.**
  `as unknown as CallClientReportDeps` annule le port quelle que soit sa largeur ;
  `call-client-reports-capture-journal.test.ts` est dans ce cas, et c'est
  précisément lui qui est tombé. Il est déjà converti par #21946. La classe reste
  ouverte — voir les suivis.
- **Il ne convertit pas les quinze doubles injectés**, et #22161 est fermée avec
  la mesure plutôt que livrée.

## La leçon la plus chère du cycle : j'ai écrit l'issue que je viens de réfuter

#22161 est de ma main, écrite au cycle 240. Le cycle 240 avait ouvert son journal
en mesurant fausses les DEUX clauses de l'avertissement de #21946, et en avait
tiré la bonne règle : « un avertissement de périmètre est une AFFIRMATION, et il
se périme comme un compte ou un tri ». Puis il a écrit #22161 **sans jamais
ouvrir la déclaration de la dépendance** : il a relevé les littéraux de test, lu
ce qu'ils contenaient, et déduit ce qu'ils devaient contenir de la CLASSE qu'il
venait de modifier, au lieu du CONTRAT qui les reçoit.

> Devant une issue héritée, la question « cette prémisse tient-elle encore ? »
> arrive d'elle-même. Devant une issue qu'on ÉCRIT, c'est la même question, et
> **rien ne la pose** — une prémisse qu'on pose soi-même n'arrive jamais
> étiquetée « à vérifier ». La seule parade est une commande, pas une intention :
> avant d'affirmer qu'un double est partiel, ouvrir le TYPE qui le reçoit.

Détail :
`tasks/lessons/2026-12-06-un-port-plus-large-que-son-usage-cache-le-double-partiel-au-compilateur.md`.

## Suivis ouverts

- **Un CAST d'objet de dépendances annule son port** (écrit ici, sans issue pour
  l'instant) : `as unknown as XDeps` rend la largeur du port sans effet, et c'est
  la seule forme que ce lot ne couvre pas. À chiffrer avant d'en faire une issue —
  le motif est fréquent dans la passerelle et toutes ses occurrences ne portent
  pas un double de garde.
- **#22130** — les 118 doubles partiels des quatre autres modules de constantes
  pures (hérité des cycles 239-240, intact).
- **#21984** — la garde structurelle de la pollution inter-fichiers de
  `Tests · web` (intacte ; son correctif ponctuel est sur `dev` par #22147).
- **Suivi de l'audit de #21946, point S6** : l'alignement de la fenêtre sur
  l'époque corrèle la frontière de TOUS les sujets de la flotte, ce que la
  décision ne traite pas. À instruire le jour où l'on déploie N > 1.
- **Le cliquet du double ne juge pas les SIGNATURES** (cycle 240) : il dérive les
  NOMS de la surface de la classe, donc une méthode rendue `async` en production
  et restée synchrone dans un double le laisse vert. **Ce lot en éclaire la
  raison** : ce que le balayage ne peut pas voir, c'est au compilateur de le
  dire — et il ne le peut que si le port est narrow. Les deux instruments sont
  complémentaires, et le second est le moins cher.
- **La divergence de clé** entre `ReactionHandler` (`userId` résolu) et
  `AttachmentReactionHandler` (`userIdOrToken`) : antérieure, intacte.
- **`LOCATION_LIVE_STOP` est idempotent sans le savoir** (cycle 238) : inchangé.
- **#22060**, **#21993**, **#21661**, **#21625 point 2**, **#21683** — hérités
  des cycles 232-240, intacts.
