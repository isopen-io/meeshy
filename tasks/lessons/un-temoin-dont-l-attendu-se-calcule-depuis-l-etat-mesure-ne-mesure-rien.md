## Un témoin dont l'ATTENDU se calcule depuis l'état mesuré ne mesure rien (2026-12-05, #21945)

Le témoin du « rendu borné par l'allocation de rejeu » a été écrit ainsi :

```ts
const countAfterAllowance = limiter.getRateLimitInfo(ACTOR, CONFIG).count;
const beyond = await spend(limiter, 'conv_beyond');
await beyond.rendre();
expect(limiter.getRateLimitInfo(ACTOR, CONFIG).count).toBe(countAfterAllowance + 1);
```

Il passe sous la production JUSTE **et** sous la mutation « aucun rendu » :

| production | `countAfterAllowance` | attendu | mesuré |
|---|---|---|---|
| rendu correct | 0 (chaque jeton rendu) | 1 | 1 ✓ |
| **aucun rendu** | 60 (rien rendu) | 61 | 61 ✓ |

La référence BOUGE AVEC LE DÉFAUT. Le témoin atteste « un rejeu au-delà de
l'allocation coûte un jeton de plus que l'état d'avant » — ce qui est vrai de
tout le monde, y compris de la version qui ne rend jamais rien.

Réécrit en ABSOLU, il tombe :

```ts
expect(limiter.getRateLimitInfo(ACTOR, CONFIG).count).toBe(0);  // sous l'allocation : TOUT a été rendu
/* … */
expect(limiter.getRateLimitInfo(ACTOR, CONFIG).count).toBe(1);  // au-delà : ce jeton-là reste
```

### Pourquoi la forme relative est tentante, et comment la reconnaître

Elle est tentante parce qu'elle a l'air ROBUSTE : elle ne code en dur aucun
chiffre, donc elle « ne cassera pas si le budget change ». C'est exact, et c'est
le problème — **elle ne casse pas non plus si le comportement change.** Un
témoin qui survit à un changement de plafond ET à la suppression de la règle
qu'il garde ne distingue pas les deux.

Le signe est syntaxique et se cherche : **un `expect` dont l'attendu contient une
variable lue sur le système sous test** (`toBe(x + 1)`, `toBe(before)`,
`toEqual(snapshotPris plus tôt)`). La question à lui poser n'est pas « est-il
juste ? » — il l'est — mais **« quelles productions le satisfont ? »**, et elle
se répond en exécutant la mutation, jamais en relisant l'assertion.

### Même famille, autres orthographes

C'est le registre des témoins « permissifs par construction », et le dépôt en
tient déjà deux formes :

- `expect.objectContaining` n'interdit aucune clé — six témoins du chemin d'ACK
  étaient compatibles avec le défaut de #21944 et avec sa réparation (cycle 236) ;
- `expect(result['type']).toBeOneOf([succès, erreur])` — un témoin qui accepte
  les deux issues (cycle 90).

À quoi s'ajoute celle-ci : **l'attendu DÉRIVÉ**. Les trois ont la même signature
de surface — une assertion qui a l'air de porter sur le bon objet — et le même
discriminant : seule la mutation les sépare d'une décoration.

> **« Toujours prouver le ROUGE » ne se lit pas « vérifier que la suite tombe »,
> mais « vérifier que CE témoin tombe sous LA mutation qu'il nomme ».** Ici la
> mutation a fait tomber trois témoins sur huit et le quatrième — celui qui
> nommait exactement la propriété mutée — est resté vert. Une suite qui rougit
> peut cacher un témoin qui ne garde rien.
