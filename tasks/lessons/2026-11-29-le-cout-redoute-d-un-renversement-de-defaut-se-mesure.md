## Le coût redouté d'un renversement de défaut est une AFFIRMATION, et il se mesure avant d'être payé

**Mesuré le 2026-11-29**, #20917, suite de #20906.

Le double partagé des audiences (`liveParticipantTable`) était **aveugle au
`select`** : il rendait la ligne entière quoi que la production ait projeté. Un
tel double ne couvre pas mal les projections manquantes — **il les certifie
absentes sans les regarder**, et c'est ce qui a laissé trois lectures d'audience
lire un lien de partage par un repli que leur `select` ne demandait pas.

Le lot qui a trouvé le défaut a ajouté le mode projetant **sans le rendre
défaut**, et a écrit sa raison dans l'issue de suivi : basculer les dix suites
qui montent ce double serait un travail de mesure (« chaque rouge est une
affirmation sur une colonne que son site de production ne demande pas »), à ne
pas mélanger à un lot de correction.

Le raisonnement est bon. Le coût était **nul** :

| mesure | résultat |
|---|---|
| défaut renversé, `src/socketio` + l'unique autre consommateur | **216 / 216 suites, 3 336 / 3 336 témoins** |
| rouges à classer | **0** |

Aucun harnais n'assertait sur une colonne que son site de production ne demande
pas. C'est une **propriété** du dépôt, pas une chance — et une propriété qu'on ne
pouvait pas connaître sans renverser le défaut pour voir. Une commande, dix
minutes.

> **Devant un report justifié par un coût de migration, demander ce que coûte la
> MESURE de ce coût.** Ici : une commande, contre un lot de délai — pendant
> lequel la classe de défaut est restée certifiée absente sans être regardée.
> Un coût de migration non mesuré est une estimation, et une estimation qui
> diffère une garde se comporte comme une décision.

### Ce qu'un mode devenu DÉFAUT engage

Un mode qu'on active explicitement n'engage que ses appelants. Un **défaut** est
une affirmation que tous les harnais héritent **sans la vérifier**. D'où le
témoin du double lui-même, qui n'existait pas tant que le mode était opt-in :

> **Un double qui prétend projeter et ne projette pas est PIRE que le double
> aveugle d'avant** — il rend la classe de défaut invisible *et* il la déclare
> couverte.

Et dans ce témoin, les cas qui **ne peuvent pas tomber** se reconnaissent et se
disent : sur six témoins, deux passaient déjà avant la bascule (aucun `select` ⇒
ligne entière ; opt-out explicite ⇒ ligne entière). Les nommer est ce qui
distingue un RED prouvé d'un RED supposé — ici *4 sur 6*, et savoir lesquels.

Détail : `tasks/realtime-sync-audit-2026-11-29-20917.md`.
