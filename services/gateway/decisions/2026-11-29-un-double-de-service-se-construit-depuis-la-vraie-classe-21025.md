## Un double de SERVICE se construit depuis la vraie classe, et sa surface est tenue par un cliquet (2026-11-29, #21025)

**2026-11-29 · #21025**

### Décision

Le double de `PrivacyPreferencesService` du harnais `message-new-parity-mocks`
est construit par `jest.requireActual` + surcharges ciblées, et sa surface est
comparée aux méthodes publiques de la vraie classe par
`src/socketio/__tests__/helpers/__tests__/parity-mocks-surface.test.ts`.

### Pourquoi la comparaison porte sur la CLASSE et non sur une liste

Un inventaire de noms de méthodes écrit à la main se périme au prochain ajout —
il aurait exactement le défaut qu'il garde. La vraie classe est la seule
référence qui ne se périme pas, et un double construit depuis elle satisfait le
cliquet par construction.

C'est aussi pourquoi la réparation d'un double partiel est toujours **prolonger**
et jamais « ajouter la méthode manquante » : la seconde referme un trou et laisse
le mécanisme qui l'a creusé.

### Et la surcharge DIT ce qu'elle fait sauter

Le silence de la remise automatique sous ce harnais est passé par trois états —
`TypeError` avalé, clé absente lue `undefined`, puis `showReadReceipts: false`
écrit. Les trois rendent le même verdict ; un seul le dit.

> **Un défaut de harnais se remplace par une DÉCISION de harnais, jamais par une
> coïncidence.** Sans la valeur écrite, la prochaine personne à « compléter »
> l'objet changerait le comportement des onze fichiers sans le savoir.

### Ce que cette décision ne tranche pas

`StatusService` et `MaintenanceService` restent des littéraux, inventoriés sur le
cliquet avec le coût de leur perte — le second étant le seul dont le défaut
serait bruyant (ses appels vivent hors de tout `catch`). L'inventaire force la
question au prochain lot ; il ne la tranche pas.
