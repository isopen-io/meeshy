## Un port plus LARGE que son usage cache le double partiel au compilateur — et la cécité commence exactement à la quatrième méthode manquante

**Date** : 2026-12-06 · **Lot** : #22274 (cycle 241) · **Instruit par** : #22161 (ma propre issue, prémisse mesurée fausse), #21946, #22029, #6160

### Ce qui s'est passé

Le cycle 240 a livré #21946 (la fenêtre des budgets socket dans Redis) et, en
passant, cassé onze doubles de test. Il en a tiré une issue — #22161 — qui
prescrivait trois choses : convertir les onze doubles INJECTÉS à
`limiterInstanceDouble`, étendre le discriminant du cliquet de #22029 à la forme
« propriété `rateLimiter` dont la valeur est un objet littéral déclarant
`checkLimit` », et remettre l'inventaire à vide.

**Les trois sont inutiles, et la mesure qui le dit a pris dix minutes.**

Les dépendances que ces littéraux alimentent ne déclarent pas la classe :

```ts
// src/socketio/call-preview-events.ts:40 — et neuf autres, identiques
readonly rateLimiter: Pick<SocketRateLimiter, 'checkLimit'>;
```

`{ checkLimit: async () => true }` est donc **complet contre son contrat**. Il ne
réénumère pas une surface de sept méthodes : il satisfait exactement la surface
d'une méthode que la production a délibérément déclarée.

### Pourquoi, alors, onze doubles sont-ils tombés ?

Parce que le site qui est tombé n'avait pas de port narrow. Mesuré, il y en
avait **trois** dans toute la passerelle, et tous les trois ne consomment qu'UNE
méthode :

| site | type déclaré | ce qu'il utilise |
|---|---|---|
| `utils/socket-rate-limiter.ts:702` (paramètre de `checkSocketRateLimit`) | `SocketRateLimiter` | `spend` |
| `socketio/call-client-reports.ts:67` | `ReturnType<typeof getSocketRateLimiter>` | rien — il relaie |
| `socketio/call-media-toggle.ts:21` | `SocketRateLimiter` | rien — il relaie |

Et la largeur du port décide du **code d'erreur** que le compilateur rend à un
double partiel. Mesuré au `tsc`, sur un sondage isolé :

