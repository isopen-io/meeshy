## Un témoin peut geler un défaut, et son NOM est ce qui le rend invisible

**2026-11-30** · mesuré en livrant #21078 · `services/gateway/src/__tests__/unit/services/NotificationService.uncovered-paths.test.ts`

### Ce qui s'est passé

Le budget anti-spam d'une paire vivait dans une `Map` d'instance bornée à
10 000 entrées. Au-delà, elle supprimait une entrée pour faire place :

```ts
const firstKey = this.recentMentions.keys().next().value!;
this.recentMentions.delete(firstKey);
```

`Map.keys()` itère dans l'ordre d'INSERTION. L'entrée supprimée est donc la
première insérée — pas la moins récemment utilisée. Conséquence : un expéditeur
dont le seau est saturé le **libère** en faisant entrer assez de paires
nouvelles, puisque sa propre entrée, insérée tôt, part la première.

Ce comportement avait un témoin, et il était VERT :

```ts
it('should evict oldest entry when MAX_MENTION_MAP_ENTRIES exceeded', () => {
  const firstKey = recentMentions.keys().next().value;
  (service as any).consumeMentionBudget('new-sender', 'new-recipient');
  expect(recentMentions.has(firstKey)).toBe(false);
});
```

L'assertion est exacte. Le titre est faux : « oldest » annonce une politique
d'ANCIENNETÉ, l'assertion décrit un ordre d'INSERTION. Les deux coïncident tant
qu'aucune entrée n'est rafraîchie — c'est-à-dire jamais, dans un compteur de
débit, dont la raison d'être est précisément de rafraîchir des entrées.

### Pourquoi personne ne l'a vu

Un témoin d'éviction se relit par son titre : il décrit une politique de cache,
sujet où « évince le plus ancien » est le comportement attendu et correct. Rien
n'invite à ouvrir l'assertion. Et le témoin était rangé sous
`describe('consumeMentionBudget — map overflow eviction')`, c'est-à-dire sous le
nom de la mécanique, pas sous celui de la propriété qu'elle est censée tenir
(« le plafond d'une paire ne se libère pas »).

Le défaut a donc survécu avec une couverture nominale et une apparence de
décision instruite.

### La règle

**Devant un témoin qui garde une politique d'éviction, d'expiration, de purge ou
de priorité, lire l'ASSERTION, jamais le titre.** Les mots de ce domaine —
« oldest », « stale », « least recent », « expired » — sont interchangeables à
la lecture et distincts à l'exécution.

Et plus généralement : **un témoin qui atteste une MÉCANIQUE peut geler un
défaut ; un témoin qui atteste une PROPRIÉTÉ ne peut pas.** « La carte supprime
la première clé » est une mécanique, vraie quoi qu'elle coûte. « Le budget d'une
paire ne se libère pas par le trafic des autres paires » est une propriété : elle
tombe sous le défaut, et elle survit au portage du compteur dans Redis — ce que
le témoin d'origine, lui, n'a pas pu faire, puisqu'il est parti avec la `Map`
qu'il décrivait.

> Le discriminant pratique : **si la règle changeait d'implémentation, mon témoin
> survivrait-il ?** Un non signale un témoin de mécanique, donc un témoin qui
> peut tenir un défaut en place sans jamais rougir.

### Famille

Même famille que « un témoin qui ne peut pas tomber n'est pas un témoin »
(`services/gateway/CLAUDE.md` § Tests), avec une variante plus coûteuse : celui-ci
POUVAIT tomber, et il tombait du bon côté du défaut.
