# Cycle 236 — Le rouge de `dev` était reproductible ; c'est la garde qui ne démarrait pas (#21936)

**Date** : 2026-12-05 · **Branche** : `claude/exciting-planck-iaxunz` · **PR** : #21941

## Comment ce cycle a choisi son lot

`scripts/ci/dev-verte.mjs`, l'outil du cycle 232, a ouvert le cycle comme il
doit :

```
dev : ROUGE — verdict failure du 2026-12-05T13:35:16Z (il y a 72 min), sha 6ddaf634.
la branche a avancé de 72 commits depuis ce verdict — il ne dit rien d'eux.
jobs rouges : Qualité TS (bun), Tests · voie de parité, Verdict CI,
              Web · gardes navigateur · tranches 2 et 4.
```

« 72 commits depuis ce verdict » est la phrase utile : un rouge se confronte à
l'arbre VIVANT, pas à son sha. Les cinq jobs, rejoués localement :

| job rouge en CI | sur la tête de `dev` |
|---|---|
| `glory-frames:check-versions` (cliquet muet sous mutation) | **vert** — `plain=0`, `mutated=1` |
| `journal-one-file-per-entry-guard` (une leçon sans titre `## `) | **vert** — 18 témoins |
| `check-discover.mjs` (tranche 4, vue Amis) | **vert** — 254 témoins |
| `check-settings.mjs` (tranche 2) | **ROUGE** — 8 invariants, reproduit |
| `check-profile.mjs` (tranche 2) | **ROUGE** — 14 invariants, reproduit |

