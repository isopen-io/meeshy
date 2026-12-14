## Écrire une règle ne l'applique pas au lot qui l'écrit (2026-12-12, #23487, #23493)

*2026-12-12, cycle 255 — quatre heures après avoir écrit la leçon que ce lot a violée.*

### Ce qui s'est passé

J'ai écrit cette nuit, en livrant #23475 :

> **Une correction systémique se mesure sur ce qu'elle PREND à ceux qui ne demandaient
> rien.** La question à poser à toute ligne qui « protège tout le monde » est : *qui,
> aujourd'hui, DÉPEND de ce que cette ligne va changer ?*

Puis, deux lots plus tard (#23487), j'ai corrigé un témoin en écrivant un singleton
partagé — `sessionStore.setState({ session: LECTEUR })` — **dans le corps du témoin, sans
rien restaurer.** Le magasin restait authentifié sur `u-moi` pour **tous les fichiers
suivants du processus**.

`appQueryClient` s'abonne à `sessionStore` et vide TOUT le cache à chaque changement
d'identité (`client.clear()`). Un témoin « CACHE D'ABORD » qui ensemençait son cache
rendait donc un squelette. Il était **vert sur les deux runs précédents** ; il est tombé
sur le premier commit portant mon correctif.

### La leçon

> **Écrire une règle ne l'applique pas au lot qui l'écrit.** Une règle fraîchement
> formulée se sent acquise — c'est l'inverse : elle n'a pas encore d'habitude pour la
> porter, et le lot qui la formule est le moins protégé de tous, parce qu'il est occupé à
> la FORMULER.
>
> La relire contre son propre diff est une ÉTAPE, pas une évidence. Elle tient en une
> question, posée avant de pousser : **« la règle que je viens d'écrire, mon diff la
> respecte-t-il ? »**

Le dépôt connaissait déjà cette forme. `services/gateway/CLAUDE.md` la porte, mesurée sur
un autre lot :

> « le lot a commis, dans le même commit, l'erreur qu'il venait de documenter deux
> paragraphes plus haut. »

Je l'ai lue cette nuit. Ça n'a rien changé : **savoir qu'un piège existe n'est pas
l'éviter**, et la seule chose qui l'évite est une relecture du diff contre la règle.

### Ce que le correctif ajoute, et ce qu'il n'ajoute pas

L'écriture vit au **BORD du fichier** (`beforeAll`) et se **rend** (`afterAll`) : le
magasin est laissé tel qu'il a été trouvé. Mesuré dans les deux sens — sans la
restitution, un fichier voisin voit `authenticated` ; avec elle, `anonymous`, comme avant.

**Et le lot DIT ce qu'il ne ferme pas**, parce qu'un correctif qui se présente comme
complet est pire qu'un correctif borné : les deux transitions d'identité qu'il provoque
vident encore le cache partagé, donc un fichier qui ensemence `appQueryClient` et
CHEVAUCHE celui-ci reste exposé. Le chevauchement existe (#21431). **Fermer la classe
demande un cliquet, pas un épinglage de plus** — c'est #23488, et le doc-comment du témoin
le renvoie là.

### Le compte de la nuit, parce qu'il dit quelque chose

Trois des sept lots de cette session étaient des corrections de mes propres lots de la
même session : un diagnostic faux (#23487 ← #23475), une régression de forme (#23490 ←
#23474), et celle-ci (#23493 ← #23487). Chacune a été trouvée par le verdict de CI
SUIVANT, jamais par moi.

> **Quand le seul détecteur d'erreur disponible est « fusionner et voir », le taux
> d'erreur qu'on observe n'est pas le taux d'erreur qu'on commet : c'est le taux qu'une
> boucle d'une demi-heure laisse passer.** C'est l'argument le plus concret pour #23473 —
> aucun canal de verdict de ce dépôt ne fonctionne — et il ne vient pas d'une statistique
> sur les runs, mais de trois corrections dans une nuit.
