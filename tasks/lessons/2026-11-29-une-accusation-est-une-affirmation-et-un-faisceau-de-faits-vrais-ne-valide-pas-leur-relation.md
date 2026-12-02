## Une ACCUSATION est une affirmation — et un faisceau de faits vrais ne valide pas la relation qu'on leur prête (2026-11-29, #21045)

**2026-11-29 · #21045 · `apps/web/src/components/focal-row.test.tsx`**

### Ce qui s'est passé

La CI d'une PR de **passerelle** a rendu **un** rouge sur 35 683, dans un témoin de
pastille de présence du **web** — un fichier que mon diff ne touchait pas.

J'ai ouvert une issue expliquant le rouge par une pollution d'état entre fichiers
de témoins, avec :

- le code exact du résolveur (`livePresenceOf(state, key, now) ?? presenceOf(participant, now)`,
  la carte vivante passant DEVANT la charge REST) ;
- les deux singletons de module qui l'alimentent (`presenceStore`, le viewer) ;
- le fichier qui écrit exactement les clés en cause (`presenceStore.getState().put('u-amina', …)`) ;
- le fait que ce fichier range les stores dans son **propre** `beforeEach`, donc
  protège lui et personne d'autre ;
- le fait que le fichier receveur n'a **aucun** `beforeEach` ;
- un tableau de quatre formes de réparation, par ordre de solidité.

**Chacun de ces six éléments est vrai.** J'ai vérifié chaque citation. Et la
conclusion était fausse, parce que la prémisse qui les relie ne l'était pas :

```
deux fichiers de sonde, l'un écrivant `presenceStore`, l'autre lisant
→ le second voit []
```

**`bun test` isole l'état de module par fichier.** Le mécanisme ne peut pas
exister dans ce harnais. Les deux reproductions que j'ai tentées ensuite — l'ordre
exact que j'accusais, puis une sonde écrivant les deux clés juste avant — sont
revenues **vertes**.

### La leçon

> **Un faisceau d'éléments vrais ne rend pas vraie la relation qu'on leur
> prête**, et plus les éléments sont nombreux et précis, plus la relation a l'air
> démontrée. Six citations exactes et un tableau de réparations ressemblent à une
> démonstration ; ce n'en est pas une tant que la PRÉMISSE qui les articule n'est
> pas mesurée.

C'est la forme symétrique de la leçon du même jour sur l'**exonération**
(#21006) : là une phrase disait « ce site n'a pas le défaut », ici elle disait
« ce site cause le défaut ». Les deux sont des affirmations, les deux portent sur
une relation, et les deux se vérifient par la mesure la moins chère disponible —
qui était, dans les deux cas, à une commande.

**L'asymétrie de coût qui rend l'accusation plus dangereuse** : une exonération
fait PASSER à côté d'un défaut ; une accusation envoie quelqu'un réparer ce qui
n'est pas cassé, avec un plan d'action détaillé et crédible. J'avais écrit le
remède avant d'avoir mesuré le mal.

### La règle

1. Avant de publier un mécanisme, nommer sa **prémisse** — la propriété de
   l'environnement sans laquelle il ne peut pas fonctionner — et la mesurer
   séparément. Ici : *« l'état de module est-il partagé entre fichiers ? »*
2. **Tenter la reproduction avant d'écrire la réparation.** Si l'ordre fautif est
   nommable, il est lançable : deux fichiers en argument suffisaient.
3. Devant un rouge qu'on ne reproduit pas, ce qui se publie est la LISTE DE CE
   QU'IL N'EST PAS, avec les mesures qui l'établissent — jamais une cause
   vraisemblable. « Je ne sais pas pourquoi » plus trois mesures vaut mieux
   qu'un mécanisme élégant et faux.
4. Et quand on s'est trompé en public, la rétractation reste **visible** : une
   issue qui dit vrai sur le principe et faux sur le chemin coûte plus cher
   qu'une issue absente, et récrire l'histoire en silence laisse le lecteur
   suivant refaire le même pas.
