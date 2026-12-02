# Les polices de l'image d'aperçu d'une publication — provenance et licences (#21169)

La passerelle compose l'image que les robots d'aperçu (WhatsApp, iMessage,
Telegram, X, Slack) montrent sous un lien de publication
(`src/services/linkUnfurl/ogImage/`). Ces huit polices sont REDISTRIBUÉS dans
l'image Docker de la passerelle : leur licence l'autorise, et cette page est la
condition de cette autorisation. Ne rien ajouter ici sans y écrire la même chose.

Ce sont, convertis de WOFF2 en TrueType sans autre modification (le moteur de
texte de `sharp` ne lit pas le WOFF2), les mêmes sous-ensembles `latin` que
l'application web sert pour l'Imager (`apps/web/src/styles/fonts/NOTICE.md`,
même provenance Google Fonts). Un caractère hors de ces sous-ensembles (arabe,
cyrillique…) retombe sur les polices du système de l'image (`fonts-dejavu-core`).

| typographie de la graine | police | fichier | licence | copyright |
|---|---|---|---|---|
| `rond` | Fredoka 600 | `fredoka-600.ttf` | OFL 1.1 | 2016 The Fredoka Project Authors |
| `didone` | Prata 400 | `prata.ttf` | OFL 1.1 | 2011 The Prata Project Authors |
| `plume` | Caveat 700 | `caveat-700.ttf` | OFL 1.1 | 2014 The Caveat Project Authors |
| `affiche` | Anton 400 | `anton.ttf` | OFL 1.1 | 2020 The Anton Project Authors |
| `futur` | Saira Condensed 800 | `saira-condensed-800.ttf` | OFL 1.1 | 2016 The Saira Project Authors (nom réservé « Saira ») |
| `machine` | Cutive 400 | `cutive.ttf` | OFL 1.1 | 2012 The Cutive Project Authors (nom réservé « Cutive ») |
| `marqueur` | Permanent Marker 400 | `permanent-marker.ttf` | Apache 2.0 | 2010 Font Diner, Inc. |
| `systeme` et l'habillage | Manrope (variable) | `manrope.ttf` | OFL 1.1 | 2019 The Manrope Project Authors |

## Ce que ces licences demandent

**OFL 1.1** (`OFL.txt`) — redistribution libre, y compris commerciale, à trois
conditions : ne pas vendre la police seule, conserver l'avis de licence (cette
page et `OFL.txt`), et ne pas réutiliser le nom réservé de la fonte pour une
version modifiée. Le changement de conteneur (WOFF2 → TrueType) ne touche aucun
dessin ; les noms sont gardés tels que publiés.

**Apache 2.0** (Permanent Marker) — redistribution libre, avis de licence
conservé (https://www.apache.org/licenses/LICENSE-2.0), modifications à
signaler : aucune, hors le conteneur.
