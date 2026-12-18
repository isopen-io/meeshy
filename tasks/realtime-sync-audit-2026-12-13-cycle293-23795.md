## Cycle 293 — les QUATRE entrées d'édition disent que les mentions n'ont pas pu être établies (#23795)

> *Fichier de journal : titre en `## `, une seule entrée — forme exigée par
> `journal-one-file-per-entry-guard` (#7711), apprise au cycle 292.*

### D'où vient ce lot

De mon propre cycle 292, qui a livré deux accusés sur quatre et l'a MESURÉ en
chemin. Le critère de fin de #23781 disait « les **DEUX** accusés d'édition » ;
la question « cette entité a-t-elle une jumelle ? », posée au moment du
correctif, en a rendu **quatre**.

| # | entrée | servie par |
|---|---|---|
| 1 | socket `message:edit` | #23781 |
| 2 | `PUT /messages/:messageId` (web + iOS) | #23781 |
| 3 | `PUT /conversations/:id/messages/:messageId` | **ce lot** |
| 4 | `PATCH /messages/:messageId` (**Android**) | **ce lot** |

Le dépôt le savait : le commentaire de la route 3 écrit « la SEULE des
**quatre** entrées d'édition », et le `CLAUDE.md` de la passerelle « les quatre
transports d'édition ». C'est la **leçon 261 appliquée au CRITÈRE DE FIN d'une
issue** — « ces deux-là le portent » était vérifiable et vérifié, « ce sont LES
accusés » ne l'a pas été.

### Ce que ce lot a appris : la déclaration de schéma INVERSE la nature de la garde

C'est le résultat que je n'avais pas prévu en ouvrant l'issue, et il est mesuré.

| route | `response:` | la garde qui tient |
|---|---|---|
| `PUT /messages/:messageId` | **aucun** | témoin de **PORTE** — le champ traverse par une ABSENCE de déclaration |
| les deux de ce lot | **déclaré** | témoin de **VALEUR** — sans la ligne de schéma, le champ est supprimé en silence |

**Mutation M1, la plus instructive du lot** : retirer la déclaration
d'`editedMessageDataSchema` fait tomber les deux transports à schéma **et laisse
VERT** celui qui n'en a pas.

> Les deux familles de garde ne sont donc pas un goût : elles répondent à deux
> mécanismes **opposés** de la même couche. Le cycle 292 avait dû justifier un
> témoin de porte faute de pouvoir poser un témoin de valeur ; ici c'est
> l'inverse, et pour la raison exactement symétrique.

Et la déclaration vit à **un seul endroit** — les deux enveloppes dérivent
d'`editedMessageDataSchema` —, donc un champ d'accusé d'édition ne peut pas
diverger entre `PUT` et `PATCH`.

### Les témoins vivent dans le harnais existant, et c'est une décision

`message-edited-wire-sender-id.test.ts` EST le relevé des trois entrées REST :
il les énumère déjà et les exerce chacune par sa vraie route, à travers
`app.inject()`. Y poser ces témoins plutôt que d'ouvrir un fichier à eux est ce
qui empêche la seconde propriété de diverger de la première — **ce que ce
chantier vient de payer deux fois** (#23781 livré en double, #23791 réparant une
suite jumelle restée en arrière).

Le double de `reconcileEditedMentions` y a été **hissé** dans une variable
`mock*` (le préfixe est ce qui autorise la fabrique hoistée à la référencer),
défaut inchangé, surcharges par `mockResolvedValueOnce` : les 12 témoins d'avant
restent verts.

**Un témoin d'UNIFORMITÉ en plus des trois.** Chacun tombe pour lui-même, ce qui
est le diagnostic ; celui-là dit la propriété que le lot existe pour établir —
*un auteur apprend la même chose quel que soit le client qu'il tient*. Sans lui,
trois transports corrects séparément pourraient encore répondre trois choses
différentes au même défaut.

### La seconde moitié : un piège dont la preuve d'innocuité avait expiré

La route 3 est la SEULE des quatre à réécrire `originalLanguage`, et un
`default: 'fr'` y a été retiré d'un schéma de requête parce qu'AJV l'aurait
ÉCRIT dans `request.body`. Le commentaire qui garde ce piège affirmait que « le
web la passe en paramètre REQUIS de `handleEditMessage` ».

**`handleEditMessage` n'existe nulle part dans `apps/web`** — c'était le legacy
Next.js, parti avec #7668.

Remesuré : **aucun client n'appelle le verbe `PUT` de cette adresse.** Le web
édite par `PUT /messages/:messageId`, iOS de même, Android par `PATCH` ;
`byIdMessagesByMessageId` est vivante dans le web mais sous **`DELETE`** seul.
La conclusion tient, par un fait **plus fort** et une fragilité **différente** :
le piège s'arme au premier client qui emploiera ce verbe, pas au premier qui
omettra la clé.

> **Un commentaire qui prouve l'innocuité d'un piège par l'IDENTITÉ de ses
> appelants se périme quand un appelant disparaît, et il se périme en SILENCE.**

### Gates

- `tsc --noEmit` passerelle : **0**.
- **14 suites du chemin d'édition : 183/183.**
- `gateway-file-size-budget` + `route-manifest-ratchet` : verts —
  `messages-advanced-edit.ts` à **981 lignes** pour un plafond de 1 000. Marge
  mince, et c'est dit : le prochain lot qui y écrit découpe d'abord.
- `gates-transverses.mjs gateway` : **222/225**, verdict PARTIEL — les 3 rouges
  sont *exactement* la famille documentée des binaires absents.
- **ROUGE PROUVÉ cinq fois** : déclaration de schéma retirée (les deux
  transports à schéma, pas le troisième) · accusé `PUT` muet · accusé `PATCH`
  muet · marqueur TOUJOURS posé (rétrocompatibilité) · marqueur sur la
  DIFFUSION.

### La réservation, cette fois, a été faite avec les DEUX formes

`lot-libre.mjs 23795` → LIBRE **et** `--chemins …messages-advanced-edit.ts
…services/messaging` → aucune branche vivante n'écrit ces chemins. C'est la
leçon du cycle 292, où j'avais joué `--moi` seul et dupliqué un lot déjà écrit.

### Ce qui reste, nommé

- Le chemin d'**ENVOI** : `processMentionsInDB` rend `string[]` et jette
  `reconciled`. Dernière moitié non servie de la famille.
- Les **lecteurs** iOS et Android : le fil les alimente désormais sur leurs
  propres transports ; aucun ne lit encore le champ.
- **#23790** (flakiness latente du harnais web) et **#23802** (un run évincé rend
  « Verdict : rouge ») restent ouvertes.
