## Un cliquet qui compare à une RÉF VIVANTE est vert en local pour la raison MÊME qui le rend rouge en CI (2026-12-18, #24563)

**Le fait.** `check-verbosity.mjs` compare le plafond d'épure de l'arbre à celui de
la BASE, lue par `git show origin/dev:apps/web/verbosity-socle.json`. Le 2026-12-18,
une branche a rendu ce gate **VERT en local** et **ROUGE en CI**, sur le même arbre,
à la même minute :

| | arbre | base lue | verdict |
|---|---|---|---|
| CI | 145/99 | `origin/dev` **frais** → 149/99 | rouge — « le plafond ne se réécrit pas » |
| local | 145/99 | `origin/dev` **du dernier fetch** → 145/99 | **vert** |

`31cb598e8` (#11507) avait relevé le plafond de 145 à 149 **après** que la branche
avait fusionné `dev`. La branche était en retard d'un fichier, et le gate le disait.

**La règle.**

> En local, « la base » n'est pas `dev` : c'est ce que votre dernier `fetch` a
> ramené. Une branche qui a fusionné `dev` il y a une heure se compare donc à ce
> `dev`-là, et **tombe d'accord avec elle-même**. La CI relit la base à l'instant
> du run. Le vert local et le rouge CI ont ainsi la MÊME cause — le retard — et
> seul le second la dit.

Corollaire : pour tout cliquet qui lit une réf, la directive #18654 — *fusionner
`dev` dans sa branche avant de proposer une PR* — n'est pas de l'hygiène de
branche. C'est la **précondition de la mesure**, au même rang que
`bun run build` dans `packages/shared` et `prisma generate`. L'ordre est
`fetch` → `merge` → préparer l'arbre → **puis** mesurer ; un chiffre pris avant le
`merge` ne vaut rien, et il part dans un corps de PR sans que rien ne le demande.

**Le signe qui l'annonce.** Un gate dont le message cite DEUX valeurs dont une
seule est dans votre diff (« 149/99 » quand votre fichier dit 145/99, et que vous
ne l'avez pas touché). Cette valeur-là vient d'ailleurs — d'une réf, d'un run
antérieur, d'un registre —, et « ailleurs » a bougé.

**L'erreur de diagnostic qu'il faut éviter, parce qu'elle a été commise ici.**
Devant ce vert/rouge, la première explication retenue fut *« le clone d'un
conteneur est SHALLOW, donc `readBase` rend `null`, donc la garde ne s'exécute
pas »*. Le dépôt EST shallow — c'est mesuré — et la garde EST bien neutralisée par
un `previousSocle` nul. Tout était plausible, et tout était faux : `git show
<ref>:<chemin>` lit une RÉF, pas l'historique, et un clone shallow la sert
parfaitement.

> **Une cause plausible, mesurée et pertinente n'est pas la cause.** Le pas sauté
> tient en une commande : **exécuter la lecture que l'hypothèse prétend
> impossible.** Ici, `git show origin/dev:<chemin>` dans le conteneur même —
> deux secondes — aurait renvoyé le JSON et tué l'hypothèse sur place. Une
> hypothèse qui porte sur ce qu'un outil NE PEUT PAS faire se réfute en le lui
> demandant, jamais en relisant son code.

Faute de ce pas, l'analyse fausse a été écrite, fusionnée (#24636), puis corrigée
le même jour — et elle envoyait le lecteur suivant chasser une profondeur de clone
au lieu de taper `git fetch origin dev && git merge`.

Voir : `tasks/realtime-sync-audit-2026-12-18-cycle307-24563.md` § « CORRECTION ».
