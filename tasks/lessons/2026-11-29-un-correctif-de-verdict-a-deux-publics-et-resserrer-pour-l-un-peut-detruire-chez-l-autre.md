## Un correctif de verdict a DEUX publics, et resserrer pour l'un peut détruire chez l'autre

**Date** : 2026-11-29 · **Lot** : #20873, trouvé par son audit adversarial · **Mesuré**, pas supposé

### Le constat

#20873 a fait passer les trois axes de comptage de non-lus de la porte de
COURTOISIE (qui avale sa panne et rend « ce lecteur ne masque rien ») à la porte
PROPAGEANTE, pour que leur panne atteigne le `catch` capable de dire
`complete: false`. Juste pour les cinq émetteurs de
`conversation:unread-updated`, qui savent se TAIRE.

**Destructeur pour l'autre public.** `GET /conversations` appelle la PROJECTION
`getUnreadCountsForUser`, qui jette le verdict, et lit `unreadCountMap.get(id) || 0`.
Côté web, `conversation.unreadCount ?? 0` alimente la liste ET la **pastille
d'icône d'application**, et la liste tourne en `staleTime: Infinity`. Le lot
échangeait donc :

| avant le lot | après le lot |
|---|---|
| un badge un peu trop HAUT, qui s'éteint au premier défilement (le plancher de lecture avance au-delà des messages masqués) | **ZÉRO partout, pastille d'icône effacée, et rien ne les remet** |

C'est la direction COLLANTE que #20825 existe pour fermer, réintroduite par le
correctif de #20873 une couche plus bas.

### Ce qui aurait dû l'attraper, et l'a attrapé

Deux choses, toutes deux déjà dans le dépôt :

1. **Le type le DISAIT.** `unreadVerdict.ts` § « Pourquoi `complete` et pas
   `null` » : « les deux moitiés sont utiles à deux publics DIFFÉRENTS […] les
   lectures REST et la liste veulent le repli d'AFFICHAGE (des zéros, mêmes
   clés — **rien ne change pour elles**) ». Le lot a lu ce paragraphe comme une
   description du cas nominal ; c'est un CONTRAT.
2. **Un témoin l'attestait**, et il était hors de l'énumération de l'issue —
   « sert le compte non filtré si la lecture du masquage échoue »
   (`MessageReadStatusService.personalHiding.test.ts`). L'issue nommait deux
   témoins à réécrire ; il y en avait trois, et le troisième n'était pas un
   témoin de défaut : c'était le témoin du CONTRAT. **Leçon 261 appliquée à
   l'énumération d'une issue** — « ces témoins gèlent le défaut » est
   vérifiable, « ce sont les témoins qui le gèlent » ne l'avait pas été.

### La règle

**Servir et dire ne sont pas exclusifs, et un verdict ne doit jamais coûter son
repli.** La forme juste est une porte qui rend `{ proven, value }` — la valeur
étant le repli d'affichage, identique à celui de la courtoisie — dont la porte
de courtoisie devient la **PROJECTION** (le verdict jeté), exactement comme
`computeUnreadCounts` projette `measureUnreadCounts`. Un seul `catch` par
module, donc un repli qui ne peut plus diverger entre les deux phrases.

La question à poser à tout resserrement de posture d'échec :

> **Qui lit ce verdict, et qui le JETTE ?** Celui qui le jette ne peut pas se
> taire : il reçoit la valeur, quelle qu'elle soit. Changer ce qu'il reçoit est
> un changement de produit, pas un détail d'implémentation.

### Deux corollaires de GRAIN, mesurés dans le même audit

- **Un verdict GLOBAL sur une lecture PARTIELLE punit ceux qu'elle ne
  concernait pas.** La lecture du masquage filtre les `userId` nuls *avant* de
  requêter : un invité de lien de partage n'a aucune ligne à lire, et
  `NO_PERSONAL_HIDING` est son masquage VRAI que la requête réponde ou non. Le
  marquer non prouvé retirait sa pastille à toute cette population — celle dont
  `services/gateway/CLAUDE.md` dit qu'elle n'a « aucun recours sur iOS/Android »
  — pour une panne qui ne la regardait pas.
- **Un émetteur qui lit `complete` sans lire `unproven` rend le grain
  inutile.** `emitUnreadCountsToRecipients` était tout-ou-rien ; affiner le
  verdict en amont n'aurait rien changé. C'est la forme du cycle 122 (« qui
  AFFICHE ce que le résolveur élit ? ») appliquée à un verdict : **affiner un
  grain sans affiner son consommateur ne livre rien.**
