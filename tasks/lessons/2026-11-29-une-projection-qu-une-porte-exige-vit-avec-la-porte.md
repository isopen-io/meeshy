## Une projection qu'une porte EXIGE vit AVEC la porte — recopiée chez l'appelant, elle devient un no-op que rien ne voit

**Mesuré le 2026-11-29**, audit adversarial de #20906, constat C1 — le plus cher
du lot, et il portait contre une affirmation du lot lui-même.

`withoutClosedShareLinks` juge le lien d'entrée d'un lecteur. Elle lit ce lien
par `guestShareLinkId`, qui prend la colonne de la participation **ou, en
REPLI, `anonymousSession.shareLinkId`**. Le lot a élargi à la main les `select`
de ses trois appelants socket, en y mettant `shareLinkId` et `joinedAt`, et a
écrit dans son journal que « le lien se lit avec le repli ».

Aucune des trois projections ne demandait `anonymousSession`. Un champ non
projeté vaut `undefined` : **le repli ne se déclenchait jamais**, la ligne était
« sans lien », donc admise — les quatre morts du lien comprises. La forme « id du
lien sur la seule session » vit en production : `historyFloor.ts` la documente,
et le service de nettoyage des liens échus la PAGINE explicitement.

### Trois gardes ont manqué ENSEMBLE, et elles sont indépendantes

| ce qui aurait dû voir | pourquoi il n'a rien vu |
|---|---|
| `tsc` | la projection n'était liée à aucun type — `AdmittedRoomTarget` ne déclarait que `shareLinkId` |
| le double de test partagé | **AVEUGLE au `select`** : il rend la ligne entière quoi que la production projette |
| les témoins | aucun ne portait sur la projection — mutation mesurée : retirer `joinedAt` de deux des trois `select` ne faisait tomber **aucun** témoin |

> **Un double aveugle au `select` ne peut, PAR CONSTRUCTION, pas voir une
> projection manquante.** Il ne couvre pas mal cette classe de défaut : il la
> certifie absente sans la regarder. (#20917 renverse le défaut, avec le compte
> de ce qui tombe.)

### La réparation n'est pas « ajouter la colonne »

C'est de **déplacer la projection chez la porte** et de la rendre obligatoire
par le TYPE :

```ts
export const LINKED_READER_SELECT = { type: true, shareLinkId: true, joinedAt: true,
  anonymousSession: { select: { shareLinkId: true } } } as const;
export type LinkedReaderRow = GuestShareLinkRow & { readonly type: string | null; readonly joinedAt: Date | null };
```

Mesuré : là où la charge Prisma s'infère (`findMany` direct), retirer une colonne
rend désormais `TS2345 — Property 'type' is missing`. Là où l'appelant passe un
générique EXPLICITE (`scanLiveParticipants<Row>`), le type est une AFFIRMATION et
non une preuve : ces sites-là se gardent par un témoin dont le double APPLIQUE le
`select`, pas par le compilateur.

> **Avant d'écrire qu'un repli fonctionne, remonter au `select` qui alimente la
> ligne.** Un repli est du code qui a l'air de marcher : il compile, il se lit
> bien, et son absence d'effet ne produit aucun symptôme — juste une porte qui
> admet.

### Le piège de forme qui a failli s'ajouter au correctif

Fusionner deux projections par spread n'est pas commutatif : la clé du dernier
spread GAGNE. `HISTORY_FLOOR_PARTICIPANT_SELECT` demande
`anonymousSession: { select: { rights, shareLinkId } }`, la porte
`{ shareLinkId }` seul — spreader la porte en second **retirait `rights`**, donc
rendait `undefined` le droit d'historique, donc fermait un plancher qui ne devait
pas l'être. Le plus RICHE passe en dernier, et c'est à écrire sur le site.

Détail : `tasks/realtime-sync-audit-2026-11-29-20906.md` § Addendum.
