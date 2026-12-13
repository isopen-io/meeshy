## Réservation — #23795

Les QUATRE entrées d'édition disent que les mentions n'ont pas pu être établies,
pas deux. #23781 en a servi deux ; celles-ci restent muettes :

| entrée | fichier | `reconcileEditedMentions` |
|---|---|---|
| `PUT /conversations/:id/messages/:messageId` | `routes/conversations/messages-advanced-edit.ts:93` | `:397` |
| `PATCH /messages/:messageId` (**transport d'Android**) | `routes/conversations/messages-advanced-edit.ts:601` | `:827` |

**Les deux déclarent un `response:`** — contrairement à `PUT /messages/:messageId`.
Le champ y sera donc SUPPRIMÉ par fast-json-stringify tant qu'il n'est pas
déclaré, et c'est un témoin de VALEUR qui le dira (là où la route sans schéma
exigeait un témoin de PORTE).

Seconde moitié : le commentaire de la route 3 affirme que « le web la passe en
paramètre REQUIS de `handleEditMessage` », identifiant absent d'`apps/web`
depuis #7668 — et il prouve l'innocuité d'un piège armé réel par l'identité de
ses appelants, dont l'un a disparu. À REMESURER, pas à réécrire.

Réservation faite avec les DEUX formes du relevé, leçon du cycle 292 :
`lot-libre.mjs 23795` → LIBRE · `--chemins …messages-advanced-edit.ts
…services/messaging` → aucune branche vivante n'écrit ces chemins.
