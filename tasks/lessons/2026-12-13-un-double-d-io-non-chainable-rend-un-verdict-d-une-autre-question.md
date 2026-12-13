## Un double d'`io` non chaînable rend un verdict d'une AUTRE question (2026-12-13, #23832, #23833)

**Mesuré deux fois le 2026-12-13**, dans deux familles sans rapport (#23832
l'effectif d'une sortie d'invité, #23833 l'audience d'une réaction de
commentaire), et à chaque fois le premier jet du témoin a conclu faux.

### Le contrat réel est CHAÎNÉ

Socket.IO adresse plusieurs rooms en composant : `io.to(a).to(b).except(c).emit()`.
Le dépôt s'en sert partout où une audience dépasse une room — `emitToRooms`
(`emitConversationMemberCount.ts`), `conversationAudienceRooms`, les cinq
éventails de mutation de message, et désormais `commentActivityAudience`.

Les doubles de test, eux, s'écrivent presque toujours ainsi :

```ts
to: jest.fn().mockReturnValue({ emit, except: jest.fn().mockReturnValue({ emit }) })
```

**Il manque `.to` sur l'objet rendu.** Le premier maillon passe ; le deuxième
lève `TypeError: ... is not a function`.

### Pourquoi le symptôme ne ressemble pas à la cause

Ces émissions vivent dans un `try` — elles sont des canaux best-effort, par
décision écrite (« le message est déjà committé, une panne d'audience ne doit
pas rejeter »). **Le `throw` est donc avalé**, et ce que le témoin observe n'est
pas « la mauvaise room » :

| famille | ce que le témoin VOIT | ce qu'il en conclut |
|---|---|---|
| #23832 (`announceGuestDeparture`) | **zéro** émission | « le fanout n'émet rien » |
| #23833 (`CommentReactionHandler`) | une réponse d'**ERREUR** après l'ACK de succès | « le handler échoue » |

Dans les deux cas, le premier maillon a bien été appelé : **un témoin qui
assertait `io.to` avec la première room restait VERT.** C'est la forme la plus
coûteuse — le harnais rend un verdict, pas une erreur, et le verdict répond à une
autre question que celle posée.

### Et il ne se manifeste qu'au-dessus du cas minimal

À **une seule** room, la chaîne n'a qu'un maillon : tous les témoins existants
passent. Les six témoins de la sortie d'invité tournaient à un restant ; ils
n'ont jamais vu le défaut. Le dépôt connaît cette forme sous « un témoin de RANG
s'écrit sur un rang AUTRE que le premier » (leçon 261) — ici le « rang » est le
NOMBRE D'ADRESSES, qui n'est le sujet d'aucun témoin.

### Le remède

Écrire le double du contrat, pas du cas :

```ts
const rooms: string[] = [];
const excepted: string[] = [];
const chain = (): any => ({
  to: jest.fn((r: string) => { rooms.push(r); return chain(); }),
  except: jest.fn((r: string | string[]) => { excepted.push(...[r].flat()); return chain(); }),
  emit,
});
const to = jest.fn((r: string) => { rooms.push(r); return chain(); });
```

`rooms` accumule TOUTES les adresses de la chaîne : c'est la seule façon
d'asserter l'audience d'une émission qui en compose plusieurs, et ça rend
assertable la propriété « **une seule** émission » (Socket.IO ne dédoublonne par
socket que PAR ÉMISSION, donc deux appels `to` seraient deux copies pour qui est
dans les deux).

### La question à poser

Devant un double d'émetteur, ne pas demander « rend-il `emit` ? » mais
**« la production COMPOSE-t-elle son adresse, et mon double sait-il composer ? »**
— et, si la réponse est non, se rappeler que le témoin ne rougira pas pour cette
raison-là : il rougira pour une autre, ou pas du tout.

Détail : `tasks/realtime-sync-audit-2026-12-13-cycle294-23832.md`,
`tasks/realtime-sync-audit-2026-12-13-cycle296-23833.md`.
