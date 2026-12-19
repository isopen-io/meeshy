## Une justification qui a la FORME d'une mesure et le CONTENU d'une intuition est pire qu'une absence de justification

**Date** : 2026-11-29 · **Lot** : #20939, trouvé par son audit adversarial · **Mesuré**, pas supposé

### Le constat

Pour justifier de garder une posture fail-CLOSED dont le repli SOUS-compte, j'ai
écrit sur le site :

> « Pourquoi le repli garde ici la direction qu'ailleurs on refuse : l'erreur est
> BORNÉE par le nombre de candidats de la fenêtre (souvent zéro, parfois un), là
> où le zéro de #20825 et de #20873 effaçait une conversation ENTIÈRE. Une
> pastille à 7 au lieu de 8 n'est pas un effacement. »

J'ai demandé à l'audit de **mesurer la borne au lieu de me croire**. Les deux
termes sont faux :

| le terme | la mesure |
|---|---|
| « souvent zéro, parfois un » | `MESSAGE_CAPTURE_NOTICES_HOURLY` = 30/h, retenus 24 h ⇒ jusqu'à ~720 vivants ; et la fenêtre part du plancher le PLUS BAS, donc elle couvre presque toute la conversation |
| « 7 au lieu de 8 », donc pas un effacement | **100 %** : un éphémère capturé dont l'avis est le SEUL non-lu de son auteur fait tomber son compte de 1 à **0** — l'effacement exact que la phrase prétendait écarter |

### Pourquoi c'est pire que de n'avoir rien justifié

Une absence de justification laisse la question OUVERTE : le prochain lecteur la
pose. Une justification qui cite un mécanisme réel (le nombre de candidats de la
fenêtre) et une magnitude plausible (« 7 au lieu de 8 ») **la CLÔT** : elle a
tous les signes extérieurs d'une mesure — un mécanisme nommé, un ordre de
grandeur, une comparaison avec un cas connu — et aucun de ses termes n'avait été
compté.

C'est la règle du cycle 94 — *« un commentaire qui ÉNONCE une contrainte est une
AFFIRMATION, et se vérifie comme telle »* — commise dans le lot qui l'invoquait,
dans sa propre PR, contre le commentaire de quelqu'un d'autre.

### La règle

**Toute phrase qui BORNE un dommage est une mesure, et se compte.** Les trois
formes à reconnaître, parce qu'elles se déguisent en contexte et non en fait
technique :

- « l'erreur est bornée par X » ⇒ *combien vaut X au pire ?* (ici : le débit
  autorisé × la rétention, pas l'intuition du cas nominal)
- « c'est rare » ⇒ *qu'est-ce qui le rend rare, et ce garde-fou existe-t-il ?*
- « ce n'est pas un effacement » ⇒ *le rapport de l'erreur au TOTAL peut-il
  atteindre 1 ?* Une erreur absolue petite sur un total petit EST un effacement.

Et quand la posture est quand même la bonne — c'était le cas ici — **la trouver
une bonne raison n'est pas optionnel** : la vraie raison était qu'un avis compté
sans pouvoir être qualifié monte une pastille sur quelque chose que la liste
refuse de montrer, donc *que le défilement ne peut pas éteindre*. Elle est plus
forte que la fausse, et elle n'avait pas été cherchée parce que la fausse
suffisait à clore.

### Corollaire : demander la mesure, pas l'avis

Ce constat n'est pas venu d'une relecture mais d'une **consigne explicite** à
l'audit : « mesure cette borne au lieu de me croire ; si le sous-compte peut
atteindre le compte ENTIER, ma justification tombe ». Un audit à qui l'on
transmet sa conclusion la rapporte confirmée ; un audit à qui l'on transmet le
**prédicat à réfuter** la casse. Devant sa propre justification chiffrée, écrire
la condition qui l'invaliderait — et la faire mesurer.
