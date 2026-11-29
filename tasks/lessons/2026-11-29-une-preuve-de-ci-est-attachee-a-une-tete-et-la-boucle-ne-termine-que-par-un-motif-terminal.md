## Une preuve de CI est attachée à une TÊTE — et sur une base qui bouge, la boucle ne termine que par un motif terminal

**Mesuré le 2026-11-29**, de la première PR à la fusion : **quatre heures**,
**quatre** `workflow_dispatch`, **trois** Verdict rouges dont **aucun** n'accusait
le code, et **trois** tours de conflit, tous les trois sur les deux mêmes
fichiers d'espace de noms partagé (l'entrée gelée du cliquet de taille, et
`tasks/lessons.md`). Le code, lui, était vert au premier jet.

Trois mécanismes se composent, et chacun est banal seul :

1. **la CI des PR est gelée**, donc chaque preuve est un dispatch manuel ;
2. **`dev` bouge toutes les vingt minutes** (autres sessions qui fusionnent) ;
3. **un run prouve une TÊTE**, pas une branche — refusionner `dev` change la
   tête, donc annule la preuve.

Ensemble, ils rendent inatteignable la condition « un run vert sur la tête
COURANTE » : à chaque fois que la preuve arrive, la tête a déjà changé.

### Ce qu'on ne peut pas faire, et je l'ai cru pouvoir

« Laisser le vieux run finir comme signal » n'est **pas une option**, et ce
n'est pas un arbitrage : c'est le workflow qui le dit.

```yaml
concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/dev' && github.ref != 'refs/heads/main' }}
```

Un dispatch sur la même branche **pré-empte** le run en vol. J'ai écrit
« je le laisse finir plutôt que de l'annuler » vingt minutes avant de constater
qu'il avait été tué à l'instant du dispatch suivant. **Un `push`, lui, n'annule
rien** — seul un dispatch partage le groupe de concurrence. La distinction se
lit dans le fichier, pas dans l'intuition.

### Ce que ça coûte à un lecteur humain

Un run annulé rend un **Verdict rouge**, parce que le verdict agrège « pas
vert » et qu'un `cancelled` n'est pas vert. Trois lignes rouges se sont donc
empilées sur la PR sans qu'aucune garde n'ait rien mesuré, et elles sont
indiscernables d'un échec pour qui ouvre la page. Le discriminant est gratuit —
le journal du job de verdict imprime le `result` de chaque prédécesseur — mais
il faut le poser, **une fois**, en commentaire, sinon la PR raconte le contraire
de la vérité.

### Le motif terminal

Il n'y en a qu'un, et c'est celui-ci :

> un run **vert sur une tête qui contenait `dev` au moment du dispatch**, puis
> la dernière `dev` refusionnée, **les gardes rejouées en local sur l'arbre
> fusionné**, et la fusion **immédiate** — sans attendre un run de plus.

Ce qui l'autorise n'est pas de la précipitation : c'est que la refusion ne change
que ce que le conflit a touché, et que les gardes locales le mesurent. Attendre
un run de plus n'achète rien, parce que le run suivant arrivera lui aussi sur une
tête périmée.

### Le corollaire qui coûte le plus cher

**Une PR ouverte est un engagement de TÊTE.** Chaque lot qu'on ajoute à une
branche dont la PR est ouverte annule la preuve en vol et paie une attente de
file entière. J'ai ajouté deux lots après l'ouverture — chacun pour une bonne
raison locale (la file des runners était longue, donc « autant grouper ») — et
chacun a coûté un dispatch, donc exactement ce que le groupage prétendait
économiser. **Une fois la PR ouverte, le lot suivant part d'une autre branche**,
ou attend la fusion.

Et les conflits ne venaient pas du code : les trois tours portaient sur un
**nombre gelé** et une **liste append-only**, deux espaces de noms que plusieurs
sessions écrivent au même endroit (#5102 : un identifiant qui ne s'alloue pas
collisionne). Sur ces deux fichiers, la résolution ne se devine pas — le nombre
se **remesure** sur l'arbre fusionné (recopier l'un des deux côtés annule le lot
de l'autre), et la liste se résout en **union**, jamais en choix.
