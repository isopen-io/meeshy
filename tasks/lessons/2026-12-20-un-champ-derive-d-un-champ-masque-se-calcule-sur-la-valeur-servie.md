## 2026-12-20 — Un champ DÉRIVÉ d'un champ masqué se calcule sur la valeur SERVIE, et un compte restreint ne garde pas un dénominateur restreint

**Date** : 2026-12-20 · **Lot** : PR #25212 (#25121, #25170, #25217, milestone
379, mode fantôme) · **Source** : audit adversarial du lot, rendu BLOQUANT avant
fusion.

### Ce qui s'est passé

Le lot retenait l'heure de LECTURE d'un pair en mode fantôme. Trois sites
(résumés, fiche des vues, détail par participant) la masquaient correctement.
Tous les trois calculaient pourtant l'heure de REMISE par un repli, « on ne lit
pas ce qu'on n'a pas reçu » : sans preuve de remise, la remise vaut la lecture.
Le repli recevait l'heure de lecture VRAIE, et le masque passait après.

Résultat : chez un lecteur à qui la lecture était tue, l'instant exact de la
lecture ressortait sous le nom « remis à ».

Le même audit a trouvé le symétrique sur les compteurs. Un lecteur fantôme ne
compte que ses Sangs, et le dénominateur avait été réduit avec le numérateur :
un Sang sur quatre destinataires donnait `1 sur 1`. Les deux clients comparent
`readCount >= recipientCount` : la coche affichait « lu par tous ».

### Les deux leçons

> **Un masque se pose AVANT toute dérivation, jamais après.** Dès qu'un champ
> servi se calcule à partir d'un champ gardé (repli, cascade, minimum, « à
> tous »), il se calcule sur la valeur SERVIE. Masquer la source et laisser le
> dérivé lire la vraie valeur déplace la fuite d'un nom de champ à son voisin.

> **Restreindre un compte ne restreint pas son dénominateur.** Si le lecteur ne
> voit qu'un sous-ensemble, le numérateur est celui du sous-ensemble et le
> dénominateur reste l'audience entière. Sinon « tous » veut dire « tous ceux
> que je vois », et le client l'affiche comme « tous ».

C'est la question du Prisme, cycle 123, sur une garde de confidentialité :
*que part-il À CÔTÉ de ce que je viens de garder ?* Ici, ce qui part à côté ne
se trouve pas dans la charge. Il se trouve dans le CALCUL.

### Comment l'appliquer

- Devant un champ masqué, chercher par son nom **tout ce qui le LIT dans la
  même fonction**, et vérifier que chaque lecteur reçoit la valeur d'après le
  masque. Trois sites sur trois portaient le même ordre : la forme se copie.
- Devant un compteur filtré, ouvrir le **client** et lire comment il décide de
  « tous ». Le serveur ne sait pas que `1 sur 1` s'affichera comme un absolu.
- Un témoin de masque assert sur **tous les champs de la ligne servie**, pas
  sur le seul champ masqué. Les témoins du lot vérifiaient `readAt: null` et ne
  regardaient pas `receivedAt`.

### Et une troisième, de méthode

Le lot était vert sur son « voisinage » de suites, choisi par noms. Une suite
de route (`messages-routes.test.ts`) figeait l'ancien appel sans lecteur et
serait tombée en CI de `dev`. Elle a paru en sélectionnant les suites **par
contenu** (tout fichier de test qui cite un symbole touché), soit 191 suites au
lieu de 31.

> **Le voisinage d'un lot se dérive des symboles qu'il touche, pas des noms de
> fichiers auxquels on pense.** C'est la règle des cliquets transverses (#23775)
> portée aux doubles : un double qui fige les arguments d'un appel vit dans la
> suite de l'APPELANT, dont le nom ne parle pas du lot.
