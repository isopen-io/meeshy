## Une boucle de reprise ne soigne qu'une panne transitoire — et elle déguise les autres

**Date** : 2026-12-12 · **Issue** : #23474 · **Cycle** : 249 ·
**Mesuré sur** : run 48906417174 (`dev` à `618edfbb`), job `Tests · gateway · tranche 3/3`

### Ce qui s'est passé

`dev` rouge, et **aucun témoin du dépôt joué**. Le job meurt à son étape
d'installation système :

```
Err:6 https://packages.microsoft.com/ubuntu/24.04/prod noble InRelease
  403  Forbidden [IP: 13.107.246.40 443]
E: The repository '…/prod noble InRelease' is no longer signed.
```

Les vingt-trois listes Ubuntu sont toutes `Hit`/`Get`. `packages.microsoft.com` est une
source que **l'image du runner GitHub embarque** et dont ce job n'installe rien. Son 403
fait sortir `apt-get update` en 1.

Et au-dessus, une boucle de reprise — posée par #21126 pour un miroir qui CALE (run
42104330831 : 19 min sur 97 paquets) — rejoue **trois fois le même refus**. Trente
secondes de plus, puis exactement le même rouge.

### La leçon

**Une boucle de reprise encode une hypothèse sur la nature de la panne, et cette
hypothèse ne se relit nulle part.** Celle-ci disait « le réseau hésite » ; devant un
refus de PRINCIPE elle ne pouvait que retarder le verdict. Pire : elle le MASQUE. Le
rouge qu'elle rend ressemble à une infrastructure capricieuse — trois tentatives, trois
échecs, « ça devrait repasser » — alors que la cause était stable et nommée dès la
première ligne de la trace.

Le correctif n'était pas une quatrième tentative. C'était de remarquer que **le code de
sortie de `apt-get update` n'est pas le contrat de l'étape.** Le contrat est « les cinq
binaires sont là », et il était déjà prouvé douze lignes plus bas (`ffprobe -version`,
`command -v heif-convert`, `command -v redis-server`). Le rafraîchissement des listes en
est un MOYEN. Un moyen qui vote fait du bruit avec la voix d'un verdict.

> Devant une boucle de reprise qui rend rouge, la question n'est pas « combien de
> tentatives faut-il ? » mais **« de quoi cette étape est-elle vraiment responsable, et
> qui d'autre en vote ? »**

### Le piège de la correction

La correction évidente était `rm /etc/apt/sources.list.d/microsoft*.list`. Elle marchait
aujourd'hui, et elle ouvrait une **énumération** — « voici LES dépôts qui peuvent
tomber » (leçon 261) — à tenir à jour par quelqu'un qui n'existe pas. On ne liste pas les
tiers : **on cesse de leur laisser le verdict.** Le site unique
(`scripts/ci/apt-install.sh`) ne nomme aucun dépôt.

Et une seconde tentation, plus discrète : le site unique allait imposer
`--no-install-recommends` à tous ses appelants, parce que c'est ce que faisaient les deux
étapes qui saignaient. Les quatre étapes traducteur ne le demandaient pas. **Un site
unique hérite du contrat de ses appelants ; il ne leur impose pas celui du premier qu'il
a servi.** Les options restent de tête, passées par chacun.

### Ce qui garde la propriété

`scripts/__tests__/apt-install.test.mjs` — sept témoins qui jouent le script POUR DE
VRAI derrière un `sudo`/`apt-get`/`dpkg`/`sleep` de sonde. **Deux sont rouges sur la
sémantique d'avant** (remise pour le vérifier) : c'est ce qui prouve qu'ils discriminent.
Le septième est le cliquet — aucun workflow n'appelle plus `apt-get` en direct, 12 appels
avant, 0 après — parce qu'un site unique sans appelant est vert, présent, et inutile.
