# Cycle 242 — `dev` était rouge depuis quatre heures pour un `if` de trois mots, et l'issue désignait la mauvaise porte (#22298)

**Date** : 2026-12-06 · **Branche** : `claude/exciting-planck-5rssij` ·
**Issue** : #22298 · **Milestone** : #321 · **Suivi ouvert** : #22338 ·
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

## Preuve

| gate | verdict |
|---|---|
| les deux témoins neufs | **rouges sur `dev` nu, verts après le correctif** |
| `use-live-announcer.test.tsx` | **7/7** (5 témoins hérités intacts) |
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
- **Suivis du cycle 241 intacts** : la divergence de SIGNATURE des doubles
  (`TS2322` musclé par #6160), les deux cliquets du limiteur hors voie de
  parité, **#22130** (à relire sous la règle du cycle 241), C5–C7 de l'audit,
  **S6 du cycle 240**, la divergence de clé `ReactionHandler` /
  `AttachmentReactionHandler`, **`LOCATION_LIVE_STOP` idempotent**, **#22060**,
  **#21993**, **#21661**, **#21721**, **#21625 pt 2**, **#21683**.
