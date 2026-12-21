## Une garde qui ne NOMME pas un champ ne prouve pas qu'elle l'IGNORE (2026-12-12, #23406, #23468)

*2026-12-12, cycle 247, en livrant #23406.*

### Ce qui s'est passé

#23406 devait décider si un avis de capture **scellé** (écrit, puis rendu
invisible parce que la conversation est devenue obsolète, #14643) rend son
jeton horaire. J'ai écrit le verdict — *il ne le rend pas* — avec cette raison,
dans le code, dans le témoin, dans le message de commit et dans le corps de la
PR :

> cet état est atteignable À VOLONTÉ : la garde d'entrée de `recordContentCapture`
> juge `isActive`/`closedAt` et ne lit PAS `deletedAt`.

La première moitié de la phrase est une **lecture exacte du code** : le `select`
de la garde porte littéralement `{ isActive: true, closedAt: true }`, et
`isConversationClosed` ne cite nulle part `deletedAt`. J'ai conclu que la porte
était ouverte, et j'ai ouvert une issue de suivi (#23468) chiffrant la surface à
« ~200 lectures pour ne rien produire ».

**Mesuré FAUX dans l'heure.** `Conversation.deletedAt` a **un seul écrivain** dans
tout le dépôt — `obsoleteConversation.ts` — et il le pose dans le **même `data`**
que `isActive: false` et `closedAt` :

```ts
data: { isActive: false, closedAt: now, closedBy: actorId, deletedAt: now, purgeAfter },
```

La garde refuse donc toute conversation obsolète, sans jamais nommer `deletedAt`.
L'état `sealed` n'est atteignable que par la COURSE que #14643 décrit, et personne
ne peut boucler dessus : chaque passage coûte la destruction irréversible d'une
conversation, et la suivante est refusée à l'entrée.

### La leçon

> **Un champ absent d'une clause ne dit rien de ce que la clause laisse passer.**
> Ce qui décide, c'est l'ensemble des ÉTATS que la base peut porter — et donc
> **qui ÉCRIT le champ, et avec quoi.**

Le dépôt porte déjà la forme symétrique de cette erreur, et je l'avais lue :

> « un audit qui liste des `select:` ne liste pas des fuites » — vaut aussi des
> `where:`. La question n'est pas « cette clause est-elle la bonne ? » mais
> **« qui AUTORISE ce que cette clause rend ? »**

Je l'ai appliquée dans le bon sens (suivre la valeur en AVAL jusqu'au site qui
refuse) et pas dans l'autre : **suivre le champ en AMONT jusqu'à son écrivain.**
Une garde peut être complète par un invariant d'écriture qu'elle ne cite pas.

Les deux questions sont nécessaires, et aucune ne subsume l'autre :

| sens | la question | ce qu'elle attrape |
|---|---|---|
| AVAL | qui autorise ce que cette clause rend ? | une clause nue prise pour une fuite |
| **AMONT** | **qui ÉCRIT ce champ, et avec quoi ?** | **une clause nue prise pour une fuite** |

Le symptôme est le même — *une porte déclarée ouverte qui tient* — et c'est
précisément ce qui le rend coûteux : les deux font partir le lot suivant réparer
ce qui n'est pas cassé.

### Le coût, et ce qui l'a limité

Le **verdict** était juste, donc le code livré est le bon. Ce qui était faux est
la **justification**, aux quatre endroits où je l'avais écrite — et une
justification fausse laissée dans le dépôt est pire que son absence : elle se
relit comme une mesure, et elle envoie quelqu'un chercher une fuite qui n'existe
pas. C'est la leçon que #23402 avait déjà payée (« une justification fausse coûte
plus cher que l'absence de justification, et les deux étaient vérifiables en une
commande »), et elle l'était ici aussi : **un `grep` de l'écrivain.**

Ce qui l'a attrapée n'est pas une relecture du lot. C'est d'avoir pris au sérieux
l'issue de suivi que je venais d'ouvrir : en allant chiffrer ses « ~200
lectures », j'ai dû ouvrir l'écrivain. **Instruire un suivi est une relecture du
lot qui l'a produit** — et le moment le moins cher pour le faire est avant que sa
PR ne fusionne.

### La vraie raison, celle qui tient

Le jeton reste payé **parce que l'écriture A EU LIEU**. `givenBackOnFailure`
(#20795) rend un débit dont l'écriture n'a PAS eu lieu ; c'est le seul
discriminant de la doctrine, et il suffit. Il n'y avait aucune surface d'abus à
arbitrer — ni dans un sens ni dans l'autre.

### Règle pour la suite

Avant d'écrire d'une garde qu'elle « ne lit pas X », donc qu'un état passe :

```bash
grep -rn "data:.*X" --include=*.ts services/*/src | grep -v __tests__   # qui ÉCRIT X ?
```

Si X n'est jamais écrit seul, l'état n'existe pas, et la garde est complète —
qu'elle le nomme ou non. Et si l'invariant est réel mais non gardé, c'est **lui**
qui mérite un témoin, pas la clause.
