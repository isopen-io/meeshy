## Un doc-comment qui énonce un fait de plateforme est une AFFIRMATION, et elle se mesure avant d'être poussée (2026-12-05, #21721, cycle 234)

### Ce que j'ai écrit, et qui était faux

Premier commit du lot, dans un helper de `src/test-support/` destiné à être
appelé par des dizaines de fichiers de témoins :

```ts
/**
 * Pose la MÊME valeur sur plusieurs cibles — `window.requestAnimationFrame` et
 * `globalThis.requestAnimationFrame` sont deux propriétés distinctes sous
 * `bun test`, et un témoin qui n'en pose qu'une laisse l'autre native.
 */
export const stubGlobalOn = …
```

Mesuré vingt minutes plus tard, pour une autre raison :

```
window === globalThis : true
self   === globalThis : true
window.rAF voit le marqueur posé sur globalThis.rAF : true
```

**C'est UN objet.** La phrase que le helper enseignait était fausse, et sa
conséquence pratique l'était aussi : elle recommandait d'écrire deux lignes dont
la seconde est la première.

### Pourquoi cette erreur-là coûte plus qu'une autre

Je n'ai pas écrit un faux dans un calcul — ç'aurait rougi. J'ai écrit un faux
dans un **doc-comment d'un module partagé**, c'est-à-dire à l'endroit exact où
les auteurs suivants vont chercher la règle au lieu de la mesurer. Rien ne
rougit jamais : le témoin qui écrit les deux lignes passe, et il passe POUR UNE
RAISON FAUSSE. C'est la forme exacte des défauts que les cycles 121 à 126 ont
poursuivis dans le Prisme — une déclaration qui ne gouverne rien, qu'on croit
sur sa signature.

Et le dépôt avait déjà la règle, écrite pour le cliquet des prototypes :
« **l'appartenance est MESURÉE, jamais déclarée** » (`#21718`). Je l'ai
respectée dans le SCRIPT que j'écrivais — qui n'affirme rien sans sonder
happy-dom — et je l'ai violée dans le COMMENTAIRE d'à côté, douze lignes plus
haut, dans le même lot. La règle était sous mes yeux appliquée à un artefact et
pas à l'autre.

### La règle

> **Avant de pousser une phrase qui énonce un comportement de la plateforme —
> identité de deux objets, appartenance d'une propriété, ordre d'exécution,
> ce qu'un runner partage entre deux fichiers —, la mesurer.** Trois lignes de
> `node -e` suffisent presque toujours, et c'est moins long que de l'écrire.
> Un doc-comment est une interface : il engage les appelants, et un faux y
> survit à tous les témoins verts.

Corollaire de forme, et c'est lui qui généralise : **la discipline qu'un lot
applique à son instrument, il doit l'appliquer à sa prose.** Un script qui
mesure et un commentaire qui devine, dans le même commit, ne sont pas deux
niveaux de rigueur — c'est une seule affirmation dont la moitié n'est pas
gardée.

### Ce qui a attrapé l'erreur, et ce qui ne l'aurait pas attrapée

Ce ne sont ni les témoins (9/9 verts avec la phrase fausse), ni `tsc`, ni la
relecture du diff. C'est d'avoir dû décider, pour le cliquet, si
`globalThis.requestAnimationFrame = original` rend bien
`window.requestAnimationFrame` — une question de VERDICT, qui force une mesure.
Le faux positif sur `scene-player-stall.test.tsx` a posé la question ; sans ce
fichier, la phrase serait encore dans `dev`.

> **Un fait non mesuré ne se découvre pas en relisant : il se découvre quand
> quelque chose doit TRANCHER dessus.** D'où l'intérêt de se demander, devant
> toute phrase de ce genre : « qu'est-ce qui, dans ce lot, échouerait si elle
> était fausse ? » Si la réponse est « rien », elle n'est pas gardée, et elle
> doit être mesurée à la main.

### Deux défauts du même cycle, trouvés par la méthode d'#21718

