## Une loi portée par un HELPER devient illisible au balayage qui la garde — et le cliquet tombe dans un fichier que le lot n'a pas ouvert (2026-12-12, #23478)

Le lot de #23478 ajoutait une seconde lecture de `Participant` dans
`captureNoticeVisibility.ts`, bornée par la même loi de participation vivante
que la première. Pour n'écrire la loi qu'une fois, il l'a mise dans un helper
local :

```ts
const liveParticipation = (conversationId: string) => ({ conversationId, isActive: true, ...unsetOrNull('bannedAt') });
```

C'est la bonne forme pour un lecteur humain. C'est la MAUVAISE pour
l'instrument : **les balayages du dépôt lisent le LITTÉRAL d'un `where`**, et un
appel de fonction les rend aveugles. Le `CLAUDE.md` de la passerelle le dit
déjà, deux fois, dans deux § différents — « le relevé ne la voit pas parce que
ce `where` est une CONSTANTE », et « un site resserré dont le `where` reste
illisible n'a AUCUN témoin ». Le lot a produit exactement cela, en croyant
améliorer la cohésion.

### Le rouge n'est pas arrivé par le site changé

`caller-keyed-door-sweep.test.ts` a publié
`captureNoticeVisibility.ts#prédicat/source-ambigue:0` : le prédicat d'identité
du filtre d'audience (`participant.id === noticeSenderId || …`) se rattachait
désormais à **deux** candidates, toutes deux illisibles, donc incapables de
s'accorder sur la loi. **Le fichier fautif du verdict n'est pas celui que le
lot a écrit, et le nom du cliquet ne parle ni de capture ni d'audience.**

### Pourquoi mon jeu de gates ne l'a pas vu

J'avais joué « les gardes transverses de premier niveau »,
`src/__tests__/[a-z-]+.test.ts` — 83 suites, vertes. Ce cliquet-ci vit dans
`src/socketio/__tests__/`. **Un périmètre de gates défini par un RÉPERTOIRE
rate tout cliquet rangé ailleurs**, et c'est la troisième fois en trois cycles
que la même famille me coûte un rouge (cycle 266 : un cliquet transverse absent
du jeu ; cycle 267 : le même, élargi d'un cran).

Le périmètre juste n'est pas un répertoire mais un **NOM** :

```bash
npx jest --silent $(find src -name "*.test.ts" \
  | grep -iE "sweep|ratchet|cliquet|guard|budget|parity|parite|inventaire|manifest" | sort | tr '\n' ' ')
```

142 suites au 2026-12-12, contre 83 pour le périmètre de répertoire.

### Les deux règles

1. **Une clause de loi s'ÉPELLE au site, elle ne s'appelle pas.** Épeler deux
   fois coûte une ligne ; une clause illisible coûte le témoin de la loi
   qu'elle porte. Le besoin de cohésion se paie en commentaire, pas en
   indirection, tant que l'instrument lit des littéraux.
2. **Un lot qui ajoute une LECTURE là où il y en avait une seule peut changer le
   verdict d'un prédicat qu'il n'a pas touché.** Les balayages d'identité
   rattachent un prédicat à toutes les candidates du FICHIER : passer de une à
   deux candidates crée l'ambiguïté, même si les deux sont justes. Avant de
   livrer un tel lot, jouer le périmètre par nom ci-dessus — pas seulement les
   suites du domaine.
