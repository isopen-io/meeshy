## 2026-12-13 — Un brouillon n'est pas un verrou : chaque commit poussé sur une branche à PR doit pouvoir fusionner SEUL (#23639, #23781)

La leçon du 2026-11-12 prescrit d'ouvrir toute PR vers `dev` en brouillon tant
que la CI des PR est gelée, et de ne sortir du brouillon qu'une fois les preuves
lues. Elle suppose, sans le dire, que **le drapeau de brouillon est sous le
contrôle de la session qui l'a posé.** Mesuré deux fois dans la même journée :
il ne l'est pas.

### Ce qui s'est passé

| PR | ouverte | sortie du brouillon | fusionnée | à quel commit |
|---|---|---|---|---|
| #23743 (#23700) | brouillon posé à 12:07 | **12:14:15** | après le verdict complet | la tête, par chance |
| #23776 (#23639) | ouverte avec `draft: true` | **17:24:34** | **17:25:41** — 67 s plus tard | `5cb9ac0b3`, **deuxième commit sur quatre** |
| #23788 (#23781) | ouverte avec `draft: true` | **18:14:49** | **18:15:06** — 19 s plus tard | la tête, tranche COMPLÈTE — mais **neuf jobs tournaient encore** |

Les deux heures de la seconde ligne viennent des événements
`pull_request.ready_for_review` et `pull_request.closed` reçus par cette session.
Elles portent un acteur, **que le relais marque explicitement non fiable**
(`untrusted-keys="actor,attributed_actor"`) : la leçon ne nomme donc personne, et
elle n'en a pas besoin — ce qui compte n'est pas QUI lève le brouillon, mais que
**n'importe qui le puisse**, et que la fusion suive en une minute.

La seconde a coûté le cycle. `5cb9ac0b3` ne portait que le VOCABULAIRE —
`mentionsResolutionField`, sa décision, ses sept témoins. Les trois commits qui
lui donnent un effet (l'accusé socket, l'accusé REST, le lecteur web) n'étaient
pas poussés. La fusion a donc livré sur `dev` **un mot que personne ne
prononce** : le champ existe, aucun accusé ne le pose, aucun client ne le lit,
et l'auteur d'une édition continue de croire son `@Alice` parti.

Pire, elle a **fermé #23639**, dont le critère de fin était « au moins un client
l'honore ». Un tableau de pilotage affirmait la feature livrée au moment précis
où elle ne l'était pas — et c'est le défaut du cycle 122 (« un correctif dont la
valeur n'atteint aucun lecteur n'a corrigé personne »), reproduit non par un
oubli de conception mais par la **mécanique de fusion**.

### Pourquoi ce n'est pas la leçon du 2026-11-12

Celle-là dit *pousse le brouillon, ouvre la PR en brouillon, sors-en quand la
preuve est lue*. Elle a été SUIVIE ici. Ce qui a manqué est une prémisse qu'elle
ne nomme pas : **un brouillon est une intention, pas un verrou.** N'importe quel
acteur — une personne, une automatisation, une règle de dépôt — peut le lever,
et la fusion automatique suit dans la seconde. La session ne voit rien : elle
continue d'empiler des commits sur une branche dont la PR est déjà close.

Et cette prémisse entre en TENSION avec la doctrine de la branche poussée tôt
(#5243), qui demande un squelette poussé dans les quinze minutes pour réserver
le lot. Les deux sont justes ; leur composition ne l'est pas. Pousser un
squelette réserve le lot ET offre ce squelette à la fusion.

### La règle

1. **Tout commit poussé sur une branche qui porte une PR ouverte doit pouvoir
   fusionner SEUL sans mentir.** Concrètement : il ne ferme aucune issue dont il
   ne tient pas le critère de fin, et ce qu'il livre est vrai isolément (un
   vocabulaire sans appelant est un ajout inerte — acceptable ; un vocabulaire
   qui ferme l'issue de la feature — non).
2. **La réservation du lot et la PR sont deux gestes, à ne pas fondre.** Pousser
   la branche réserve (#5243, `lot-libre.mjs`). **N'ouvrir la PR qu'une fois la
   tranche complète** — c'est l'ouverture, pas la poussée, qui expose à la
   fusion.
2 bis. **La PREUVE se lit avant d'ouvrir la PR, pas entre l'ouverture et la sortie
   du brouillon.** C'est ce que la troisième ligne du tableau a mesuré, et c'est
   la correction la plus coûteuse à cette leçon : l'étape 2 de la leçon du
   2026-11-12 — *ouvrir en brouillon, lancer `ci.yml` à la main, LIRE la preuve,
   puis sortir du brouillon* — suppose que la session tient la main entre la
   deuxième et la troisième. #23788 a été fusionnée avec **neuf jobs en cours**,
   dont celui qui a trouvé une régression de ce lot même. La séquence qui tient
   est donc : pousser · lancer `ci.yml` sur la tête · **lire le verdict** ·
   ouvrir la PR. Ouvrir avant d'avoir lu, c'est parier que personne ne lèvera le
   brouillon avant la fin du run — un pari perdu une fois sur deux ici.
3. **Ne jamais écrire `Closes #n` ni laisser le titre d'une PR porter `(#n)`
   avant que la tranche ne tienne son critère de fin.** Le titre suffit à fermer
   l'issue.
4. **Avant de reprendre le travail sur une branche, relire `merged`,
   `merged_at` et `merge_commit_sha` de sa PR** — pas seulement avant d'écrire
   « fusionné » (règle 4 du 2026-11-12), mais avant chaque reprise. Une PR
   fusionnée pendant qu'on écrivait est indiscernable d'une PR ouverte, du point
   de vue de l'arbre local.
5. **Quand la fusion a fermé une issue sur une tranche incomplète : ne pas
   rouvrir l'issue, en ouvrir une NEUVE nommée par le reste**, et dire dans son
   contexte à quel commit la précédente a fermé. Rouvrir effacerait la trace de
   ce qui EST sur `dev` ; une issue neuve la garde (#23781).

### Ce que ça change au relevé de terrain

`lot-libre.mjs` réserve **par PR ouverte**. Une branche poussée sans PR est donc
invisible aux autres sessions — c'est le prix de la règle 2, et il est connu :
la doctrine #5243 arbitre déjà qu'un lot arrêté avant sa première écriture ne
coûte que de la lecture. Entre « une autre session double mon lot » et « ma
feature est déclarée livrée alors qu'elle est inerte sur `dev` », le second coûte
plus cher, parce qu'il ne laisse aucune trace rouge.
