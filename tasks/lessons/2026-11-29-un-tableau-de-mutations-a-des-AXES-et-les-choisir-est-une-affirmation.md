## Un tableau de mutations a des AXES, et les choisir est une affirmation de plus

Trois lots d'accès de la même journée ont rendu un tableau « mutation → témoins
qui tombent ». C'est la bonne discipline, et elle a attrapé de vrais défauts.
Mais sur le troisième, l'audit adversarial a joué une mutation qui n'était dans
aucun des trois tableaux, et elle a rendu la garde **entièrement inerte** avec
**64 témoins verts**.

La garde était :

```ts
where: { ...PARTICIPATION_VIVANTE, userId, conversationId: message.conversationId }
```

Mes mutations avaient fait varier la **CLAUSE** (`PARTICIPATION_VIVANTE` → `isActive`
nu) et la **PROJECTION** (le `select` amputé). Jamais la **PORTÉE** — le
`conversationId`. Retirée, la lecture rend toutes les participations du lecteur,
la loi du lien admet dès qu'UNE ligne admet, une ligne sans lien est admise sans
même une requête : il suffisait au lecteur d'avoir un autre tête-à-tête pour que
son lien échu cesse d'être jugé.

Le dépôt nomme cette classe depuis #20091 — *une portée est une affirmation, et
c'est celle que personne ne relit, parce qu'elle ne ressemble pas à un
inventaire*. Ce qui est nouveau n'est pas la classe, c'est **pourquoi un tableau
de mutations consciencieux la manque** :

> Les axes d'un tableau de mutations sont choisis par celui qui vient d'écrire le
> code, donc ils reflètent **ce qu'il sait avoir décidé**. J'avais décidé une
> clause et une projection ; le `conversationId`, je l'avais *tapé*. Une
> décision laisse une trace en mémoire et devient un axe ; un réflexe n'en
> laisse aucune et n'en devient pas un.

### Les quatre axes d'une lecture qui garde

Une lecture Prisma qui porte une garde a au moins quatre axes mutables, et un
tableau qui n'en couvre pas les quatre doit dire lesquels il laisse :

| axe | la mutation | ce qu'elle révèle |
|---|---|---|
| **clause** | la loi remplacée par sa forme affaiblie | la garde juge-t-elle la bonne population ? |
| **projection** | une colonne retirée du `select` | le prédicat se déclenche-t-il ? (un champ non projeté vaut `undefined`) |
| **portée** | une borne retirée du `where` (`conversationId`, `userId`, `in: […]`) | la garde juge-t-elle le bon SUJET ? |
| **polarité** | `length === 0` ↔ `length > 0`, `filter` ↔ `find` | la garde refuse-t-elle dans le bon sens ? |

Et un cinquième quand plusieurs gardes se superposent : **retirer les DEUX**.
Sur ce lot, le banni était écarté deux fois, donc muter une seule clause ne
faisait rougir aucun témoin de valeur — le tableau le disait « vert » sans que
ce soit une garde manquante. De la défense en profondeur, mais un lecteur
pressé en conclut l'inverse.

### Le test mécanique

Avant de clore un tableau de mutations, relire le `where` et le `select`
**jeton par jeton**, et pour chacun demander : *si je retire celui-ci, un témoin
rougit-il ?* Les jetons qu'on a tapés sans y penser sont exactement ceux dont la
réponse est non.
