## Un plafond interrogé AU FRANCHISSEMENT ne garde pas l'état qui suit le franchissement (2026-12-06, #22433)

`verbosity-socle.json` est appelé, dans son propre doc-comment, **« le plafond
des relèvements »**. Un plafond est une propriété d'ÉTAT : à tout instant, le
budget est dessous. Il était implémenté comme un prédicat de TRANSITION.

Le seul site du dépôt qui comparait un budget à son plafond était
`releveProblem`, et il n'était appelé que depuis `raisedProblems` :

```js
const raisedProblems = ({ name, budgets, budgetView, previousView, socle }) => {
  const problems = raised(name, budgetView, previousView);     // le budget monte-t-il vs la BASE ?
  const releve = budgets.releves?.[name];
  if (problems.length === 0 || releve === undefined) return problems;   // ← sortie avant tout contrôle de plafond
  const problem = releveProblem({ ... socleView: socle?.views[name] });  // le plafond, ici seulement
```

`check-verbosity.mjs` lit sa base en `origin/dev`. Sur une poussée VERS `dev`,
la base EST la tête : `raised()` ne rend rien, `raisedProblems` sort à la
première ligne, et **le plafond n'est jamais interrogé.** Un budget arrivé
au-dessus du sien — par une PR dont la CI est gelée, par une résolution de
conflit, par un commit direct sur la branche — n'est plus jamais refusé par
personne.

Mesuré sur la tête de `dev` du 2026-12-06, gate VERT :

| vue | budget | plafond | écart |
|---|---|---|---|
| `privacy` | 1796 mots | 1781 | **+15** |
| `terms` | 734 mots | 630 | **+104** |
| `login` | 48 au 1er écran | 47 | **+1** |

Le même gate, sur les mêmes fichiers, rend **2 refus** sur la transition et
**0** sur l'état qui en résulte :

```
PR raising them (base=old) problems: 2
  - privacy : le relèvement à 1796/70 dépasse le budget d’avant l’épure (1781/98)
  - terms  : le relèvement à 734/97 dépasse le budget d’avant l’épure (630/120)
dev push (base==head) problems: 0
```

### Ce que la forme coûte, et pourquoi elle est pire qu'un trou ordinaire

**Le franchissement est l'instant le PLUS court de la vie d'une violation.**
Un contrôle qui ne s'exerce qu'à cet instant a, pour fenêtre utile, la durée
d'un run — et pour angle mort, tout le reste du temps. Il protège l'instant où
quelqu'un regarde et abandonne celui où personne ne regarde.

Trois conséquences, toutes mesurées ici :

1. **Un seul run manqué devient définitif.** La CI des PR est gelée
   (`PR_CI_GEL`) : les deux refus de `privacy` et `terms` n'ont jamais été
   rendus, et une fois le commit sur `dev`, plus aucun run n'avait de raison de
   les rendre. Un contrôle d'état aurait rougi au run SUIVANT.
2. **La violation la plus ancienne est la plus invisible.** `login` (+1 au
   premier écran) dormait depuis #17584, dans aucun rapport, et n'a été trouvé
   qu'en posant la question à tout l'inventaire plutôt qu'aux deux vues
   nommées par l'issue. Son origine est un glissement arithmétique : l'entrée
   `releves` du BUDGET annonçait `50/48`, celle du PLAFOND `50/47`, pour un
   seul et même relèvement — deux fichiers qu'aucun contrôle ne confrontait.
3. **Le gate finira par accuser le mauvais lot.** Le prochain lot qui relèvera
   légitimement l'un des trois budgets recevra un rouge qui nomme SA ligne pour
   un excès qui le précède de plusieurs semaines. C'est la forme du cycle 242,
   où `entity-list.test.tsx` a été accusé à la place de l'annonceur, et celle
   du cycle 240, où l'issue désignait la mauvaise porte.

### La question à poser

Devant toute garde qui compare un état COURANT à une RÉFÉRENCE, ne pas demander
« refuse-t-elle le franchissement ? » mais **« que dit-elle de l'état qui suit
le franchissement, au run d'après, quand plus rien ne bouge ? »**. Si la réponse
est « rien », la garde n'est pas un plafond : c'est un péage, et on le contourne
en ne passant pas devant.

Le discriminant est syntaxique et se lit en une ligne : **la comparaison au
plafond est-elle à l'intérieur d'un `if` qui teste un CHANGEMENT ?** Ici elle
était à l'intérieur de deux (`raised()` non vide, puis `releve !== undefined`),
et le second ajoutait une seconde ironie — **une entrée `releves` absente
faisait SAUTER le contrôle de plafond**, de sorte qu'un budget sans
justification du tout était moins regardé qu'un budget justifié.

### Le correctif

Le plafond passe à `ceilingProblems`, appelé par `verbosityProblems` sans
condition de base, et en devient le site UNIQUE — `releveProblem` ne le
regarde plus, pour qu'un dépassement ne soit jamais rapporté deux fois. Une
vue postérieure à l'épure n'a pas de plafond connu : elle n'en reçoit pas.

Sept témoins, dont quatre rouges avant le correctif. Le témoin qui compte est
**« un budget au-dessus du plafond est refusé même quand la base ne change
pas »** : avec une base différente de la tête, le contrôle de transition et
l'invariant d'état rendent le même verdict, donc aucun témoin écrit sur cette
base-là ne peut tomber. C'est la leçon 261 (« un témoin de RANG s'écrit sur un
rang AUTRE que le premier ») appliquée à une garde de cliquet : **un témoin
d'invariant s'écrit sur l'état IMMOBILE, jamais sur la transition.**
