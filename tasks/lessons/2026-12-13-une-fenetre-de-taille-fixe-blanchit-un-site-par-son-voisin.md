## Une fenêtre de taille fixe blanchit un site par son VOISIN (2026-12-13, #22130)

Le cliquet des doubles partiels de modules de constantes pures (cycle 281)
reconnaissait un site fautif ainsi : prendre 1 500 caractères après l'appel
`jest.mock(...)`, et chercher le mot `requireActual` dedans. Son doc-comment
disait, mot pour mot :

> La fenêtre de 1 500 caractères après l'appel est une heuristique, et elle est
> conservatrice dans le bon sens : trop COURTE, elle publierait un site conforme
> (une relecture de trop) ; **elle ne peut pas blanchir un site fautif, dont la
> fabrique ne contient le mot nulle part.**

La phrase est fausse, et elle est fausse dans le sens qui ouvre la porte. La
fenêtre ne s'arrête pas à la fin de la fabrique : elle franchit l'appel suivant.

```js
jest.mock('../../../config/message-limits', () => ({
  validateMessageLength: () => ({ isValid: true }),
  MESSAGE_LIMITS: { MAX_MESSAGE_LENGTH: 5000 },
}));                                    // ← la fabrique s'arrête ici

jest.mock('../../../utils/socket-rate-limiter', () => {
  const { limiterModuleDouble } = jest.requireActual('…');   // ← mot trouvé à 496 car.
  …
});
```

Le site est certifié conforme **par le voisin**. Et la variante la plus humble
suffit aussi : le mot dans un COMMENTAIRE qui suit (mesuré sur
`MessageHandler.agentAtRest.test.ts`, à 163 caractères).

### Ce que la correction a rendu

Le discriminant lit maintenant la fabrique par **équilibrage des parenthèses**,
de l'ouvrante de `jest.mock(` à sa fermante. Les populations se sont révélées
plus grandes, et dans les deux inventaires :

| module | compté par la fenêtre | compté par la fabrique |
|---|---|---|
| `types/socketio-events` | 23 | **30** |
| `config/message-limits` | 8 | **16** |

> **Un compte mesuré par un instrument trop large est faux dans le sens qui
> rassure**, parce que l'erreur se présente comme une absence de dette. Le dépôt
> le dit déjà d'une PORTÉE et d'une JUSTIFICATION ; il faut l'entendre d'une
> FENÊTRE : elle est une portée, mesurée en caractères.

C'est la même espèce que le type tronqué à sa virgule (#22161) — *un
discriminant qui COUPE son entrée juge autre chose que son entrée* — avec une
aggravation : ici il ne coupe pas, il DÉBORDE, et ce qu'il attrape en trop
appartient à quelqu'un d'autre.

### La question à poser à toute fenêtre

Non pas « est-elle assez grande ? » mais **« qu'est-ce qui se trouve juste
après ce que je veux lire, et ce voisin peut-il contenir ce que je cherche ? »**.
Dans un fichier de test, la réponse est oui par construction : les `jest.mock`
se suivent, et ils citent tous les mêmes mots. La borne juste n'est jamais un
nombre — c'est la STRUCTURE de ce qu'on lit, et elle s'obtient en comptant des
parenthèses, pas des caractères.

### Et deux corollaires de forme, payés dans le même lot

**Un cliquet qui DÉMONTRE sa forme fautive se nomme lui-même.** Le témoin du
discriminant porte, en littéraux, une fabrique fautive et une fabrique conforme.
Dès que le discriminant est devenu exact, le balayage a publié le fichier du
cliquet comme un site — et `types/video-call`, dont l'état à défendre est ZÉRO,
rougissait sur sa propre démonstration. L'exclusion de son propre fichier est
donc une pièce du cliquet, pas une commodité, et elle porte sa raison écrite.
(Même espèce que le témoin de site unique de la loi de négation, qui compose son
motif à l'exécution pour ne pas s'y trouver.)

**Et une correction de discriminant RECLASSE l'inventaire, elle ne l'étend
pas.** Les quinze sites qui sont apparus ne sont pas une régression : ils
étaient là, et l'instrument ne les voyait pas. Un lot qui touche un discriminant
doit donc remesurer la population ENTIÈRE et dire les deux chiffres — celui
d'avant et celui d'après — sans quoi le second se lira comme une dette neuve.

### Ce que le lot a livré

- Le discriminant lit la fabrique par équilibrage, avec deux témoins de
  non-régression (le voisin conforme, le mot en commentaire).
- Les **trente** doubles de `types/socketio-events` sont RETIRÉS : le module
  n'expose que des constantes et des fabriques de noms de room, et aucune suite
  n'en pilotait la valeur. Le pire déclarait deux constantes sur près de deux
  cents ; tout autre nom d'événement arrivait `undefined`, et une émission au
  nom `undefined` ne fait tomber aucun témoin qui n'assert que la room
  (cycle 104). 34 suites, 1 132 témoins, restés verts.
- Les **seize** doubles de `config/message-limits` portent `requireActual` plus
  leur surcharge ciblée : ce module exporte une table ET trois fonctions, et une
  suite peut légitimement vouloir en piloter une. 21 suites, 844 témoins, verts.
- Les trois inventaires du cliquet sont **VIDES**, et c'est l'état à défendre.