| méthodes manquantes | code | muselé par le gate A (#6160) |
|---|---|---|
| 1 | `TS2741` | non — **VU** |
| 2 ou 3 | `TS2739` | non — **VU** |
| **4 et plus** | **`TS2740`** | **OUI — MUET** |

`CODES_MUETS` vaut `{TS2322, TS2339, TS2345, TS2740}`, et ts-jest ne typecheque
plus rien depuis #10203 (`isolatedModules`). Le gate A est donc le SEUL
typecheck des fichiers de test, et il est aveugle exactement au-delà de trois
méthodes manquantes.

> **Un port qui déclare plus large que son usage convertit une erreur de
> COMPILATION en panne d'EXÉCUTION.** Contre `Pick<…, 'checkLimit'>`, faire
> passer un corps de `checkLimit` à `spend` EXIGE d'élargir le `Pick`, et chaque
> double rend alors `TS2741` — vu. Contre la classe entière, le même changement
> ne touche AUCUNE déclaration : zéro diagnostic, et le défaut sort au runtime.

Vérifié en situ, pas seulement en sondage : en élargissant un vrai port narrow
d'une méthode, `call-live-frame-events.test.ts` rend `TS2741` et le compte du
gate A passe de **76 à 78** — il rougit.

### La propriété est contre-intuitive, et c'est ce qui la rend chère

**La capacité du gate à voir un double partiel est INVERSEMENT proportionnelle à
la taille de la perte.** Un double qui rate une méthode est attrapé ; un double
qui en rate cinq passe. C'est l'exact inverse de l'intuition — on garde
spontanément les gros manquements et on tolère les petits — et c'est pourquoi
personne ne cherche la cécité du côté des ports les plus larges, qui sont
justement ceux où elle est totale.

Et la muselière n'est pas le défaut à retirer : #6160 l'a instruite, compter
`TS2740` ferait du gate A un cliquet sur 14 000+ diagnostics de mocks partiels
qui ne prédisent rien. **La réparation est la largeur du port.**

### Ce que je retiens, et ce que je m'applique

1. **Devant un double partiel qui a cassé, demander d'abord quelle LARGEUR son
   port déclarait.** « Ce double est incomplet » est une observation sur le
   harnais ; « ce port déclare plus que son usage » est la cause, elle est en
   production, et elle se répare une fois pour toutes les suites.
2. **Un `Pick<>` n'est pas de la cosmétique de typage : c'est l'instrument qui
   rend un harnais gardé par le compilateur.** Un port déclaré sur ce qu'il
   utilise force tout élargissement à traverser les déclarations, donc à
   paraître dans le diff et à faire rougir les doubles.
3. **`ReturnType<typeof uneFabrique>` est un port large qui ne RESSEMBLE pas à
   un port large.** Il ne nomme la classe nulle part — mon propre balayage s'y
   est trompé au premier rouge, sa borne de « nom nu » rejetant la seule forme
   qui a réellement cassé #21946, parce que `getSocketRateLimiter` CONTIENT
   `SocketRateLimiter` en sous-chaîne sans en être une référence.

### Un corollaire payé dans le même lot : ma mesure « dans les deux sens » portait sur une autre forme

Le gel de type livré ici a échoué au premier jet, et il a échoué en ajoutant
deux erreurs au gate A — exactement la propriété que le lot répare. J'avais
écrit `Pick<SocketRateLimiter, 'spend'>` ← `{ checkLimit }` et vérifié
l'instrument par un sondage isolé qui rendait `TS2741` sur l'assignation fautive
et `TS2578` sur l'assignation correcte : une vérification bidirectionnelle, et
juste.

Mais le sondage assignait `{ a }` à `Pick<Full, 'a' | 'b'>` — un `Pick` qui
CHEVAUCHE le double, donc `a` est connue, seule `b` manque, `TS2741` sur la
DÉCLARATION. Le site n'avait aucun chevauchement : `checkLimit` y est une
propriété EXCÉDENTAIRE, `TS2353`, posée sur la ligne de la PROPRIÉTÉ. La
directive couvre la ligne suivante, pas l'intérieur du littéral.

> **Un code d'erreur et sa POSITION dépendent de la forme exacte de
> l'assignation, pas de la famille à laquelle on la range** — et une directive
> de suppression est posée sur une LIGNE, donc une erreur qui change de ligne
> échappe à une garde restée en place. « Vérifié dans les deux sens » était
> vrai, d'une forme voisine.

Deux choses à en garder. La première : **une mesure a une portée, et une mesure
JUSTE sur une forme voisine est le pire des cas** — elle donne la confiance sans
la couverture, là où une mesure absente laisse au moins la question ouverte. La
seconde est l'instrument qui l'a attrapée : la suite complète rendait 7 suites
rouges pour 18 témoins quand le `CLAUDE.md` en documente 6 pour 17, et les six
documentées rejouées seules rendent exactement 17. **C'est l'écart d'UN qui a
nommé le coupable** — un compte écrit avec sa portée (« mesuré sur la suite
ENTIÈRE ») valait ici un diagnostic.

### Et la leçon qui vaut plus que le lot : j'ai écrit l'issue que je viens de réfuter

#22161 est de ma main, écrite au cycle 240, avec son relevé de onze sites, sa
table, sa citation du `CLAUDE.md` et sa section « ce que ce lot ne fait pas ».
Elle était soignée, et sa prémisse centrale — « le double réénumère la surface
d'une classe qui en a sept » — était fausse, parce que **je n'ai jamais ouvert la
déclaration de la dépendance.** J'ai relevé les quinze littéraux de test, lu ce
qu'ils contenaient, et déduit ce qu'ils devaient contenir de la classe que je
venais de modifier — au lieu du contrat qui les reçoit.

Le cycle 240 avait pourtant écrit, en tête de son propre journal, que « un
avertissement de périmètre est une AFFIRMATION, et il se périme comme un compte
ou un tri », après avoir mesuré fausses les deux clauses de l'issue qu'il
reprenait. **Il a vérifié l'issue d'un autre cycle et pas celle qu'il écrivait** :
une prémisse qu'on pose soi-même n'arrive jamais étiquetée « à vérifier ».

> Devant une issue héritée, la question est « cette prémisse tient-elle
> encore ? ». Devant une issue qu'on ÉCRIT, c'est la même question, et rien ne
> la pose. La seule parade est une commande : avant d'affirmer qu'un double est
> partiel, ouvrir le TYPE qui le reçoit — `grep` sur la propriété dans la
> production, pas sur le littéral dans les tests.

Corollaire de méthode, mesuré deux fois dans ce lot : **le relevé d'une issue
est une affirmation de PORTÉE autant que de contenu.** #22161 annonçait onze
sites ; j'en ai mesuré seize avec une regex d'une ligne. Les cinq de plus ne
changeaient rien à la conclusion — ils étaient tous narrow eux aussi — mais un
relevé faux de 45 % sur un périmètre qu'on cite comme exhaustif aurait suffi à
faire conclure « inventaire fermé » à qui l'aurait repris.

Enfin, l'instrument lui-même a enseigné quelque chose sur l'ordre des tests d'un
discriminant, et ce n'est pas la leçon de #22029 : celle-là dit de chercher le
DÉFAUT avant de reconnaître le conforme. Ici le piège était une **borne de
validité** placée avant un cas particulier — le test « cette ligne nomme-t-elle
la classe ? », parfaitement juste, rejetait `ReturnType<typeof
getSocketRateLimiter>` avant que le cas qui la reconnaît ne soit atteint. C'est
mon propre témoin de non-vacuité qui l'a attrapé, écrit avant la règle comme le
dépôt l'exige. **Une garde de validité n'est pas neutre dans l'ordre : elle
décide de ce que les cas suivants auront le droit de voir.**
