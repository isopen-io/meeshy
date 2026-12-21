## Un balayage négatif ne signale jamais un site de MOINS (2026-12-14, #23894)

Un cliquet d'inventaire tombe quand il trouve **un site en trop**. Il ne tombe
jamais quand il en trouve **un en moins** : un site absent du relevé est
indiscernable d'un site conforme, et son vert a exactement la forme d'une absence
de défaut.

Quatre défauts de l'instrument de #23894 ont été trouvés en l'écrivant, et
**trois des quatre amputaient le relevé** :

| défaut | mécanisme | coût |
|---|---|---|
| expression régulière **globale** réutilisée d'un fichier à l'autre | `lastIndex` survit au changement de chaîne | le début de chaque fichier après le premier ; relevé dépendant de `readdirSync` |
| flèche `=>` comptée comme chevron fermant | profondeur sous zéro ⇒ les virgules cessent d'être de premier niveau | arité fausse ⇒ **site exclu** (2 sites déclarants) |
| comparaison `size > 0` comptée de même | idem | idem (2 sites, dont le plus gros du relevé) |
| corps d'une déclaration de type non borné au `;` | un alias d'une ligne emprunte l'accolade du type SUIVANT | polarité inverse : 2 faux noms d'entrée, 195 faux sites |

Le quatrième est le seul qui se soit signalé tout seul — parce qu'il rend du
BRUIT. Les trois premiers se taisent.

**Un témoin de portée ne suffit pas s'il ne garde que la DÉCOUVERTE.** Un
plancher sur « combien de fichiers, combien de sites le balayage voit-il ? »
tombe quand l'instrument cesse de trouver quoi que ce soit. Il ne tombe pas
quand il cesse de reconnaître la **propriété** qu'il mesure : un balayage qui
trouve ses vingt sites et n'y reconnaît plus une seule déclaration rend un
inventaire de dette maximal — un rouge qui accuse le dépôt au lieu de
l'instrument. D'où un plancher de plus, sur les sites **CONFORMES** :

```ts
expect(reach.sites).toBeGreaterThanOrEqual(12);
expect(reach.declaring).toBeGreaterThanOrEqual(10);   // celui qui manquait
```

Et, à l'écriture d'un balayage textuel, trois questions qui attrapent les trois
amputations : **chaque expression régulière globale est-elle remise à zéro à
chaque chaîne** (ou construite dans la boucle, la forme qui ne peut pas se
tromper) ? **chaque délimiteur compté l'est-il TOUJOURS** — `<` et `>` sont des
chevrons dans `Pick<A, B>`, des opérateurs dans `size > 0` et la moitié d'une
flèche dans `=>`, le discriminant étant l'ESPACE, qui s'écrit ? **chaque
recherche de bloc est-elle BORNÉE**, un `indexOf('{')` sans borne trouvant
l'accolade de quelqu'un d'autre ?

C'est la leçon #21126 (« une suite sautée est VERTE ») portée d'une suite à un
BALAYAGE : le silence a la forme d'une autorisation, à tous les étages. Et c'est
la polarité de la règle du cycle 84 lue à l'envers — là-bas une panne tenait une
porte fermée, ici un instrument amputé tient un inventaire propre.
