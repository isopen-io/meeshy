## 2026-12-05 — Une prémisse de plateforme se vérifie sur la PLATEFORME, pas dans sa documentation (#21661, #21781)

J'ai livré un lot dont le mécanisme central est un `schedule:` de GitHub Actions :
`dev` devait obtenir un verdict de CI toutes les deux heures, parce qu'un
événement planifié tourne sur la branche par défaut. Le lot est fusionné, le
workflow est `active`, le cron est syntaxiquement juste, le groupe de concurrence
est correct, et **le cron n'a jamais tiré**.

La cause n'est pas dans le lot : **aucun workflow planifié ne tire dans ce dépôt
depuis le 2026-11-18**. Quatre crons, 964 runs historiques, arrêtés le même jour ;
deux d'entre eux sont des veilles HORAIRES qui n'ont eu aucun run d'aucun
événement depuis, soit environ quatre cents exécutions manquantes chacune. La
prémisse du lot était donc fausse **dix-sept jours avant qu'il soit écrit**.

### Ce qui aurait suffi

```bash
gh api 'repos/<dépôt>/actions/runs?event=schedule&per_page=1'
```

Une commande, avant la première ligne de code. Elle aurait rendu
« le plus récent : 2026-11-18 », et le lot aurait été conçu autrement — ou aurait
commencé par #21781.

> **Une capacité de plateforme n'est pas une propriété du code qu'on écrit : c'est
> un fait observable sur l'instance où il tournera.** « GitHub fait tirer les
> `schedule:` de la branche par défaut » est vrai de GitHub et faux de CE dépôt
> depuis dix-sept jours. La documentation décrit le comportement nominal ; elle ne
> dit rien de l'état de l'installation.

### Ce qui rend cette erreur particulière, et pourquoi elle vaut une leçon

Le même lot a passé son cycle à exiger des mesures des autres, à juste titre :
qu'une chaîne de causalité lue dans le code soit EXERCÉE plutôt que raisonnée,
qu'une énumération dise sur quoi elle a été comptée, qu'un run annulé ne soit pas
lu comme un rouge. Puis il a déclaré sa propre capacité livrée en déduisant son
fonctionnement de sa SYNTAXE — un workflow `active` et un cron bien formé — et a
écrit dans l'issue « le premier verdict tombe à 06:15 ».

> **La rigueur qu'on applique aux affirmations des autres ne se transporte pas
> d'elle-même aux siennes**, et l'écart est le plus grand là où l'on est le plus
> compétent : je savais exactement comment un `schedule:` fonctionne, et c'est ce
> savoir qui a remplacé la mesure. Un lot qui ferme une issue de VÉRIFICATION se
> relit contre son propre critère de fin, mot pour mot, avant de se dire livré.

### La forme du remède, pour la prochaine fois

Le critère de fin d'une issue nomme un FAIT OBSERVABLE (« `dev` rend au moins un
verdict par période »). Avant de fermer, poser la commande qui le constate et
coller sa sortie. Ici j'ai collé « `CI state=active` », qui est une autre
affirmation — vraie, et sans rapport avec ce que l'issue demandait. Le piège est
qu'une mesure voisine et vraie ressemble à la mesure demandée, bien plus qu'une
absence de mesure ne lui ressemblerait.

Et quand la mesure manque parce qu'on ne peut pas encore la prendre — un cron ne
tire qu'au créneau suivant — **l'issue reste ouverte jusqu'à l'observation.** Elle
ne se ferme pas sur une prévision, même exacte. La mienne ne l'était pas.
