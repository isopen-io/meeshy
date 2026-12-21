## Un numéro d'issue ne s'écrit qu'APRÈS que l'issue existe

**Date** : 2026-12-13 · **Lot** : #23711 (cycle 285) · **Famille** : les
références croisées périmées

### Ce qui s'est passé

#23711 portait, parmi ses critères de fin, la correction d'un **pointeur faux** :
`services/gateway/src/services/liveLocation/liveLocationCut.ts` envoyait depuis
#16794 chercher « le canal partagé, sur le patron de `talkie:cut:<de>:<vers>` ;
il est suivi par **#16800** ». #16800 est fermée, et elle a tranché l'AUTRE forme
— l'exclusion par identité, « la seule qui soit réellement sans état ». Un
lecteur envoyé là n'y trouve pas son sujet. L'issue en tirait la bonne leçon :

> Une référence croisée vers une issue est une affirmation sur son CONTENU, pas
> seulement sur son numéro. Celle-ci était juste le jour où elle a été écrite, et
> l'issue a tranché autre chose — le pointeur a survécu à son sujet.

**Dans le même lot, en écrivant l'en-tête du module neuf, j'ai posé « il est
mesuré et suivi (#23720) » avant d'ouvrir l'issue. Elle a reçu le numéro
23721.**

Rattrapé parce que `gh` imprime le numéro rendu, donc l'écart a sauté aux yeux —
par chance, pas par méthode.

### Pourquoi c'est arrivé

Pas par distraction. Un numéro d'issue **ressemble à une donnée stable** : il est
court, il est de la même forme que les dizaines d'autres que le fichier cite, et
les trois issues précédentes du dépôt s'étaient suivies. L'écrire au moment où on
écrit la phrase qui le contient est l'ordre NATUREL de rédaction — la phrase a
besoin du numéro pour être finie, et l'issue, elle, a besoin de la phrase pour
être écrite.

C'est la même mécanique que le pointeur de #16800 : le numéro était vrai, ou
plausible, **au moment où la main l'a écrit**. Rien, ensuite, ne demande à le
vérifier — un `#23720` ne porte aucune marque qui dise « celui-là a été devinÉ ».

### La règle

**Ouvrir l'issue d'abord, lire le numéro RENDU, puis écrire la phrase.**

Un numéro deviné est indiscernable d'un numéro vérifié, et les deux coûts du
dépôt sont déjà mesurés : envoyer un lecteur chez la mauvaise issue (#23711 § « la
correction d'une référence FAUSSE »), et laisser un pointeur survivre à son sujet.

Corollaire pratique : quand le texte doit être écrit avant l'issue (un en-tête
qu'on rédige en concevant), laisser un marqueur qui ne peut PAS passer pour un
numéro — jamais un `#` suivi d'un nombre plausible.

### Et c'est arrivé UNE SECONDE FOIS, dans la session qui écrivait cette leçon

Deux heures plus tard, en corrigeant les affirmations que l'audit adversarial du
même lot venait de casser, j'ai écrit `#23723` dans trois sites de code pour
l'issue du GPS client **avant de l'ouvrir**. Elle a reçu le numéro **23727**.

La leçon était écrite, indexée dans la carte, et committée. Elle n'a pas suffi,
et c'est le fait le plus utile de cette fiche : **la pression qui produit
l'erreur est structurelle** — la phrase a besoin du numéro pour être finie,
l'issue a besoin de la phrase pour être écrite, et l'ordre naturel de rédaction
est donc le mauvais. Connaître la règle ne change pas cet ordre ; seule une
étape mécanique le change.

> **Une règle qui dépend de ma vigilance au moment précis où la rédaction me
> pousse dans l'autre sens n'est pas une garde, c'est un vœu.** Le dépôt le dit
> déjà d'une autre façon — « une règle ne se propage pas depuis son énoncé : elle
> vaut là où quelqu'un l'a récitée ». Ici l'auteur de l'énoncé est celui qui l'a
> enfreint, trente minutes après.

Ce qui aurait marché, et qui est désormais la consigne : **ouvrir l'issue AVANT
d'écrire la phrase qui la cite**, même quand c'est la phrase qui fait découvrir
qu'il faut une issue. Le coût est un aller-retour ; le coût de l'autre ordre est
un pointeur faux dans du code, c'est-à-dire exactement ce que #23711 avait pour
mandat de corriger ailleurs.

### Et la règle générale dont elle est un cas

> **Écrire une règle ne l'applique pas au lot qui l'écrit.** La relire contre son
> propre diff est une étape, pas une évidence.

Le dépôt la porte déjà, mesurée sur un autre lot (`services/gateway/CLAUDE.md`
§ « une audience de diffusion lit la participation VIVANTE » : « le lot a commis,
dans le même commit, l'erreur qu'il venait de documenter deux paragraphes plus
haut »). Elle vient de se vérifier une fois de plus, sur une règle plus simple et
dans un lot plus court — ce qui est l'argument le plus fort pour l'étape
mécanique.
