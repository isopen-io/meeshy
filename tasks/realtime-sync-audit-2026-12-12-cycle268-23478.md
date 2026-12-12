# Cycle 268 — une audience illisible ne se fait plus passer pour une audience vide (#23478)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-u5udmv` ·
**`dev` contenue** : `f63fa7616` (verdict VERT du 2026-12-12T16:55Z sur `a7530cdc`)
· **Issue** : #23478 · **Milestone** : « Un contenu qui disparaît ne sort jamais
de Meeshy : ni transfert libre, ni enregistrement, ni capture »

## Le lot, avant la première ligne

`captureNoticeAudience` enveloppe sa lecture de `participant.findMany` dans un
`try` dont le `catch` rend `[]`. Un `[]` est une audience parfaitement
plausible : l'avis de capture est donc ÉCRIT et remis à PERSONNE, et la victime
n'apprend rien — le préjudice exact de #9617.

La fonction DÉCLARE pourtant sa loi dans son propre doc-comment : « chaque
lecture qui échoue retire ceux dont elle décidait — **jamais les deux
intéressés** ». Les trois autres lectures de la fonction la respectent ; la
PREMIÈRE la viole, et elle les retire tous.

## Ce que ce cycle va prouver

1. Un défaut de CODE sous cette lecture REMONTE (même règle que `readEvidence`,
   #23409) — c'est lui qui vit aujourd'hui dans trois témoins VERTS.
2. Une PANNE de lecture rend un état DISTINCT de l'audience vide, et sert les
   deux intéressés — donc l'auteur du message capturé reçoit son avis et son
   non-lu.
3. Le témoin assert les DESTINATAIRES, jamais le nombre d'appels à `deliver`.
