## Un relevé qui lit sa VUE LOCALE du distant la présente comme le distant — et zéro contention mesurée sur un corpus vide a la forme d'une autorisation (2026-12-19, #24791)

Le dépôt s'est donné un instrument contre la collision de lots, et il l'a écrit
sous forme de commande précisément parce qu'« une étape sautée est
indiscernable d'une étape propre » (#22200, leçon #21126) :

```bash
node scripts/ci/lot-libre.mjs <issue> --moi <ta-branche> --chemins <a> <b>
```

**Dans une session cloud, cette commande répondait LIBRE sans pouvoir rien
voir.** Mesuré, dans le conteneur de cette session :

```
refs locales sous refs/remotes/origin/ :    2      (origin/dev, origin/<ma branche>)
git ls-remote --heads origin           : 3702
```

`releve-branches-vivantes.mjs` énumère les branches par
`git for-each-ref refs/remotes/origin/` — c'est-à-dire **ce que le clone a
FETCHÉ**. Et un conteneur de session ne fetche que `dev`, par son nom, comme le
`CLAUDE.md` l'y invite au § « Git Operations » (*Fetch branches by name*). La
conjonction des deux règles rend le relevé **structurellement aveugle**, sans
qu'aucune des deux ne soit fausse prise isolément.

### Ce que la cécité a coûté, une nuit

Le 2026-12-19 vers 02:50, la commande a été jouée, exactement comme la doctrine
l'exige, avant d'écrire une ligne :

```
#24774 : LIBRE — aucune PR ouverte ne la réclame…
Aucune branche vivante n'écrit : apps/web/src/lib/api/fixtures-realtime.ts, …
```

À cet instant, `claude/web-appel-lien-muet-soigne` — **PR ouverte depuis
02:10** — portait `c6248b0e6`, commité à **02:05:00**, qui corrigeait le même
défaut. La preuve se refait aujourd'hui :

```
$ git diff b1ac005af...origin/claude/web-appel-lien-muet-soigne --name-only | grep -E 'fixtures-realtime|call-quality|budgets'
apps/web/budgets.json
apps/web/src/components/call-quality.tsx
apps/web/src/lib/api/fixtures-realtime.ts
```

Les chemins des **trois** lots de la session. Le corollaire d'asymétrie aurait
tranché avant la première ligne : l'autre avait déjà écrit, celle-ci n'avait
rien écrit, elle cédait. À la place, trois lots menés jusqu'à leurs témoins,
leurs mesures et leur PR, puis cédés (#24774, #24776, #24782). **Le coût exact
que l'instrument existe pour éviter, par la voie que l'instrument ne couvrait
pas.**

### La forme du défaut

> **Un relevé partiel ne rend pas MOINS de résultats : il rend ZÉRO
> contention.** Et zéro contention a la forme d'une autorisation. C'est la
> leçon #21126 rejouée un cran plus bas — non plus une étape sautée, mais une
> étape **jouée sur un corpus vide**. La différence ne se voit nulle part dans
> la sortie : les deux cas impriment la même phrase.

`for-each-ref` ne peut pas se savoir incomplet — il ne lit que ce qu'il a. Il
fallait donc une SONDE extérieure, et elle existe sans coûter d'objets :
`git ls-remote --heads origin` rend la liste réelle des têtes. Toute tête du
distant sans ref locale ⇒ la vue est partielle ⇒ **le verdict est 2, jamais 0**.

### Les deux questions que ce défaut installe

1. **À tout outil qui énumère pour conclure** : *que rend-il quand son corpus
   est vide, et cette sortie se distingue-t-elle de « rien à signaler » ?* Si
   les deux cas impriment la même chose, l'outil est un piège, pas une garde.
   Un corpus vide se SONDE contre une source extérieure, jamais contre lui-même.
2. **À tout outil qui en appelle un autre** : *son code de sortie est-il lu ?*
   `lot-libre.mjs` imprimait la sortie du relevé et rendait, lui, le code du
   seul balayage des PR. Son contrat annoncé — « 0 tu écris · 1 tu cèdes ·
   2 lecture impossible » — ne portait donc que sur sa moitié : une contention
   TROUVÉE par chemins sortait sous un `0`. Le pire des deux verdicts gagne.

### Et une leçon de lecture, payée dans le même cycle

La PR voisine **avait été lue** au démarrage. Son corps décrivait la reconnexion
d'appel et affirmait que le seul rouge de `dev` était `check-phone-frame` ; le
correctif des fixtures y avait été poussé 45 minutes plus tôt sans que le corps
soit mis à jour. **Un corps de PR est une prose DATÉE ; le diff est la mesure.**
Quand une PR ouverte touche la zone qu'on s'apprête à écrire, on lit
`gh api repos/{owner}/{repo}/pulls/{n}/files` — ou on laisse le relevé le faire,
ce qui est son métier.
