## Une règle écrite pour un SÉLECTEUR ne couvre pas la PROPRIÉTÉ

**Date** : 2026-12-18 · **Lot** : #24558 (cycle 306 bis) ·
**Famille** : leçon 261 — une énumération porte deux affirmations

**Ce qui s'est passé.** `dev` est passée au rouge sur « Web · gardes navigateur
(Playwright) · tranche 3 », quatre invariants rompus :
`chaque cible d'« Ajouter des membres » fait au moins 44 — [37,63]`.

La pastille mesurée déclare pourtant `minHeight: 44` et l'EST au repos. Ce qui
avait changé est le MOUVEMENT : `9a0038b0f` (#18318) lui pose une animation
d'entrée `--layer-scale: 0.85`, et `getBoundingClientRect()` rend la boîte
**TRANSFORMÉE** — `44 × 0,85 = 37,4`. Le garde mesurait juste après le clic qui
fait naître la pastille, donc pendant les 200 ms du `pop`.

**Et le dépôt avait déjà appris exactement cette leçon.** `reach-at-rest.mjs`
portait `modalesAuRepos` (#18362), dont le doc-comment dit la bonne phrase :

> « UNE MODALE QUI ENTRE N'EST PAS AU REPOS […] Relever pendant ce temps rendrait
> « hors viewport » un contrôle qui est en chemin. »

Son prédicat, lui, ne regardait que `cible.matches('dialog')`.

**La règle.**

> « Ce qui entre n'est pas au repos » est vrai de **tout élément qui se déclare
> en mouvement**. L'avoir écrit pour `dialog` l'a laissé faux pour la SECONDE
> famille d'éléments animés que le dépôt a introduite ensuite — les couches de
> `useLayerPresence` / `layerMotion` (#18327), qui posent `data-layer-motion`
> sur un menu, un bandeau, un toast, une liste flottante, une pastille.
>
> **Un sélecteur ferme la classe dans la langue où on l'a énoncée**, et le
> doc-comment juste au-dessus donne l'illusion du contraire : il énonce la
> PROPRIÉTÉ, pendant que le code n'en couvre qu'un cas. Devant une garde dont le
> commentaire est plus général que son sélecteur, demander : **quelles autres
> choses satisfont la phrase ?**

C'est la leçon 261 (« une énumération porte deux affirmations ») appliquée non à
une liste de sites mais à un **sélecteur CSS** — qui est une énumération déguisée
en expression.

**Ce qui rend ce cas particulièrement coûteux.** Le milestone « chaque bouton mène
quelque part et chaque apparition est animée » (#271) ARME la classe partout : il
ajoute des animations d'entrée à des surfaces qu'aucun garde n'attendait. Toute
mesure de cible prise juste après le geste qui crée l'élément devient fausse le
jour où cet élément entre en mouvement — et le rouge nomme alors le composant,
jamais le garde.

**Ce qu'il faut faire.**

1. **Élargir le site qui existait**, jamais contourner l'assertion. Ici
   `EN_MOUVEMENT = 'dialog, [data-layer-motion]'`, et `modalesAuRepos` devient
   `auRepos`, exportée pour qu'un gate puisse l'attendre avant ses propres
   mesures. Le prédicat passe de `matches` à `closest` : une animation ne vise
   pas toujours la racine de ce qui entre, et le sens est le sûr — on attend
   plus, jamais moins. **C'est cette moitié-là qui porte la leçon**, parce
   qu'elle sert les SEPT gates de `reachAtRest`, et non le seul site d'où le
   rouge est venu.
2. **Garder la borne de temps.** Une animation INFINIE (pulsation, indicateur
   d'attente) ne doit pas faire pendre un gate ; le délai est la seule borne qui
   ne demande pas de deviner lesquelles le sont.
3. **Ne pas assouplir l'assertion**, et le PROUVER. *(Au site d'où le rouge est
   venu, c'est finalement `offsetHeight` — la correction parallèle de `dev`,
   `5d0f6682d`, gardée à la fusion comme la directive l'exige — qui mesure.
   Elle répare le même défaut sans attente, mais ne voit plus une cible
   DURABLEMENT transformée : l'écart est écrit sur place et relevé en #24563.
   La mutation ci-dessous a été jouée sur la correction de la branche.)* Mutation : la pastille à
   `minHeight: 36` fait rendre `[36,63]` au garde et le fait rougir sur les
   quatre couples thème × gabarit. Le garde mesure désormais la vraie taille au
   repos, pas un artefact de transformation.
4. **Coupler les deux moitiés par un témoin.** Le composant qui se déclare en
   mouvement et le garde qui reconnaît cette déclaration pouvaient diverger en
   silence — c'est précisément ce qui est arrivé entre #18362 et #18318.
   `community-new-members.test.tsx` échoue maintenant si l'enveloppe de la
   pastille cesse de se déclarer, comme si quelqu'un resserre le sélecteur du
   garde.

**Et la leçon de MÉTHODE qui l'accompagne.** Ce rouge est arrivé sur une PR dont
le diff ne touchait aucun fichier web. La première question n'est pas « qu'ai-je
cassé ? » mais **« est-ce moi ? »**, et elle se répond par une comparaison de
verdicts, jamais par une lecture du diff : le même job était rouge sur `dev` au
SHA qui était sa tête quand la branche a été créée, avec les quatre invariants
identiques mot pour mot. « Mon diff ne touche pas cette zone » est un indice ;
« c'est rouge sur la base » est une preuve.

**Voisinage.**

- `tasks/lessons/2026-12-18-une-eviction-periodique-ne-rend-aucune-valeur-donc-aucune-valeur-ne-l-atteste.md`
  (même cycle) : l'autre moitié de la même journée — là un témoin qui ne peut pas
  tomber, ici une garde qui ne peut pas voir.
- `apps/web/scripts/lib/reach-at-rest.mjs` § « CE QUI ENTRE N'EST PAS AU REPOS » :
  la doctrine, à sa place.
