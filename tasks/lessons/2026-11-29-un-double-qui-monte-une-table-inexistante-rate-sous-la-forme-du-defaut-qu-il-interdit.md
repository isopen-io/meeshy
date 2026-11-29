## Un double qui monte une table INEXISTANTE ne rate pas bruyamment — il rate sous la forme exacte du défaut qu'il interdit

**Date** : 2026-11-29 · **Lot** : #20873 (suivi de #20825) · **Mesuré**, pas supposé

### Le constat

Quatre harnais de `services/gateway/src/socketio/__tests__/unread-unproven-20825.test.ts`
montaient leur double de Prisma ainsi :

```ts
personalHistoryHiding: { findMany: jest.fn<any>().mockResolvedValue([]) },
```

**`personalHistoryHiding` n'est un modèle de nulle part** : zéro occurrence dans
`packages/shared/prisma/schema.prisma`, zéro dans toute source de production, et
une seule dans tout le dépôt — ce fichier de témoins. La lecture réelle du
masquage personnel passe par **deux** tables, `userConversationPreferences` et
`userMessageDeletion`.

```bash
grep -c "model PersonalHistoryHiding" packages/shared/prisma/schema.prisma   # 0
grep -rln "personalHistoryHiding" services/gateway/src packages/shared       # 1 fichier, un témoin
```

### Pourquoi ça n'a pas fait de bruit

Parce que l'unité lue FAIL-OPEN. `prisma.userConversationPreferences` étant
`undefined` sous ce double, l'accès levait un `TypeError` à chaque appel — que
le `catch` de `loadPersonalHistoryHiding*` avalait en rendant la carte VIDE,
c'est-à-dire « ce lecteur ne masque rien ».

Il n'y a donc aucune erreur à lire, aucun avertissement, aucun `undefined` qui
remonte : **le fail-open rend la fiction indistinguable de la réalité.** Le
témoin passe au vert en EXERÇANT le chemin de panne, tout en croyant exercer le
chemin nominal.

### Pourquoi c'est pire qu'un témoin qui ne peut pas tomber

Celui-ci POUVAIT tomber, et il est tombé — trois cycles plus tard, sous le
correctif. Le témoin s'intitulait :

> « measureUnreadCount PROUVE un vrai zéro — le silence est réservé à
> l'ignorance »

Il certifiait `complete: true` sur un compte dont une des deux lectures n'avait
jamais conclu. **Il affirmait exactement l'inverse de ce qu'il mesurait**, et
c'est ce qui l'a rendu dissuasif : un cycle qui relit cette suite pour savoir si
le masquage est couvert y lit une réponse, et la réponse est fausse.

### La règle

**Un double de Prisma se confronte au SCHÉMA, jamais au besoin du témoin.** Un
`prisma.<x>` monté sans `model X` correspondant est une AFFIRMATION comme une
autre, et celle-ci se vérifie d'une commande. La question à poser à tout double
de base n'est pas « le témoin passe-t-il ? » mais **« chaque table que je monte
existe-t-elle, et est-ce bien celle que l'unité lit ? »**.

Corollaire sur le sens de la vérification : **devant une unité qui FAIL-OPEN,
un double incomplet est indétectable par le vert.** La seule mesure qui tranche
est de faire LEVER la lecture qu'on croit mocker et de vérifier que le verdict
CHANGE. S'il ne change pas, le double ne la mockait pas.

Et c'est la raison de fond pour laquelle le paragraphe « un double PARTIEL d'un
module perd en silence tout ce que le module GAGNE » (`services/gateway/CLAUDE.md`)
vaut aussi des DOUBLES DE BASE, et pas seulement des `jest.mock` de module :
`jest.requireActual` n'a pas d'équivalent pour un client Prisma, donc la seule
défense est de nommer les tables depuis le schéma.