Trois des cinq étaient déjà soldés par les 72 commits. **Un verdict porte sur un
sha, pas sur une branche** (#21661) : s'y fier aurait fait rouvrir trois lots
clos.

## Le lot que ce cycle N'A PAS pris, et la règle qui l'a tranché

Les deux rouges vivants sont de vrais défauts d'accessibilité, et je les avais
en main :

- **Réglages** — la rangée de thème, passée au segmenté du kit ce matin même
  (`661c128ab`, 11:47), rend ses trois segments à **36 px** là où la loi du
  dépôt en demande 44 (`.kit-seg` porte bien `min-block-size: 44px`, mais c'est
  `.kit-seg__face` que la garde mesure, à 36) ; et son libellé tombe à
  **~1,05:1** de contraste en clair, **~1,11:1** en sombre — du texte
  invisible, pas du texte peu lisible.
- **Profil** — « Modifier » non désactivé hors ligne, le glyphe de « Parler »
  sous 3:1 sur son verre, deux contrôles volés à leur centre.

**Les deux terrains sont déjà écrits par des branches vivantes** : #21902
(`claude/web-ux-reglages`) touche `check-settings.mjs` ET `lib/contrast.mjs` ;
#21911 (`claude/web-ux-profil`) touche `check-profile.mjs` et `profile-faces.tsx`.
Le corollaire d'asymétrie du `CLAUDE.md` ne laisse pas le choix : *celui qui n'a
rien écrit cède*. Je n'avais rien écrit. **Les deux lots sont cédés, sans
négociation**, et consignés dans la PR pour que leurs porteurs les voient.

La règle a payé : elle a évité de dédoubler deux lots en cours sur les deux
fichiers les plus disputés de la journée.

## Ce que chercher un troisième lot a révélé

Vouloir rejouer `check-settings.mjs` localement ne marchait pas — et pas pour la
raison attendue :

```
browserType.launch: Executable doesn't exist at
  /opt/pw-browsers/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell
```

`apps/web/scripts/lib/browser.mjs`, partagé par **81 scripts de garde**,
épinglait le binaire à `/opt/pw-browsers/chromium-1194/…`. Le conteneur porte
`chromium-1243` ; Playwright attend `chromium-1255`. **Les deux candidats
absents, aucune garde de navigateur ne se joue** sans deviner `CHROMIUM=…`
qu'aucun message ne nomme.

C'est donc l'outil de la mesure, et non le dépôt, qui rendait trois des cinq
rouges illisibles de l'intérieur du conteneur. **Une cinquième espèce de faux
rouge local** à ranger près des quatre du `CLAUDE.md` racine : non pas un
artefact périmé, non pas un binaire média absent, non pas le runner — mais
**l'outillage de garde qui ne démarre pas**, et qui le dit avec les mots de
Playwright.

## Le défaut, et pourquoi il était structurellement invisible

La **leçon 551** avait déjà traité ce fichier. Elle a eu raison sur le LIEU — le
réglage appartient au module partagé, et la centralisation a tenu (six appelants
devenus 81). Elle a conclu sur la FORME ainsi :

> « une seule ligne à corriger le jour où le conteneur change de version »

**Cette phrase était le défaut suivant.** Elle décrit une dette d'entretien
comme une solution : elle suppose que quelqu'un, le jour du changement, saura
qu'il doit corriger cette ligne. Personne ne peut le savoir — le défaut est
invisible chez qui l'écrit (son chemin est juste sur sa machine) et muet chez
qui le subit (le message parle d'un chemin de Playwright, pas du chemin
épinglé). **Centraliser une mauvaise forme n'en fait pas une bonne : cela en
fait un point de défaillance unique, mieux rangé.**

Et la bonne forme était dans le dépôt :
`docs/product/cadres-de-gloire/generateur/lib/launch.mjs` porte l'énumération,
sous un en-tête qui se dit « aligné sur `apps/web/scripts/lib/browser.mjs` » —
un alignement qui n'existait pas. *Elle est elle-même incomplète : elle ne
cherche que `chrome-linux/chrome`, là où les révisions récentes rangent leur
binaire sous `chrome-linux64/chrome` — elle échouerait donc ici aussi.*

## Le lot

`chromiumCandidates()` énumère ce qui EST là : `$CHROMIUM` / `$PW_CHROMIUM`
tranche seul ; sinon `null` (la résolution de Playwright) ; sinon les binaires
présents dans le cache de Playwright puis sous `/opt/pw-browsers`, révision la
plus récente d'abord, **les deux dispositions couvertes**. Aucun numéro de
révision ne subsiste dans un littéral de `apps/web/scripts/`.

## L'identité CI, mesurée au lieu d'être invoquée

C'est le seul risque du lot : si les candidats de conteneur passaient avant
`null`, la CI changerait de binaire sans le dire. L'ordre l'écarte — sur un
runner, `playwright install` a tourné, donc `null` réussit du premier coup, et
c'est **déjà** le chemin de la CI aujourd'hui (le chemin épinglé y est absent).

La 551 disait de sa propre preuve :

> « n'est pas une exécution mais une IDENTITÉ […] Le dire est plus honnête que
> de prétendre l'avoir mesuré. »

Honnête, et dépassable. **La condition de la CI se fabrique** : un
`PLAYWRIGHT_BROWSERS_PATH` de bac à sable où `chromium-1255` et
`chromium_headless_shell-1255` sont des liens vers les binaires réels. Sous
elle, mesuré :

```
candidats : 5 | premier : null
candidat null (résolution Playwright, condition CI) : LANCE
launchChromium : LANCE
```

**Quand une identité se laisse fabriquer, la fabriquer vaut mieux que
l'invoquer** : l'argument ne distingue pas un ordre juste d'un ordre qu'on
croit juste.

## Preuve

| porte | avant | après |
|---|---|---|
| `browser.test.ts` | **rouge** (`export 'chromiumCandidates' not found`) | **12 verts** |
| `bun test scripts/` (56 fichiers) | — | **800 verts** |
| `tsc --noEmit` (apps/web) | — | **0** |
| `check-discover.mjs` **sans variable** | `Executable doesn't exist`, exit 1, **0 témoin** | **254 verts, exit 0** |
| idem, sur l'arbre **fusionné** avec `dev` (`6bedadfca`) | — | **254 verts, exit 0** |

## Le second lot — l'audit du chemin d'envoi (#21944)

Les cycles 232 à 235 ont dérivé vers l'outillage et la CI. Le cœur de la routine
étant la messagerie temps réel, ce cycle a rouvert l'axe **idempotence et ordre
de la livraison**, et il faut commencer par ce qu'il n'a PAS trouvé.

**L'idempotence du chemin d'envoi est MÛRE, et c'est un résultat.** Index unique
partiel `(conversationId, clientMessageId)` reposé à chaque boot, rattrapage
`P2002` à trois verdicts, le trio avec `senderId`, garde `!isDuplicate` sur les
TROIS transports, ACK qui nomme le cid SOUMIS et non celui de la ligne relue,
file hors ligne FIFO dédupliquée bornée au drain atomique, cliquet de promesses
détachées à inventaire vide. Aucun défaut de doublon ni de double diffusion.
**Dire qu'on n'a rien trouvé là où le dépôt a bien travaillé vaut mieux que de
produire un constat pour en produire un.**

Trois constats réels sont sortis, tous sur l'ACK et le BUDGET, pas sur le
dédoublonnage. Un seul est livré ici.

### Ce qui est livré : le refus de débit porte son code et son délai

Les quatre sorties de débit de `MessageHandler` composaient
`{ success: false, error: 'Rate limit exceeded' }` EN LIGNE — ni code, ni
décompte — quand `message-ack-shaping.ts` se déclare « the single source of
truth » de l'ACK d'envoi et que `buildMessageFailureAck` porte dans son
doc-comment la raison de son existence : *le client ne pouvait pas distinguer
« pas encore » de « jamais »*.

La conséquence se lit en bout de chaîne, pas au site : iOS écrase tout refus en
`nil`, le requalifie en « pas d'ACK » et se déporte sur REST — où « the global
300 req/min limiter is the only guard on `POST /messages` ». **La rafale ne
s'arrêtait pas : elle changeait de transport**, et les deux budgets d'envoi
étaient des no-op pour la population qu'ils existent pour borner.

### Pourquoi aucun témoin ne tombait — deux instruments verts

1. **Six assertions permissives PAR CONSTRUCTION.** `expect.objectContaining`
   n'interdit aucune clé : elles étaient compatibles avec le défaut ET avec sa
   réparation. Elles le gelaient en ayant l'air de le garder.
2. **`ack-exit-sweep` demande si une sortie APPELLE le façonneur.** Les quatre
   l'appelaient — ailleurs, pour d'autres refus. **Appeler n'est pas PORTER** :
   un balayage de site d'appel mesure le câblage, pas ce qui voyage.

Le défaut vivait dans l'angle exact que les deux laissaient : le premier ne
regardait pas les clés absentes, le second ne regardait pas les valeurs.

### Le piège d'unité, et la mutation qui le garde

`retryAfter` est en SECONDES — son autre producteur s'appelle
`retryAfterSeconds` — et `resetIn` en MILLISECONDES. Le nom du champ d'ARRIVÉE
ne dit pas son unité ; le chemin des APPELS convertissait déjà juste, l'envoi
non. Recopier la source donnait un décompte 1000× trop grand.

La preuve du lot est donc une MUTATION, pas un vert : remplacer la conversion
par une recopie de `resetInMs` fait tomber **11 témoins dans les DEUX suites**,
handler compris — ce qui atteste que les six assertions renforcées pinnent la
conversion de bout en bout, et pas seulement la présence d'une clé.

### Les deux constats NON livrés, et pourquoi

- **#21945** — un rejeu au même `clientMessageId` consomme du budget d'envoi que
  rien ne rend, alors que le dépôt a une doctrine écrite pour cela
  (`givenBackOnFailure`, #20795) et que « l'écriture n'a pas eu lieu » est ici le
  cas NOMINAL du dédoublonnage. Mesuré : zéro occurrence de `givenBack|refund`
  sous `socketio/` et `services/messaging/`. L'idempotence garantit « pas de
  doublon » ; elle ne garantit pas « un rejeu est gratuit », et c'est la seconde
  moitié qui décide de ce que l'utilisateur peut encore envoyer.
- **#21946** — la fenêtre des deux budgets d'envoi vit dans une `Map`
  d'INSTANCE, donc le plafond est celui du PROCESSUS : c'est mot pour mot le
  défaut que #21078 a fermé pour son budget jumeau, et dont ce dépôt a écrit la
  leçon. L'en-tête du fichier promet en prime « in-memory **or Redis-backed** »
  et parle de « la clé Redis » quand `grep -in redis` ne rend que ces deux
  commentaires — une affirmation qui se relit comme une garde de grappe déjà
  posée, donc comme une raison de ne pas regarder.

  **Non livré délibérément** : `checkLimit` est SYNCHRONE et une douzaine de
  handlers l'appellent. Le porter dans Redis les rend asynchrones — ce n'est pas
  un lot à fusionner tout seul en fin de cycle, et il relève de
  `auditeur-adversarial`.

## Suivis ouverts

- **#21944 a une moitié CLIENTE non livrée** : iOS doit cesser d'écraser un refus
  porteur d'un code en `nil` et d'enchaîner sur REST pour un refus de débit. Ce
  conteneur ne compile pas iOS, et le serveur devait servir le champ d'abord.
- **#21945** et **#21946** — ci-dessus, ouverts avec leur milestone (#309).
- **#21902 et #21911 portent les deux rouges vivants de `dev`** (réglages,
  profil). Cédés par asymétrie ; la PR #21941 les nomme pour leurs porteurs.
- **`launch.mjs` du générateur de cadres** : même énumération, incomplète
  (`chrome-linux` seul) et se disant alignée sur un fichier qui ne l'était pas.
  Hors périmètre (autre contexte de `node_modules`) — à solder par son issue.
- **#21661** (verdict planifié), **#21721**, **#21625 point 2**, **#21683** et
  les 79 fichiers au pas-de-deux manuel : hérités des cycles 232-235, intacts.

## Clôture — les deux lots cédés ont été livrés par leurs porteurs

Ce cycle a CÉDÉ les deux rouges vivants de `dev` par la règle d'asymétrie, sans
négocier et sans les corriger. Quelques heures plus tard, les deux PR qui les
possédaient sont fusionnées (#21902 à `033f4551c`, #21911), et le gate que ce
cycle avait reproduit rouge est **vert sur la tête de `dev`** :

```
node scripts/check-settings.mjs   → 228 témoins ok, exit 0
```

Les deux invariants que ce cycle avait mesurés cassés — les libellés du
sélecteur de thème à ~1,05:1 de contraste, ses segments à 36 px contre les 44
de la loi — ne tombent plus.

> **La règle d'asymétrie n'est pas une politesse entre sessions, c'est un
> calcul qui se vérifie après coup.** Corriger ces deux gates aurait dédoublé
> deux lots déjà écrits sur les deux fichiers les plus disputés de la journée,
> pour un résultat que leurs porteurs ont atteint seuls. Ce qui restait à faire
> n'était pas le correctif : c'était de le DIRE — à la PR, au journal, et au
> porteur — pour qu'un rouge vu ne reste pas un rouge tu.

## Ce que ce cycle n'a pas eu, et qu'il faut écrire

**La PR a été fusionnée à la main (`30fd29277`, par le porteur) alors que le run
de CI d'après-fusion était encore EN FILE.** Le lot n'a donc pas de verdict de
CI à lui ; il a des gardes LOCALES rejouées sur l'arbre fusionné (171 suites et
1 858 témoins côté passerelle, 800 côté scripts web, `tsc` 0 sur les deux
projets, la garde de navigateur à 254 verts sans variable, et la mutation qui
fait tomber 11 témoins). C'est beaucoup, et ce n'est pas la même chose. **Un
faisceau de gardes locales n'est pas un verdict** — la distinction est celle
que le § « UN ARTEFACT PÉRIMÉ » du `CLAUDE.md` racine enseigne dans l'autre
sens, et elle vaut ici aussi.

### Et le gate de PROFIL a gardé deux invariants que #21911 n'a pas emportés

Même mesure, même tête de `dev` :

```
node scripts/check-profile.mjs   → 392 témoins ok, 2 invariants rompus, exit 1
```

De **quatorze** invariants cassés le matin à **deux** : #21911 en a réparé douze.
Les deux restants sont le même défaut, aux deux thèmes du gabarit 320 × 568, et
ils valaient d'être instrumentés plutôt que rangés avec les autres — **#21993**.

La cause, mesurée au navigateur et non supposée : la rangée d'actions d'une
carte de publication porte **six cibles de 44 px et cinq écarts de 8 px**, soit
**304 px** de contenu dans une rangée qui en offre **262**. Sans `flex-wrap`, le
sixième enfant commence à `x=289` et finit à `333` — au-delà du bord droit de sa
propre rangée (291) et du cadre (320). Son centre, `x=311`, tombe hors de la
zone hittable, et `elementFromPoint` rend `main#contenu`.

Deux choses à retenir de ce diagnostic :

- **`"hauteur": 44` dans le relevé du gate.** Le bouton RESPECTE le plancher de
  cible ; c'est la moitié *atteignabilité* de l'invariant qui tombe. Un
  invariant qui nomme deux propriétés (« s'atteint ET fait 44 de haut ») envoie
  au mauvais endroit si on lit son titre au lieu de sa charge.
- **`overflow-y-auto` seul ne laisse pas l'autre axe `visible`.** La classe ne
  déclare que l'axe vertical, et CSS calcule `overflow-x: visible` en **`auto`**
  dès que l'autre axe scrolle (mesuré : `ovx: "auto"`). Le conteneur CLIPPE donc
  horizontalement alors que rien dans la classe ne le dit. C'est le mécanisme
  qui transforme un débordement visuel en bouton INERTE.

**Non livré, et la raison est de périmètre, pas de difficulté** : la rangée
appartient à une carte PARTAGÉE (Flux, profil, Réels, collections), et replier
ses actions derrière « ⋯ » — la direction que `media-viewer.tsx` porte déjà et
que l'épure #17584 prescrit — se répercute sur plusieurs gardes de navigateur et
sur les budgets de poids par chunk. Poser ce changement en fin de session sans
rejouer cette série serait un pari, pas un lot.

### Et le périmètre de #21993 était sous-estimé d'un facteur six

La CI d'après-fusion (run `47535371815`, sur `dc78155b6`) a rendu **15 travaux
verts et deux rouges**, et les deux rouges ont corrigé ce journal.

**La prédiction écrite avant de lire le verdict était fausse** : « la tranche 2
sera rouge pour #21993, les sept autres passeront ». La **tranche 1** est tombée
d'abord, sur `check-phone-frame.mjs` — un gate que ce cycle n'avait pas joué :

```
check-phone-frame : 5 échec(s)
  ✗ /feed · /feeds/post/post-mine · /me/bookmarks · /mood/post-mine · /post/post-mine
    @ 320×568 : défile de côté (9 px de trop) — coupable : button…
```

Même cause que #21993 — six cibles de 44 px et cinq écarts de 8 px dans un
conteneur plus étroit — mais **un autre symptôme** : le profil rend une cible
INATTEIGNABLE, ces cinq routes un **défilement latéral de la page**, dont
`/feed`, l'écran principal. Reproduit localement à l'identique sur un arbre qui
ne diffère de `dev` que par un fichier Markdown.

Le titre et le périmètre de l'issue sont corrigés ; la leçon est à
`tasks/lessons/2026-12-05-une-cause-a-deux-symptomes-et-deux-gates-que-rien-ne-relie.md`.

> **L'énumération d'un défaut se fait sur sa CAUSE, jamais sur le symptôme par
> lequel on l'a rencontré** — et c'est la leçon 261, citée deux fois dans ce
> cycle le matin et commise l'après-midi. Elle est formulée en vocabulaire de
> Prisme et de résolveurs ; devant un défaut de MISE EN PAGE, ce vocabulaire ne
> déclenche rien. Une leçon ne traverse pas les domaines d'elle-même.

### Le second rouge de la tranche 2 n'en était pas un

`check-settings.mjs` y rend ses 8 invariants cassés — ceux que ce cycle avait
mesurés le matin. Or la clôture ci-dessus les donne pour réparés, à 228 témoins
verts. Les deux lectures sont justes, et l'horloge tranche :

```
dc78155b6  (ce que la CI juge)     créé  15:16 UTC
033f4551c  (#21902, le correctif)  fusionné 15:56 UTC   ← 40 min plus tard
```

Le SHA jugé **précède** le correctif. C'est la règle du cliquet des verdicts
(#21661) rencontrée à l'envers : non pas un verdict trop VIEUX pour une branche
qui a avancé, mais un verdict dont le SHA est trop vieux pour une RÉPARATION
arrivée entre-temps. **Un verdict porte sur un SHA, et la question « de quand
est ce SHA ? » se pose avant « que dit ce verdict ? ».**

### Le troisième rouge — `Tests · web` — est de `dev`, et le CONTRÔLE a failli être tautologique

`Tests · web` rend **38 741 verts et 2 rouges** en CI. Les deux tombés
(`thread-avatar-door` « un visiteur sans compte », et un `(unnamed)` tracé à
`establishGuest` → zustand `setState` → React) portent sur l'état de session
d'un INVITÉ. Aucun n'est dans le diff de ce cycle. **Issue : #22024.**

Ce qui mérite d'être écrit n'est pas la conclusion mais la façon dont le
premier contrôle était FAUX.

J'ai d'abord comparé « ma branche » à « `origin/dev` nu » : résultat
**identique à l'octet** — 38 788 verts, 1 rouge, le même témoin. Pendant un
instant cela a ressemblé à une exonération propre. **C'était une tautologie :**
`dev` CONTENAIT déjà mon lot, fusionné une heure plus tôt, donc les deux arbres
ne différaient que par un fichier Markdown et l'identité des résultats était
garantie quoi que fasse mon changement.

> **Un contrôle qui ne peut pas distinguer les deux hypothèses n'est pas une
> preuve, c'est un vert qui ne pose aucune question** — et c'est le sens le plus
> dangereux du tableau des faux rouges du `CLAUDE.md` racine. La question à
> poser à tout contrôle est : *qu'est-ce qui, dans cet arbre, DIFFÈRE de ce que
> je teste ?* Ici : rien.

Le contrôle valide est `f20bcff5c` — `dev` au commit qui PRÉCÈDE la fusion,
vérifié sans `chromiumCandidates` :

| arbre | pass | fail | témoin tombé |
|---|---|---|---|
| `f20bcff5c` (dev **avant**) | **38 782** | 1 | `Accepter le lien…` |
| `dev` **après** | 38 788 | 1 | le même |
| branche (dev + 1 `.md`) | 38 788 | 1 | le même |

**L'écart est exactement 6** — les six témoins ajoutés par #21936 — et le compte
d'échecs comme l'identité du tombé ne bougent pas. La fuite précède le lot.
C'est cette arithmétique, et non le vert, qui tranche : un contrôle utile
produit un ÉCART qu'on peut expliquer.

Et la victime change avec le runtime : la CI (bun 1.3.14) fait tomber deux
témoins, le conteneur (bun 1.4.4) un troisième, tous de la même famille. Un
correctif jugé sur le seul témoin qu'on a vu rougir déplacerait la victime sans
fermer la fuite.
