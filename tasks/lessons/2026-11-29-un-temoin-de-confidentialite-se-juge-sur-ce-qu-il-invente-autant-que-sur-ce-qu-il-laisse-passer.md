## Un témoin de confidentialité se juge sur ce qu'il INVENTE, autant que sur ce qu'il laisse passer (#21058)

Un témoin vérifiait qu'une enveloppe scellée ne fuit aucun octet du clair :

```ts
const SECRET = 'Rendez-vous porte B, code 4471';
expect(redis.stored()).not.toContain('4471');
```

La sonde est excellente sur une erreur et indéfendable sur l'autre. L'enveloppe
porte, à côté du chiffré, un `keyId` **UUID tiré au hasard**. Le 2026-11-29 il
valait `0665e282-8d73-4471-9016-a26f7655115f` : la sonde a trouvé sa chaîne dans
du hasard imprimé, et la CI a rougi sur ce seul témoin — 1 sur 1 048 suites.

> **Les champs qui accompagnent un chiffré sont, par construction, du hasard
> imprimé.** Une sonde de quatre caractères posée sur une telle charge n'a pas
> « une petite chance de se tromper » : elle a une fréquence, et on peut la
> calculer. Un UUID v4 offre ~29 fenêtres de quatre caractères hexadécimaux,
> soit ≈ 4·10⁻⁴ par tirage, avant d'ajouter celles du `ciphertext`, de l'`iv`
> et de l'`authTag` en base64.

### Pourquoi ce faux positif est pire qu'un intermittent ordinaire

Il ne dit pas « réessaie ». Il dit **« le texte en clair est dans Redis »** —
exactement l'affirmation devant laquelle personne ne doit hausser les épaules.
Quiconque le rencontre part chercher une fuite de confidentialité qui n'existe
pas, dans le code de scellement, et la cherche **d'autant plus longtemps que
l'accusation est grave**. Un témoin faux-positif consomme du sérieux, et il en
consomme en proportion de ce qu'il prétend avoir trouvé.

> Avant d'écrire une sonde de non-fuite, demander ce qu'un ÉCHEC enverrait
> quelqu'un faire. Si la réponse est « auditer la cryptographie », la sonde doit
> être incapable de se tromper.

### Pourquoi « une sonde plus longue » n'est pas la réparation

Passer à `'code 4471'` repousse la collision sans énoncer la règle, et la
prochaine sonde courte reviendra — écrite par quelqu'un qui n'aura pas lu ce
fichier. La question réelle porte sur TOUTES les fenêtres du clair : aucune
sous-chaîne d'au moins huit caractères ne doit paraître dans la charge. Cela
garde la force de la sonde courte — **une fuite PARTIELLE est toujours vue**, ce
que `toContain(SECRET)` aurait perdu — et supprime la collision.

Et le remède se juge aussi sur sa faiblesse possible : le témoin qui compte
n'est pas « le helper ne crie plus sur un UUID », c'est **« le helper voit
encore huit caractères du clair »**. Sans ce second témoin, on a remplacé une
sonde fragile par une sonde faible et gagné un faux calme.

### Le corollaire de polarité, trouvé en relisant le même fichier

Trois lignes plus bas vivait la sonde INVERSE :

```ts
expect(JSON.stringify(replayed?.payload)).toContain('4471');
```

Même défaut, autre direction : quatre caractères trouvés dans du hasard la
rendent **verte** alors que le rejeu n'a rien déchiffré. Un faux vert sur un
témoin de déchiffrement est plus durable qu'un faux rouge, parce que rien ne
vient le signaler.

> **Une sonde courte est un défaut dans les DEUX polarités**, et la négative
> seule saute aux yeux parce qu'elle est celle qui rougit. Devant une sonde
> courte corrigée, chercher sa jumelle positive dans le même fichier.

### Et une limite dont le relevé n'est pas faisable se déclare comme telle

L'issue demandait « un relevé, pas une intuition » des autres sondes courtes.
Mesuré : **27** sondes de quatre chiffres dans 27 fichiers. Mais chercher
`keyId` ou `ciphertext` dans la source du témoin rend un inventaire **FAUX** —
celui qui est tombé n'en contient aucun, parce que **le hasard n'est pas écrit
dans le fichier : il est produit à l'exécution par le code sous test**.

> Avant de geler un inventaire, demander si la propriété inventoriée est
> VISIBLE à l'endroit où on la cherche. Un relevé textuel d'une propriété
> d'exécution ne rend pas un inventaire incomplet : il en rend un faux, et un
> faux inventaire certifie propres précisément les sites qu'il faudrait voir.
