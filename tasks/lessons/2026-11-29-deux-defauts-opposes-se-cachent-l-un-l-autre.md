## Deux défauts OPPOSÉS sur le même site se cachent l'un l'autre (#20857)

### Le fait

Deux canaux de diffusion portaient, sur la même ligne, une audience à la fois
trop ÉTROITE et trop LARGE :

```ts
targetWithout(this.io.to(ROOMS.conversation(id)), audience.exceptRooms)
```

- **trop étroite** : un lecteur revenu sur l'écran de liste a quitté la room du
  fil et garde la sienne — il ne recevait rien ;
- **trop large** : l'ensemble d'exclusion était VIDE sur le verdict nominal de
  la loi, donc la porte des liens n'était jamais interrogée — un invité au lien
  échu recevait tout.

### Pourquoi la paire est plus durable qu'un défaut seul

> **Chaque moitié rassure sur l'autre.** La présence d'un `except` fait lire le
> site comme GARDÉ. La portée étroite le fait lire comme PRUDENT. Un site qui
> porte les deux lectures à la fois n'invite personne à vérifier ni l'une ni
> l'autre.

Un défaut seul laisse une dissonance : une portée large sans exclusion a l'air
imprudent, une portée étroite sans raison a l'air arbitraire. La paire supprime
la dissonance — et c'est la dissonance qui fait ouvrir le fichier.

### La question qui l'attrape

Devant toute audience composée d'une adresse ET d'une exclusion, poser les deux
questions séparément, et ne pas laisser la réponse de l'une servir de réponse à
l'autre :

1. **l'adresse atteint-elle tout lecteur AUTORISÉ ?** (couverture)
2. **l'exclusion retire-t-elle tout lecteur NON autorisé ?** (confidentialité)

Et la seconde se pose contre **toutes** les lois qui refusent, pas seulement
celle que le site a sous la main : ici le plancher d'historique était interrogé,
la porte des liens jamais.

### Le corollaire sur les notes

La note qui tenait ces deux canaux en portée étroite disait « on veut l'audience
d'aujourd'hui, moins les exclus — jamais plus ». Elle avait DEUX torts, et le
second est le plus instructif :

- elle répondait à « élargir fuirait-il ? » et jamais à « la portée étroite
  perd-elle un lecteur autorisé ? » ;
- **sa prémisse était fausse dans l'autre sens** : « l'audience d'aujourd'hui »
  n'est pas l'audience AUTORISÉE, c'est l'audience qui se trouve être dans la
  room — laquelle contenait précisément l'invité que la porte des liens refuse.

> **« Jamais plus » décrit une intention de sécurité comme si c'était une
> spécification de couverture**, et ne tient ni l'une ni l'autre.
