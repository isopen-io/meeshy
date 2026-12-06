## Un budget posé à la valeur EXACTE mesurée rougira sur une autre machine (cycle 241, #22168)

**2026-12-06.**

`Tests · web` tenait `dev` rouge sur une seule ligne :

```
ECHEC settings-notifications-volet : 47 mots au premier écran pour un budget de 45
```

Construit `apps/web`, lancé la capture du gate sur cette seule vue avec SES
helpers (serveur `dist`, Chromium, horloge figée, viewport 390×844, `fr-FR`).
**Trois exécutions : 45. La CI : 47, trois fois.** Les deux mesures sont stables
chacune dans son environnement, et différentes entre les deux. Aucun commit n'a
touché la vue depuis que le budget vaut 45.

### Le mécanisme

Le gate compte les mots dont le rectangle **coupe la ligne de flottaison** :

```js
if (rect.top < screenHeight && rect.bottom > 0) firstScreen += 1;
```

Un écart de métriques de police — fontconfig, polices installées, hinting —
change les retours à la ligne, donc quels mots franchissent la limite. Le budget
valant la valeur exacte mesurée, **deux mots suffisent, et il n'en faut pas
davantage.**

### La règle

> **Un seuil posé à la valeur exacte d'une mesure n'a aucune marge, donc il
> mesure l'ENVIRONNEMENT autant que le sujet.** La question à poser à tout
> budget qu'on inscrit n'est pas « quelle valeur ai-je mesurée ? » mais
> **« de combien cette valeur bouge-t-elle entre deux machines ? »** — et la
> réponse se prend en mesurant deux fois, ailleurs.

Même famille que #22192 (un compte de descripteurs global au processus) : une
grandeur dont le verdict dépend de ce qui l'entoure. La différence est que
celle-ci est *déterministe par environnement*, ce qui la rend plus trompeuse —
elle ne « flake » pas, elle donne deux vérités stables, et chacun croit tenir la
sienne.

### Et le corollaire qui m'a empêché de « corriger » vite

La réparation mécanique — ranger les deux phrases d'explication du premier écran
derrière un (i) — est ce que le message du gate recommande, et elle aurait rendu
la mesure robuste. **Le dépôt l'interdit pour cette classe de texte** : le relevé
de la vue `me`, dans le même fichier, exige d'une feature comparable qu'elle dise
« en entier, AVANT l'interrupteur […] jamais derrière un (i) ». La caption en
cause explique qu'un Proche peut faire sonner votre téléphone *même en
silencieux* — une conséquence qu'on subit, décidée par un autre.

> **Une épure et un consentement informé peuvent demander l'inverse l'un de
> l'autre, et c'est au porteur de trancher, pas au gate.** Le rouge le plus
> facile à faire disparaître est parfois celui qu'il ne faut pas faire
> disparaître soi-même. Classé `décision-produit`, aucun code poussé.
