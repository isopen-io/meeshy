## Un plafond absolu arbitré sur un matériau tient, sur un autre, par la POSITION du texte (2026-12-26, #26599)

**Le fait.** Le gate de la bande du composeur (`check-composer-band.mjs`) a rougi sur la
porte du micro — écart moyen 4,5 pour un plafond de 3 — dans un lot qui ne touchait
ni le verre ni la bande, seulement le rythme vertical du fil. Mesuré sur `dev`
(`1ac40a2b677`) et sur le lot, même paragraphe, même porte :

| | écart moyen (fuite) | même texte sans le verre (signal) | fuite ÷ signal |
|---|---|---|---|
| `dev` | 1,52 | 10,31 | 0,15 |
| lot | 4,49 | 21,44 | 0,21 |

Le verre laisse passer la même part ; c'est l'encre sous le carré inscrit qui a doublé.
Le geste remonte le fil par pas de 90 px : le nouveau rythme déplace de 26 px l'endroit
où il s'arrête, et « À demain. » passe d'un chevauchement du bord de la porte à un
recouvrement complet.

**La règle.**

> Un plafond arbitré sur une mesure vaut pour le MATÉRIAU mesuré. Quand un gate est
> étendu à un autre matériau, on re-mesure la grandeur que ce matériau CONTRÔLE — ici
> la part qui traverse, `1 − remplissage` —, pas l'écart que la position module. Les
> plafonds du champ (remplissage 0,94, fuite 6 %) avaient été étendus tels quels aux
> portes rondes (0,80, fuite 20 %, soit 3,3 fois plus) : ils passaient parce que le
> texte tombait à cheval sur le bord, jamais parce que la porte tenait.

**Comment on l'a su sans toucher au code.** Un rouge qui nomme un composant que le lot ne
touche pas se confronte à l'arbre de RÉFÉRENCE avant tout : un `git worktree` à la
dernière tête verte, construit et rejoué avec le MÊME gate. Puis trois mesures — l'écart
avec le verre, **le signal sans le verre** (le matériau retiré, aux deux positions), et le
rapport des deux. Un rapport stable à deux positions disculpe le matériau ; un rapport
qui bouge l'accuse.

**Le gate vit désormais de ce rapport**, avec un plancher pour l'antialiasing et le papier
peint, et une contre-épreuve (au moins un îlot a de l'encre dessous). Il a été mis à
l'épreuve par `--glass-density` : le champ à 0,80 au lieu de 0,94 rougit, une porte à 0,70
passe, la porte du micro à 0,60 rougit, une porte sans fond rougit.

**Le signe qui l'annonce.** Un gate dont les captures dépendent d'un pas de défilement
fixe, et dont le verdict dépend de ce qui se trouve sous ce pas : tout lot qui change la
hauteur d'une rangée déplace la prise, et le plafond ne le sait pas.