Cycle 233 énonçait : les faux négatifs se cherchent en MUTANT le cliquet, les
faux positifs en OUVRANT ce qu'il accuse. Appliqué tel quel, le second a rendu
deux défauts dans le cliquet neuf :

| fichier accusé | verdict rendu | la vérité |
|---|---|---|
| `scene-player-stall.test.tsx` | `non-rendu` ×2 | il REND, par `window.rAF` — faux positif (l'identité ci-dessus) |
| `ephemeral-combustion.test.tsx` | `non-rendu` ×2 | un seul `absence-ignoree` : l'original est gardé dans un CHAMP (`held.matchMedia ??= …`), pas dans un nom |

Et la mutation a rendu le troisième, qui n'est ni un faux positif ni un faux
négatif mais une **incohérence d'unité** : `absence-ignoree` se comptait par
CLÉ, `non-rendu` par LIGNE. Une pose de plus sur une clé déjà signalée était
donc invisible. Le cliquet compte désormais des **fuites** — une par clé laissée
posée — parce que c'est l'unité qui se répare d'un seul `rendre`.

> **L'unité de compte d'un cliquet est une décision de conception, pas un détail
> d'implémentation.** Deux règles du même script qui comptent dans deux unités
> rendent un total qui ne veut rien dire, et c'est le total que le plafond gèle.

### Et le plus cher de ce cycle : les deux erreurs de procédure étaient DÉJÀ dans l'index

Ce fichier a été refusé par la CI à sa première poussée, parce qu'il naissait avec
un titre `#` et neuf sous-titres `## ` au lieu d'une première ligne `## ` et d'un
seul titre de ce niveau. La carte `tasks/lessons.md` portait déjà l'entrée :

> **Un fichier de journal neuf doit naître à la forme que son cliquet exige.**
> […] Les sous-sections s'écrivent en `### `, et le lien dans la carte fait
> partie du lot (cycle 230, #21498)

Et la même carte portait déjà celle de l'autre erreur du jour — avoir dispatché
la CI autour d'une poussée, ce qui a annulé un run et produit un faux rouge
`Verdict CI` sur une tête périmée :

> **Un verdict agrégé en `if: always()` ne distingue pas « n'a pas réussi » de
> « n'a pas eu lieu ».** […] Règles : pousser tout puis dispatcher UNE fois
> (cycle 230, #21538)

**Les deux erreurs de ce cycle qui ont coûté du temps étaient écrites, par le
même cycle 230, et je ne les avais pas lues.** Le `CLAUDE.md` le demande
pourtant en propres termes — « au démarrage d'une session, grep `tasks/lessons/`
pour son domaine (`ls tasks/lessons | grep <mot>`), jamais tout lire ». J'ai lu
le journal du cycle PRÉCÉDENT (233), ce qui donne l'état du chantier, et sauté
l'index des leçons, qui donne les pièges du MÉTIER.

> **Reprendre une routine, ce sont DEUX lectures et pas une** : le dernier
> journal dit *où en est le travail*, l'index des leçons dit *comment on se
> trompe ici*. Le premier se lit en entier, le second se grep — et les mots à
> grep sont ceux des artefacts qu'on va produire, pas ceux du sujet : ici
> `journal`, `cliquet`, `dispatch`, `CI`, et non `prototype` ou `global`. Les
> deux entrées manquées se trouvaient par `ls tasks/lessons | grep -E
> "journal|verdict"`, en une commande, avant d'écrire la première ligne.

Noté aussi, parce que c'est le mécanisme et non l'inattention : **une garde de
FORME de journal ne tourne dans aucune suite qu'on rejoue en développant.** Elle
vit dans la voie de parité de la passerelle. En local j'avais la suite entière
du web verte, deux fois, sous deux runners — et rien de tout cela ne lit
`tasks/lessons/`. Un document ne ressemble pas à quelque chose qui peut rougir,
ce qui est exactement ce que le cycle 230 avait déjà écrit.
