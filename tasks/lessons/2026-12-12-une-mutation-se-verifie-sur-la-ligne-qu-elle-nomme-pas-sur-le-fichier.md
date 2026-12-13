## Une mutation se vérifie sur la LIGNE qu'elle nomme, pas sur le fichier (2026-12-12, #23469)

*2026-12-12, cycle 247, en posant le cliquet de #23469.*

### Ce qui s'est passé

Le cliquet garde l'invariant « sur `Conversation`, `deletedAt` ne s'écrit jamais
sans `isActive: false` ni `closedAt` ». Trois mutations devaient le faire
rougir ; la plus importante — **un SECOND écrivain de `deletedAt`, posé seul** —
est restée **VERTE**, et j'ai failli en conclure que le cliquet était bon.

La mutation était :

```bash
perl -0pi -e 's/\{ isActive: false \}/{ deletedAt: new Date() }/' …/worldSeedOperations.ts
grep -c "deletedAt: new Date()" …/worldSeedOperations.ts   # → 1 ✅
```

Le `grep` confirme que **le fichier a changé**. Il ne dit pas **où**. Sans `/g`,
`perl -0p` remplace la PREMIÈRE occurrence du fichier entier — et les deux lignes
voisines sont :

```ts
await prisma.conversationShareLink.updateMany({ where: scope, data: { isActive: false } });  // ← mutée
await prisma.conversation.update({ where: { id: conversation.id }, data: { isActive: false } });  // ← visée
```

Le balayage ne lit que les écritures de `.conversation.`. La mutation a donc
touché un `conversationShareLink`, que le cliquet ignore **à juste titre** : le
vert était correct, et pour une raison qui n'avait rien à voir avec ce que la
mutation prétendait prouver.

Ciblée sur la bonne ligne, elle rend **2 rouges**.

### La leçon

> **Une mutation est une affirmation à deux termes** — *« j'ai changé X »* et
> *« X est ce que la garde regarde »*. Un `grep` du texte muté ne prouve que le
> premier. Le second se prouve en **relisant la ligne**.

Et le mode d'échec est le pire qui existe pour un témoin : **un vert.** Il ne
pose aucune question. C'est la forme, un cran plus bas, de ce que le dépôt sait
déjà de deux façons :

- « une suite SAUTÉE est verte, donc son silence ne prouve rien » (#21126) ;
- « un rouge pose une question, un vert n'en pose aucune » (§ artefacts périmés).

Ici c'est la **mutation** qui est sautée, pas la suite — et elle est sautée en
silence, en ayant l'air d'avoir eu lieu.

### Pourquoi un fichier voisin, et pas un fichier au hasard

Ce n'est pas de la malchance. On choisit la cible d'une mutation **par
ressemblance** avec ce qu'on veut casser, donc on tombe presque toujours près
d'un quasi-homonyme : `conversationShareLink` à côté de `conversation`,
`Participant.isActive` à côté de `Conversation.isActive` (le dépôt a déjà payé
cette paire-là, § RÈGLE 1 de `conversationWriteAdmission.ts`), `message.deletedAt`
à côté de `conversation.deletedAt`. **Plus la mutation est bien choisie, plus
son voisin est proche.**

### Règle pour la suite

Après chaque mutation, avant de lire le verdict :

```bash
sed -n '<ligne-visée>p' <fichier>     # la ligne porte-t-elle la mutation ?
```

Pas `grep -c`, qui compte dans le fichier. Et quand la mutation reste verte,
**l'hypothèse par défaut est qu'elle n'a pas eu lieu là où on croit** — pas que
le témoin est bon.
