## Un `objectContaining` gèle le défaut qu'il a l'air de garder, et le balayage voisin demande « appelle-t-il ? » quand il faudrait « porte-t-il ? »

**Date** : 2026-12-05 · **Lot** : #21944 (cycle 236) · **Trouvé par** : un audit du
chemin d'envoi, pas par un rouge — aucun témoin ne pouvait rougir.

### Le fait

Les quatre sorties de débit de `MessageHandler` servaient
`{ success: false, error: 'Rate limit exceeded' }` composé EN LIGNE, sans `code`
ni décompte, alors que `message-ack-shaping.ts` se déclare « the single source
of truth » de l'ACK d'envoi et que `buildMessageFailureAck` y existe pour la
raison écrite sur place : *le client ne pouvait pas distinguer « pas encore » de
« jamais »*.

Deux instruments regardaient ces sorties. Les deux étaient verts.

### Premier instrument : six assertions PERMISSIVES PAR CONSTRUCTION

```js
expect(callback).toHaveBeenCalledWith(
  expect.objectContaining({ success: false, error: 'Rate limit exceeded' }))
```

`objectContaining` **n'interdit aucune clé**. Cette assertion est donc
compatible avec le défaut *et* avec sa réparation : elle ne distingue pas les
deux mondes qu'elle a l'air de séparer. Six exemplaires, écrits de bonne foi,
ont gelé le défaut pendant toute la vie du façonneur.

> **Un témoin dont l'assertion est un SOUS-ENSEMBLE n'atteste que le
> sous-ensemble.** La question n'est pas « cette clé a-t-elle la bonne valeur ? »
> mais **« une clé MANQUANTE ferait-elle tomber ce témoin ? »** — et avec
> `objectContaining`, `toMatchObject` ou `expect.any`, la réponse est non par
> construction. C'est la forme la plus bénigne d'un témoin qui ne peut pas
> tomber : il ne ment sur rien, il se tait sur l'essentiel.

### Second instrument : un balayage qui demandait « APPELLE-t-il ? »

`ack-exit-sweep.ts` garde qu'une sortie d'ACK **appelle** le façonneur partagé.
Les quatre sorties l'appelaient — plus loin, pour d'autres refus — donc le
balayage était vert, et il avait raison dans sa propre langue.

> **Appeler n'est pas PORTER.** Un balayage de site d'appel mesure le CÂBLAGE ;
> il ne dit rien de ce qui voyage. Même famille que la leçon 261 (*une
> énumération porte deux affirmations*) et que le cycle 122 (*qui AFFICHE ce que
> le résolveur élit ?*) : la valeur d'un correctif se mesure à son arrivée, pas
> à son départ.

Le défaut vivait exactement dans l'angle que les deux laissaient : le premier ne
regardait pas les clés absentes, le second ne regardait pas les valeurs.
**Aucun témoin du dépôt ne portait sur le CONTENU d'un ACK de refus.**

### Et le registre des refus temporaires excluait le plus fréquent

`TEMPORARY_REFUSAL_CODES` ne contenait que `NEWCOMER_SLOW_MODE`. Le refus
temporaire **le plus fréquent** de ce chemin était donc le seul à ne produire
aucun code, donc le seul pour qui `messageRefusalEvent` rendait `null`. Un
registre qui énumère une classe se vérifie contre le TRAFIC, pas contre son
intention.

### L'unité, qui aurait fait un défaut 1000×

`retryAfter` est en SECONDES — son autre producteur s'appelle
`retryAfterSeconds`. `resetIn` est en MILLISECONDES. Le nom du champ d'ARRIVÉE
ne dit pas son unité, et le chemin des APPELS convertissait déjà correctement
(`socket-rate-limiter.ts:528`) : seul l'envoi ne le faisait pas. C'est la leçon
du cycle 128 (*un nom de champ annonce l'unité de sa DESTINATION, jamais celle
de sa SOURCE*) rencontrée dans l'autre sens — non pas un `× 1000` de trop, mais
une conversion absente — et elle se garde par un témoin qui PIN la valeur
dérivée, jamais par un `expect.any(Number)`.

**La preuve du lot est la mutation**, et elle porte sur l'unité : remplacer la
conversion par une recopie de `resetInMs` fait tomber **11 témoins dans les deux
suites**, dont celles du handler — ce qui prouve que les six assertions
renforcées pinnent désormais la conversion de bout en bout, et pas seulement
l'existence d'une clé.
