# Cycle 290 — un démarrage préempte le partage du même compte hébergé ailleurs (#23721)

## D'où vient ce lot

Du cycle 289 (#23722), dont le journal nommait #23721 comme adjacent : « deux
nœuds hébergeant chacun une session de la même paire verront les deux filtres se
fermer (juste) et les deux épingles se rétracter ». C'est le jumeau de #23711
côté DÉPART, et le huitième lot de la famille du constat C8 de #21081.

## La seule chose importante que ce lot a apprise

**La prémisse de l'issue était fausse, et sa correction rend le défaut PLUS NET.**

#23721 annonce « un arrivant reçoit DEUX `location:live-started` pour le même
`userId`, et l'ordre dépend de celui que `fetchSockets()` rend — donc non
déterministe ». Mesuré : **faux sur une grappe à deux nœuds.**
`LiveLocationReplay._liveSessionsOf` dédoublonne par `userId` et pose le LOCAL
d'abord, avec sa raison écrite sur place — « sans cette clé, un partage local
serait rejoué deux fois », la lecture de grappe rendant aussi ses propres sockets.

Le défaut réel :

| qui sert l'arrivant | ce qu'il recevait |
|---|---|
| le nœud de l'appareil 2 (frais) | la position VIVANTE — **correct par accident** |
| **le nœud de l'appareil 1 (périmé)** | **la position FIGÉE, déterministement** |
| un TROISIÈME nœud | ce que la grappe rend en premier — là seulement, non déterministe |

> **Une clé de déduplication posée pour une autre raison peut masquer le symptôme
> qu'une issue annonce tout en laissant vivre son voisin.** Ici elle échange
> « deux épingles » contre « l'épingle dépend du nœud qui te sert », qui est pire :
> un symptôme non déterministe se remarque, un symptôme déterministe-mais-faux
> ressemble à une donnée.

Et le coût de ne pas l'avoir vérifiée se serait payé au TÉMOIN, pas au code : le
premier jet de la suite assertait « deux épingles », et il serait passé au ROUGE
pour une raison étrangère au lot — ou, pire, au VERT après un correctif qui ne
corrige pas ce qu'il croit.

## Les deux autres choses

### 1. La forme JUSTE existait déjà, et c'est son SILENCE qui la qualifie

L'issue laissait la question ouverte : « il n'est pas certain qu'un `stopped` soit
souhaitable, il arriverait APRÈS ». La réponse est que la forme `stopped` de
#23711 ferme **sans diffuser**, et son doc-comment dit pourquoi (« rediffuser
annoncerait deux fois la même fin »). Un `stopped` diffusé arriverait après le
`started` du démarrage et retirerait l'épingle qu'on vient de poser — donc le
silence n'est pas une économie, c'est la propriété qui rend cette forme correcte
ici. Aucune cinquième forme à inventer.

La convergence de l'épingle est portée par le `started`, que les clients rangent
par `userId` de pair distant.

### 2. Le relais va au VERBE, même quand la boucle est inatteignable

`_openSession` n'est atteignable par aucun ordre aujourd'hui, donc y poser le
relais ne boucherait rien. **La règle ne se relâche pas sur une propriété
d'atteignabilité qu'un lot suivant peut changer** — et le cycle 289 vient
précisément de montrer qu'un lot peut ajouter un effet qui change la donne.

## Gates

- `npx tsc --noEmit` : 0.
- Famille `LocationHandler` / `liveLocation` : **16 suites / 220 témoins** verts.
- Famille `socketio` entière : **389 suites / 4 866 témoins** verts.
- **8 témoins neufs**, dont **trois attestent le comportement d'AVANT le lot**
  (sans canal : l'hôte de l'entrée périmée sert la position figée, et son terme
  retire le partage vivant).
- **ROUGE PROUVÉ trois fois** : aucun relais ⇒ 3 · la forme DIFFUSE
  (`expire-member`) au lieu de fermer en silence ⇒ 2 · l'ordre nomme la mauvaise
  conversation ⇒ 3.

## Ce qui reste, nommé

- **#23727** — aucun client ne coupe son GPS sur une rétractation, et le lot est
  **inaccessible tant que la CI des PR est gelée** : voir #23768, ouverte par ce
  cycle.
- **#23699** reste le dernier suivi ouvert de la famille #23599, et reste LATENT.
- **#23692** reste ouverte par décision mesurée.
