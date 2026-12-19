## Une mesure VIDE par manque de mémoire ressemble à un défaut du dépôt — et c'est une cinquième ligne du tableau des faux rouges (#20918)

Le `CLAUDE.md` racine tient un tableau des rouges locaux qui n'accusent pas le
lot : trois artefacts périmés (`packages/shared/dist` ×2, le client Prisma) et une
quatrième ligne qui n'est pas un artefact mais un BINAIRE système absent
(`heif-convert`, `avifenc`, `jpegtran`). Il y en a une cinquième, mesurée en
livrant #20918 : **la contention mémoire de mes propres passes parallèles.**

Le symptôme, tel qu'il se présente :

```
FAIL src/__tests__/tsc-never-loaded-tests-ratchet.test.ts
  ✕ la commande voit bien un corpus substantiel — sinon une mesure vide passerait au vert
    Expected: > 1000
    Received:   0
  ✓ ne dépasse jamais le plafond mesuré
```

Trois suites lourdes tournaient en parallèle (deux passes complètes de la
passerelle plus ce cliquet, chacune avec ses workers). Le noyau a tué un
processus par manque de mémoire ; le `tsc` que le cliquet lance en sous-processus
a rendu **zéro** ligne ; et la sonde de vivacité a correctement refusé de
conclure. Mémoire libérée, relancé seul : **2/2 verts, plafond compris.**

**Ce qui rend ce rouge dangereux n'est pas qu'il soit faux, c'est l'endroit où il
tombe.** Le cycle précédent (#20906) a eu un rouge RÉEL de ce même cliquet — un
`TS2554` dans un témoin que `ts-jest` ne compilait pas — à deux jobs de distance
de sa cause. Voir ce nom de fichier rougir une seconde fois invite à chercher le
même défaut dans son propre diff. **La mesure à faire d'abord est la plus
bête : y avait-il assez de mémoire ?**

Et le discriminant est gratuit, parce que le cliquet le porte lui-même : **ses
deux témoins disent des choses différentes, et lequel tombe tranche.**

| témoin qui tombe | ce que ça veut dire |
|---|---|
| « ne dépasse jamais le plafond mesuré » | une erreur de type RÉELLE est entrée — c'est le lot |
| « la commande voit bien un corpus substantiel » | la mesure est VIDE — l'instrument n'a pas tourné, le lot n'est pas en cause |

Ici seul le second est tombé, et le plafond est resté vert : le cliquet disait
« je n'ai rien mesuré », pas « tu as cassé quelque chose ». **Lire QUEL témoin
tombe avant de lire le nom du fichier.**

> **Une garde négative bien écrite ne rend pas un faux positif : elle rend un
> AVEU D'IGNORANCE, et c'est le lecteur qui le confond avec une accusation.** Le
> dépôt impose cette sonde partout (« une garde négative dont le balayage rend
> `[]` reste verte ») ; la contrepartie est qu'il faut savoir lire sa chute pour
> ce qu'elle est.

Ce qu'il faut faire : **ne pas lancer deux passes complètes de la passerelle en
parallèle** sur un conteneur de session (16 Go partagés, environ 3 100 suites par
passe). Borner les workers (`--maxWorkers=3`) quand une autre passe tourne, ou
sérialiser. Et devant tout rouge d'un cliquet qui lance un sous-processus,
vérifier d'abord `free -m` et la présence d'un tué par le noyau dans la sortie —
avant d'ouvrir son propre diff.
