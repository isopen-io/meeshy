## 2026-12-13 — Une règle documentée comme un DANGER reste un danger tant que l'outil garde le vocabulaire du défaut

*Mesuré en livrant #23802, après l'avoir rencontré deux fois dans la même heure.*

### Le fait

`needs-verdict.mjs` rendait « Verdict : **rouge** — build, test, … » quand ces
jobs étaient **annulés**. Aucune assertion n'avait échoué : le run avait été
évincé. GitHub enregistre `conclusion: failure`, la PR affiche un check rouge,
et une session d'agent est réveillée par un événement intitulé *« CI check
failed — investigate the failure »*.

Il m'a fallu quatre appels d'outil pour établir qu'il n'y avait rien à corriger.
Puis cela s'est reproduit **quarante minutes plus tard**, parce que j'avais
annulé moi-même un run devenu caduc pour économiser du runner : *le geste
économe et le geste qui salit le tableau sont le même geste.*

### Ce qui rend cette leçon différente : le dépôt l'avait DÉJÀ écrite

`tasks/lessons/2026-11-15-un-run-annule-n-est-ni-un-verdict-ni-une-panne.md`
décrit le mécanisme **exactement**, y compris sa conséquence sur cet outil :

> « Un `conclusion: "cancelled"` se lit comme un échec — il est rouge dans
> l'interface, **il fait échouer l'agrégateur (`Verdict CI` juge rouge des jobs
> annulés)**, et il réveille la session avec un événement intitulé « CI check
> failed ». Trois signaux concordants, tous dérivés du même fait, et **aucun des
> trois ne distingue un run évincé d'un run cassé**. »

Et sa conclusion était : *« L'instrument était juste, l'interprétation non. »*

C'est cette conclusion que ce lot révise — pas parce qu'elle était fausse, mais
parce qu'elle laissait la charge du côté du lecteur :

> **Quand un outil rend l'ABSENCE de preuve dans le vocabulaire de la PREUVE
> D'UN DÉFAUT, documenter le piège ne le désarme pas.** Le document se lit une
> fois, le message se lit à chaque run — et le message gagne. Un mois plus tard,
> deux fois en une heure, le même agent a refait l'enquête que le document
> prescrivait d'éviter.

Le discriminant utile n'est pas *« ai-je écrit la mise en garde ? »* mais
**« qu'est-ce que l'outil DIT, à quelqu'un qui n'a pas lu la mise en garde ? »**

### La forme du correctif : changer le mot, jamais la garde

La tentation, devant un faux rouge, est de le rendre vert. C'est le piège, et il
fallait l'écarter en premier : un agrégateur qui verdirait sur `cancelled`
laisserait **fusionner en annulant des jobs**. Le fail-closed est juste.

Ce qui était faux n'était pas la SÉVÉRITÉ mais l'ATTRIBUTION : nommer dans une
liste de « rouges » des jobs qui n'ont rien fait de mal. D'où trois sorties au
lieu de deux, toutes non nulles sauf le vert — `ROUGE` (un `failure`),
`INCOMPLET` (annulés ou inconnus seuls), vert.

> **Un faux signal se corrige en changeant ce qu'il DIT, pas ce qu'il AUTORISE.**
> Quand les deux sont confondus, on finit par relâcher une garde pour faire
> taire un message.

### Deux corollaires mesurés dans le même lot

**L'ordre des cas est une propriété, pas un détail.** Un `failure` à côté d'une
annulation doit rester ROUGE : sans cette priorité, une éviction MASQUERAIT un
vrai échec, ce qui est strictement pire que le défaut corrigé. Gelé par un
témoin, et prouvé rouge sous la mutation qui inverse la priorité.

**Et j'ai trouvé la leçon de 2026-11-15 en cherchant les CONSOMMATEURS, pas en
cherchant la leçon.** Le réflexe prescrit par le dépôt — *relever les
consommateurs avant de changer une forme* — m'a fait lire `pr-verte.mjs`, dont
le voisinage a fait apparaître six fichiers de leçons dont les noms portaient
déjà ma question. Sans ce détour, j'aurais réécrit l'outil sans savoir que sa
conclusion avait été délibérée.

> **Le relevé des consommateurs trouve aussi les DÉCISIONS.** Un changement de
> forme a deux voisinages : ce qui le lit, et ce qui a déjà statué dessus.
