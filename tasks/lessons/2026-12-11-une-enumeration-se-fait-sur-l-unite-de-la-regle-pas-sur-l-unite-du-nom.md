## Une énumération se fait sur l'unité de la RÈGLE, pas sur l'unité du NOM (cycle 246, #23402)

**Mesuré le 2026-12-11, cycle 246 (#23402).** Le lot fermait une instance de la
classe « un budget débité au-dessus d'une garde d'idempotence » (#21945, #22036),
et il a écrit, dans le doc-comment du port qu'il élargissait, un tableau de deux
lignes :

```
| MESSAGE_CAPTURE (la déclaration)       | spend + giveBack | débité AVANT la garde, à RENDRE |
| MESSAGE_CAPTURE_NOTICES_HOURLY         | checkLimit       | déjà vérifié APRÈS la garde :
|   (les avis écrits)                    |                  | il n'a rien à rendre            |
```

La seconde ligne est **vraie de `noticeOne` et fausse de `tallyOnExistingNotice`**,
l'autre site qui débite le même budget — celui-là AVANT sa garde de no-op, et
atteint par le MÊME rejeu, pour un seau de **30 par HEURE**. Mesuré : une capture
et cinq rejeux brûlaient **6 des 30 jetons de l'heure**, et l'avis de capture
cessait de s'écrire — la seule chose qui apprend à la victime que son contenu
éphémère a été capturé.

C'est la leçon 261 (*une énumération porte DEUX affirmations*) **commise dans le
lot qui l'invoquait à l'appui de sa propre existence**, et deux cycles après que
le dépôt l'ait écrite une fois de plus.

### La cause n'est pas l'inattention — c'est l'unité choisie

Le tableau était titré « les DEUX budgets de ce fichier ». Deux budgets : vrai.
Mais **la règle ne porte pas sur des budgets, elle porte sur des SITES DE
DÉBIT** — « ce débit est-il au-dessus d'une garde qui rend l'écriture
inutile ? ». Deux budgets, **trois sites**. L'énumération était complète sur son
unité et incomplète sur celle de la règle, et rien dans sa forme ne le disait :
elle se lit comme un inventaire exhaustif parce qu'elle EST exhaustive — d'autre
chose.

> **Un nom est un agrégat ; une règle s'applique à un endroit.** Dès qu'un nom
> peut apparaître deux fois — un budget consommé à deux endroits, un champ lu par
> deux portes, un événement émis par trois éventails — énumérer les noms certifie
> moins que ça n'en a l'air. La question à poser à son propre tableau est :
> **« cette colonne de gauche compte-t-elle des noms, ou des endroits où la règle
> s'exerce ? »**

C'est la même famille que deux règles déjà écrites dans le dépôt, et c'est ce qui
rend la généralisation défendable : *une énumération de lecteurs d'une loi se
fait sur ce que la loi DÉCIDE, pas sur le nom du champ qui la porte* (#20277), et
*un lot ferme une classe dans SA langue* (cycle 128). Les trois disent qu'une
énumération hérite du découpage de son auteur, jamais de celui de la règle.

### Ce qui l'a attrapée, et c'est la partie reproductible

Rien dans le lot. **Un balayage de la CLASSE ENTIÈRE, lancé en parallèle du
correctif de l'INSTANCE** — les 48 budgets de `SOCKET_RATE_LIMITS` plus les 8
déclarés ailleurs, chacun lu jusqu'à sa branche de retour. Il a rendu le second
site comme son candidat n° 2, en citant le doc-comment fautif *du diff non encore
committé*.

Deux propriétés de ce dispositif, et aucune n'est un hasard :

- **il part de la TABLE, jamais d'un `grep` du correctif** (`giveBack`), qui ne
  rend que les sites déjà corrigés — c'est-à-dire la réponse qu'on connaît déjà.
  Un balayage qui part de ce qu'on a fait ne peut pas trouver ce qu'on a manqué ;
- **il tourne pendant que l'instance se corrige**, donc il juge le diff en vol.
  Lancé après la livraison, il aurait ouvert une issue contre le lot de la veille
  au lieu de le corriger dans le même commit.

> **Le relecteur le plus utile d'une énumération n'est pas celui qui la relit,
> c'est celui qui énumère la même classe par un autre chemin.** Relire son propre
> tableau le confirme : on y applique le découpage qui l'a produit.

### Corollaire sur la sévérité — ne pas l'hériter de la classe

#21945 était « panne mesurée » (20/min), #22036 « piège armé » (30/min). Ce
lot-ci est la même classe, et sa conséquence est d'une autre nature : le seau
vaut **6/min**, le rejeu est PRESCRIT par deux clients (socket puis repli REST au
même `captureId`), et un seau épuisé **ne perd pas de la précision de débit, il
perd une annonce de confidentialité**. Devant une instance d'une classe connue,
relire la sévérité sur ce que CE seau ferme — pas sur celle des instances
précédentes.

### Et le correctif d'un ordre ne consiste pas toujours à le changer

La réparation évidente — descendre le débit sous la garde du no-op — était
**interdite, et sa raison était écrite sur place** : #18830 a posé cet ordre pour
que le budget soit vérifié AVANT de consommer les clés « déjà vu », de sorte
qu'un refus ne perde ni la capture ni sa durée. Descendre le débit aurait échangé
un défaut de budget contre une perte de donnée. **Avant de corriger un ordre,
lire ce que l'ordre actuel protège** — ici deux lignes de commentaire, à l'endroit
exact du changement.

(Témoins : les quatre mutations du journal, dont la D — « jeton horaire non
collecté » — rend 6 au lieu de 1. Le troisième témoin a d'abord été écrit
**vacant**, asseyant un compte qui vaut 1 dans les deux régimes ; réécrit en
contraste, il tombe. Journal :
`tasks/realtime-sync-audit-2026-12-11-cycle246-23402.md`.)
