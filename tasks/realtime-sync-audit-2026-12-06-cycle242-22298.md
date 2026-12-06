# Cycle 242 — `dev` était rouge depuis quatre heures pour un `if` de trois mots ; l'issue désignait la mauvaise porte, et mon correctif en ouvrait une pire (#22298, #22343)

**Date** : 2026-12-06 · **Branche** : `claude/exciting-planck-5rssij` ·
**Issues** : #22298, #22343 (trouvée par ce lot) · **Milestone** : #321 ·
**PR** : #22342 · **Suivi ouvert** : #22338 ·
**Instruit par** : cycles 240 et 241 (vérifier ce que l'issue AFFIRME), #5888
(l'autre porte du même hook), #9509 (les fuites inter-fichiers)

## Comment ce cycle a choisi son lot

Pas par la liste des suivis du cycle 241, pour une fois : la première commande
de la routine a tranché.

```
$ node scripts/ci/dev-verte.mjs
dev : ROUGE — verdict failure du 2026-12-06T14:08:30Z (il y a 218 min), sha c298227e.
jobs rouges : Tests · web, Verdict CI.
```

**Un `dev` rouge prime sur tout suivi** : il annule le verdict de chaque lot en
vol. Le job `Tests · web` rendait **un seul** échec sur 39 256 témoins —
`components/admin/entity-list.test.tsx`, le lien de la colonne primaire d'une
liste d'administration rendu **sans `href`** — et, deux runs plus tôt
(47633678199), le même job rendait `0 fail, 1 error`, RC=1, sans nommer de
témoin. Les deux reds n'avaient pas la même signature et avaient la même cause.

## La cause, et l'issue qui désignait la mauvaise porte

Le run de 09:32 portait la trace entière :

```
ReferenceError: window is not defined
  at resolveUpdatePriority (react-dom-client.development.js:1498)
  at dispatchSetState (react-dom-client.development.js:9512)
  at <anonymous> (apps/web/src/lib/view/use-live-announcer.ts:90:7)
```

#22298 avait été ouverte à 16:06 sur cette trace, non assignée, sans branche, et
elle concluait : « un minuteur de `use-live-announcer` (ligne 90) appelle un
`setState` après le démontage », critère de fin « le minuteur de l'annonceur est
annulé au démontage ».

**Il l'était déjà, depuis #5888**, par les lignes 101-103 du fichier. La ligne
90 est le `setCurrent` du chemin d'**ANNONCE** :

```ts
const announce = useCallback((message, tone, presentation) => {
  if (timerRef.current !== null) clearTimeout(timerRef.current);
  setCurrent({ text: message, tone, quiet: presentation === 'quiet' });   // ← ligne 90
  timerRef.current = setTimeout(() => setCurrent(SILENT), durationMs);    // ← et un minuteur NEUF
}, [durationMs]);
```

`announce` n'est pas interne : le hook la **distribue** à ses sources —
`useSend`, `useMessageMenu`, `use-admin-action`, une quarantaine d'hôtes
(`grep -c useLiveAnnouncer` : 40 sites). Une promesse en vol la tient encore
après que l'écran a changé ; l'appel arrive alors **après** le nettoyage, pose
un `setState` sur un composant disparu **et arme un minuteur que ce nettoyage,
déjà joué, ne verra jamais.**

> **Un nettoyage de démontage agit UNE FOIS : il annule ce qui est en vol à cet
> instant. Il ne peut rien contre un appel qui n'a pas encore eu lieu.** La
> question à poser à tout nettoyage n'est pas « annule-t-il ce qui est armé ? »
> mais **« qui, après lui, peut encore appeler quelque chose ? »**. Détail :
> `tasks/lessons/un-nettoyage-de-demontage-ne-ferme-que-les-portes-deja-ouvertes.md`.

Le doc-comment du nettoyage déclarait la propriété exacte qui était violée
douze lignes au-dessus de lui — forme déjà rencontrée au cycle 125
(« quatre gardes gardaient une CHAÎNE, et le fichier partait à côté »), ici sur
deux portes d'une même fonction.

## Le témoin innocent, et pourquoi le red changeait de forme

Le `setCurrent` tardif programme un rendu. Entre deux fichiers de témoins,
`releaseHappyDomIfRegistered` a retiré `window` du global : react-dom y lit
`window.event` et lève. Deux issues selon l'instant où la macrotâche retombe :

| instant | ce que la CI rend |
|---|---|
| après la fin du dernier fichier | `39256 pass, 0 fail, 1 error`, RC=1 — **aucun témoin nommé** (run 47633678199) |
| au milieu d'un fichier suivant | le rendu abandonné retombe dans ses `act()`, et un témoin **innocent** tombe (run 47659054578, `entity-list.test.tsx`) |

La seconde forme est celle que #9509 a déjà payée à l'échelle de 3 523 témoins.
Ici elle n'en a emporté qu'un — assez pour quatre heures de `dev` rouge et pour
envoyer chercher le défaut dans une liste d'administration qui n'avait rien
fait.

## Le correctif

Six lignes utiles, au site UNIQUE qui possède cet état :

```ts
const mountedRef = useRef(true);

const announce = useCallback((message, tone, presentation) => {
  if (!mountedRef.current) return;
  …
}, [durationMs]);

useEffect(() => () => {
  mountedRef.current = false;
  if (timerRef.current !== null) clearTimeout(timerRef.current);
}, []);
```

Motif déjà dans le dépôt (`lib/view/use-compose-language.ts`). **Le drapeau se
pose dans le hook, pas chez les quarante hôtes** : une annonce adressée à une
région `role="status"` qui n'existe plus n'a pas de destinataire, la jeter est
la seule issue juste, et la jeter ici dispense les hôtes d'y penser
(CLAUDE.md § 12 — la complexité se paie dans le code).

## Le correctif, tel qu'il était écrit, ouvrait une porte PIRE (#22343)

Première rédaction : `useRef(true)`, drapeau posé à `false` par le nettoyage.
`apps/web/src/main.tsx:165` monte l'application sous **`<StrictMode>`**, qui
joue délibérément MONTAGE → NETTOYAGE → REMONTAGE sur chaque effet.

Le nettoyage passait donc le drapeau à `false` **avant la première
interaction**, et rien ne le relevait :

```
(fail) sous StrictMode, une annonce se lit toujours
  Expected: "Message envoyé" · Received: ""
```

**`announce` inerte sur un composant VIVANT : plus un lecteur d'écran
n'entendait « Message envoyé », « Message copié » ni un seul refus, sur les
quarante hôtes à la fois.** Un défaut pire que l'erreur de CI corrigée, et
invisible en production — où `StrictMode` est absent.

> **`useRef(true)` ne s'initialise qu'UNE fois dans la vie du composant ; le
> nettoyage, lui, peut se jouer plusieurs fois. La valeur initiale n'est donc
> pas une ré-initialisation.** Un drapeau de montage a DEUX écritures, et le
> corps de l'effet est le site de celle qui compte. Détail :
> `tasks/lessons/un-drapeau-de-montage-a-deux-ecritures-et-la-valeur-initiale-n-en-est-pas-une.md`.

### Et le même mécanisme cassait déjà un AUTRE site, en silence

`grep -rln 'mountedRef.current = false' apps/web/src` rend **deux** fichiers de
production. Le second, `use-compose-language.ts`, portait le défaut
**préexistant**, avec le symptôme OPPOSÉ : sa garde de péremption
(`if (!mountedRef.current || generationRef.current !== generation) return`)
jetait **chaque** verdict du détecteur. En développement, la pastille de langue
du composeur ne bougeait **jamais**, le verrou de `COMPOSE_LOCK_WORDS` ne se
posait jamais, la langue détectée n'était jamais adoptée.

Pourquoi il a tenu : **le défaut n'existe que dans le régime où personne ne
mesure.** Les 16 témoins du fichier montaient leur hôte NU et étaient tous
verts ; la suite entière du web (39 256 témoins) ne portait, mesuré, **aucun**
montage sous `StrictMode`. Un régime de rendu est une colonne de la matrice
cas × plateforme (CLAUDE.md § 13), et cette colonne était vide. **Une colonne
vide ne rougit jamais.**

Trouvé non par balayage mais en posant au correctif la question du cycle 125 :
**« qu'est-ce qu'il casse à côté ? »** — deuxième fois dans ce cycle que c'est
elle qui rend le défaut.

## Les deux témoins, et pourquoi il en faut deux

Le défaut a deux moitiés : ce qui **RESTE** et ce qui **PART**.

| témoin | ce qu'il mesure | rouge avant |
|---|---|---|
| « une annonce tardive n'arme AUCUN minuteur » | la rétention : `pending.size` du registre de minuteurs en mémoire | `Expected: 0 · Received: 1` |
| « une annonce tardive ne programme AUCUN rendu, même DOM retiré » | la trace de la CI, reproduite par `delete globalThis.window` | `ReferenceError: window is not defined` |

**Le second est le seul qui distingue « React abandonne poliment » de « React
n'est jamais appelé ».** Avec `window` présent, un `setState` sur une racine
démontée ne lève pas : le témoin serait VERT avant le correctif. Retirer
`window` reproduit la condition inter-fichiers et fait passer la cause de
probable à certaine — c'est aussi ce qui a confirmé, par mesure et non par
lecture de trace, que la porte était l'annonce et non l'expiration.

## Trois faux signaux de CI dans un seul cycle, tous lus sur la PR

Le lot n'a pas eu un seul vrai rouge de CI, et il a reçu quatre événements qui
en avaient l'air. Ils valent d'être nommés ensemble : aucun n'était un verdict.

| événement reçu | ce qu'il était vraiment | le discriminant |
|---|---|---|
| 3 × `check_suite.completed` sur la PR | des runs `pull_request` dont la conclusion est **`skipped`** — la CI des PR est gelée (`PR_CI_GEL`, cycle 241) | compter les check-runs réellement JUGÉS, jamais la conclusion du `check_suite` |
| 1 × `check_run.completed` « **Verdict CI** : failure » | un run que **j'avais annulé moi-même** cinq minutes plus tôt, sur un SHA superseded : tous ses jobs `cancelled`, et `Verdict CI` rend `failure` parce que ses dépendances l'étaient | lire le `status` du RUN (`cancelled`), et son `head_sha` — qui n'était pas celui de la PR |

> **Une annulation n'est pas un verdict rouge, c'est l'ABSENCE de verdict**
> (#21661) — et le second cas montre qu'elle peut se PRÉSENTER comme un rouge.
> `dev-verte.mjs` tranche cela au niveau du RUN ; un événement de PR, lui,
> livre le `failure` du job sans dire que son run avait été annulé. Le réflexe
> « un rouge sur ma PR » est donc faux dans les deux sens ici : trois verts qui
> ne jugent rien, un rouge qui ne juge rien non plus.

Aucun commentaire posté sur la PR pour ces quatre-là : il n'y avait aucun
échec à signaler.

## Preuve

| gate | verdict |
|---|---|
| les **trois** témoins neufs | **rouges chacun sous la mutation qu'il nomme, verts sur l'arbre** |
| `use-live-announcer.test.tsx` | **8/8** (5 témoins hérités intacts) |
| `use-compose-language.test.tsx` | **17/17** (16 témoins hérités intacts) |
| `components/admin/entity-list.test.tsx` — la victime | **19/19** |
| `tsc --noEmit` (`apps/web`) | **exit 0** |
| suite ENTIÈRE `apps/web` (`bun test`) | voir § ci-dessous |
| `journal-one-file-per-entry-guard`, `lessons-numbering-single-key-guard` | **22/22** |

Note de runner : les mesures locales sont sous bun 1.4.4 ; la CI épingle 1.3.14
(CLAUDE.md § cinquième espèce). Les deux témoins ne touchent ni
`AsyncLocalStorage` ni le contexte de hook, donc rien ici ne dépend de l'écart
mesuré au cycle 231 — et la preuve finale reste le run `workflow_dispatch`.

## Suivis ouverts

- **#22338** (ouverte, milestone #321) — **la FORME n'est pas propre à ce
  hook** : un `useCallback` distribué qui appelle un `setState` et arme un
  minuteur, avec un nettoyage qui n'annule que le minuteur. Le relevé grossier
  rend **plus de quarante fichiers** dans `apps/web/src/lib` ; c'est une
  surface, pas un inventaire, et le lot consiste à MESURER lesquels portent la
  forme. Mêler ce balayage au correctif aurait transformé une correction
  prouvée en énumération non mesurée (leçon du cycle 241 : « une énumération de
  sites porte DEUX affirmations »).
- **Aucun cliquet statique posé**, et c'est un choix écrit : la forme
  « fermeture distribuée appelée après démontage » ne se décide pas
  syntaxiquement sans faux positifs sur les quarante fichiers ci-dessus. #22338
  tranchera après mesure.
- **Troisième cycle de suite où le premier travail utile a été de vérifier ce
  que l'issue AFFIRMAIT** (240 : un bandeau de périmètre périmé ; 241 : la
  prémisse entière, deux fois ; 242 : la porte désignée). Ce n'est plus un
  accident, c'est le coût normal d'un relevé écrit sans ouvrir la ligne.
- **Aucun autre site de drapeau de montage dans `apps/web`** : les deux
  fichiers de production que `grep` rend sont tous deux corrigés ici. Mais
  **la colonne « monté sous `StrictMode` » reste vide partout ailleurs** —
  aucun autre témoin du web ne monte son hôte sous `StrictMode`, et c'est la
  dimension qui a laissé passer #22343. Un cliquet y serait plus facile que
  pour #22338 (le motif est syntaxique : `mountedRef.current = false` sans
  `= true` dans le même effet) ; à trancher avec #22338, même milestone.
- **CORRECTION d'un suivi du cycle 241.** Il notait, comme dette, que « les
  deux cliquets du limiteur ne sont pas dans la voie de parité ». Vérifié ici,
  en lisant l'en-tête de `scripts/ci/voie-parite.mjs` : **la voie n'est pas une
  file prioritaire, c'est la file des tests qui LISENT HORS DE LEUR ZONE**
  (#12558), et sa liste se DÉRIVE du texte de chaque test — elle ne se tient
  pas à la main. Un cliquet qui ne lit que sa zone n'y a rien à faire, et le
  rendre « plus prioritaire » en l'y ajoutant détournerait le mécanisme. Le
  suivi du cycle 241 décrit donc un non-problème ; mes deux témoins n'y entrent
  pas non plus, pour la même raison. Ce qu'on peut vouloir — « ce défaut doit
  rougir avant douze minutes de suite » — est un AUTRE besoin, qui n'a pas
  encore de mécanisme dans le dépôt.
- **Suivis du cycle 241 intacts** : la divergence de SIGNATURE des doubles
  (`TS2322` musclé par #6160), les deux cliquets du limiteur hors voie de
  parité, **#22130** (à relire sous la règle du cycle 241), C5–C7 de l'audit,
  **S6 du cycle 240**, la divergence de clé `ReactionHandler` /
  `AttachmentReactionHandler`, **`LOCATION_LIVE_STOP` idempotent**, **#22060**,
  **#21993**, **#21661**, **#21721**, **#21625 pt 2**, **#21683**.
