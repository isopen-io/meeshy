# Cycle 268 — une audience illisible ne se fait plus passer pour une audience VIDE (#23478)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-u5udmv` ·
**`dev` contenue** : `f63fa7616` · **Issue** : #23478 ·
**Milestone** : « Un contenu qui disparaît ne sort jamais de Meeshy : ni
transfert libre, ni enregistrement, ni capture » · **Instruit par** : #23402,
#23409 (dont ce défaut est le troisième exemplaire du motif) et le cycle 267

## Comment ce cycle a choisi son lot

`dev` VERTE (`node scripts/ci/dev-verte.mjs` : verdict `success` du 16:55 UTC sur
`a7530cdc`, deux commits plus bas que la tête). #23478 LIBRE par issue
(`lot-libre.mjs`), sans milestone — placée dans le 151 avant la première ligne,
parce que son résultat EST celui du milestone : ce qu'on capture ne sort pas de
Meeshy sans que la victime l'apprenne.

## Le défaut, et pourquoi il était invisible

`captureNoticeAudience` enveloppait sa lecture de `participant.findMany` dans un
`try` dont le `catch` rendait `[]`. Un `[]` n'est pas une erreur : c'est une
audience parfaitement plausible. L'avis de capture était donc **écrit et remis à
personne**, avec `recipients: []` et `unreadRecipients: []`.

Il se produisait **aujourd'hui, dans un témoin VERT** : le double `participant`
de `ContentCaptureHandler.test.ts` ne portait que `findFirst`, donc la lecture
jetait `prisma.participant.findMany is not a function`, et le témoin passait
quand même — il assertait `h.broadcasts.toHaveLength(1)`, et le `deliver` du
harnais empilait `message` **sans jamais regarder `recipients`**.

## La loi était ÉCRITE au-dessus du défaut

Le doc-comment de la fonction énonce : « chaque lecture qui échoue retire ceux
dont elle décidait — **jamais les deux intéressés** ». Les trois autres lectures
la respectent (plancher par index, liens par participant, masquage par
utilisateur). La PREMIÈRE la violait, et elle les retirait tous.

> **Une loi écrite au-dessus d'une fonction ne s'applique qu'aux lectures que
> son auteur avait en tête.** Celle qui ouvre la fonction ne ressemble pas à
> « une lecture qui décide de quelqu'un » : elle ressemble à la fonction
> elle-même. C'est ce qui l'a tenue hors du champ de sa propre règle.

## Ce que le lot fait

1. **Un défaut du CODE REMONTE** — la règle de `readEvidence` (#23409), portée à
   l'audience. `isProgrammingError` quitte `contentCaptureNotices.ts` pour un
   **site unique** (`services/messaging/programmingError.ts`), avec son
   argumentaire entier : une règle qu'il faut retaper à chaque site est une
   règle qu'un site finira par ne pas avoir.
2. **Une PANNE de lecture rend un état DISTINCT de l'audience vide** —
   `{ complete, recipients }`, et `complete: false` sert les deux intéressés par
   une lecture **bornée à deux identifiants**, sur la MÊME loi de participation
   vivante (`liveParticipation`, site unique des deux requêtes). Elle est
   strictement plus étroite que celle qui vient de tomber — pas de jointure de
   plancher, deux lignes par identifiant — donc elle peut aboutir là où l'autre
   échoue. **La victime reçoit son avis et son non-lu.**
3. **Le repli PROPAGE sa propre panne** plutôt que de rendre `[]` : sans quoi il
   réinstallerait, un cran plus bas, le déguisement qu'il existe pour défaire.
   L'appelant distingue alors une levée (« written but not delivered ») d'une
   remise.
4. **`isAnnouncementChannel` garde son `catch(() => true)`, et sa raison est
   désormais écrite sur le site** : ce sens réserve l'avis aux modérateurs, et
   les deux intéressés sont servis AVANT ce filtre. Le sens inverse servirait
   l'avis à toute la salle d'un canal qui ne doit pas le voir. (Le témoin
   existait déjà ; il gèle désormais une décision écrite.)
5. **Le double `participant` du harnais HONORE sa clause** (`matchesMongoWhere`),
   comme l'annonce l'en-tête du fichier de témoins depuis toujours : sans cela,
   le repli pourrait nommer un banni sans qu'un seul témoin tombe.

## Preuve

| gate | résultat |
|---|---|
| `captureNoticeVisibility.test.ts` | **40 pass** (5 témoins neufs) ; RED d'abord : 14 rouges |
| `ContentCaptureHandler.test.ts` | **9 pass** (1 témoin neuf qui assert les DESTINATAIRES) ; RED d'abord : le témoin historique tombait, l'avis n'atteignant personne |
| les 207 suites qui nomment la capture | **205 passed** ; les 2 rouges sont `heif-convert` ABSENT du conteneur (documenté) |
| `tsc --noEmit` passerelle | vert |
| budgets de fichier | `captureNoticeVisibility.ts` 583 → 646 ; `contentCaptureNotices.ts` 954 → **911** (l'extraction en retire) |

### Les trois mutations, chacune prouvée ROUGE

| mutation | ce qui tombe |
|---|---|
| le `catch` rend de nouveau `{ complete: true, recipients: [] }` | 3 témoins |
| le relèvement du défaut de CODE retiré | 1 témoin |
| le repli oublie `liveParticipation` | 1 témoin |

## Ce que ce lot ne ferme pas

- **#23408** — qualifier le verdict `already-noticed`, cinq situations sous un
  nom.
- **#23406** — le jeton horaire de `noticeOne` laissé consommé sur un échec
  d'écriture (famille `givenBackOnFailure`, pas famille idempotence).
- **#23447** — les trois familles de budget aînées, dont `capture-budget`, à
  migrer vers le cœur `undoable-socket-budget`.
