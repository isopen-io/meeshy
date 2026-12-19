# Cycle 231 — la garde qui se taisait, le budget qui mesurait l'hôte, et le quatrième canal d'une mention (#21472, #20971, #21658)

**Date** : 2026-12-05 · **Branche** : `claude/exciting-planck-5sjb79` · **PR** : #21657

## Comment ce cycle a commencé

Par le bloqueur que le cycle 229 avait laissé écrit : « #21472 bloque la fusion
de #21463 ». La routine exige « CI verte, puis fusion », donc la première
question n'était pas « quel défaut chercher ? » mais **« pourquoi la CI ne peut
pas rendre un verdict ? »**.

L'issue #21472 décrivait un mécanisme précis : un témoin au budget d'horloge
trop juste faisant tomber 199 fichiers par cascade, et une garde anti-cascade
elle-même rouge sur `dev`. **Trois de ses quatre affirmations sont fausses, et
chacune l'est pour une raison différente.** Instruire un bloqueur hérité a coûté
plus que de le croire, et c'est là que le cycle a trouvé ses deux lots.

## Le premier lot : une garde qui ne gardait RIEN, et ne le disait pas

### Le défaut

`act-leak-guard.ts` tenait la PROPRIÉTÉ de ses portées `act()` d'un
`AsyncLocalStorage` posé par `enterWith` dans le `beforeEach` global. Mesuré,
même fichier, deux runners :

```
bun 1.3.14 (épinglé par la CI)     → IN_BODY=hook      → la garde tient
bun 1.4.4  (conteneurs de session) → IN_BODY=undefined → la garde ne tient RIEN
```

Sous 1.4.4, chaque hook et le corps du témoin tournent dans des contextes
asynchrones FRÈRES — `getStore()` rend `undefined` dans le corps **et** dans
`afterEach`. Les DEUX mécanismes tombaient avec lui, **dont celui qui n'en avait
aucun besoin** :

```ts
return owner !== undefined && isThenable(result) ? hold(owner, result, …) : result;
//     ^^^^^^^^^^^^^^^^^^^^^ sans propriétaire, AUCUNE portée n'est inscrite,
//                           donc `afterEach` n'a jamais rien à refermer.
```

> **Un mécanisme qui n'a pas besoin d'une capacité ne doit pas être branché
> dessus.** La question à poser à toute garde à deux mécanismes :
> **lequel survit à la perte de la capacité du plus exigeant ?** — et si la
> réponse est « aucun », c'est un défaut de CÂBLAGE, pas de conception.

### Et le rouge local a été lu comme un rouge de dépôt

Une garde qui ne garde plus **ne rend aucun rouge** : elle laisse passer. Le seul
témoin qui s'en plaignait était le sien, par un compte inexpliqué
(`expect(pass).toBe(3)`, reçu `0`) — et c'est ce compte qui a fait écrire au
cycle 229 « la garde anti-cascade est rouge sur `dev` ». **Elle est VERTE sur
`dev`.** Cinquième espèce de rouge local, ajoutée au tableau du `CLAUDE.md`
racine : les quatre précédentes s'effacent par une commande dans le dépôt,
celle-ci se CONSTATE, et son discriminant est un numéro de version qui ne se lit
nulle part dans le code.

### Le correctif, et ce qu'il refuse de prétendre

- la fermeture forcée s'inscrit sous le compteur de module à défaut de
  propriétaire (`store ?? current`) : aucun contexte requis, elle tient sur les
  deux runners et **nomme les DEUX coupables du trio à leur ligne** ;
- la levée du mécanisme 1 ne se prononce QUE sur une propriété connue — accuser
  un témoin d'un `act` qu'on ne sait pas attribuer serait pire que se taire ;
- **une garde qui ne peut pas tout tenir le DIT** : une sonde
  (`0-propriete-du-contexte.fixture.ts`) mesure le régime de l'hôte, et le témoin
  affirme celui qui tient ;
- **un témoin de l'AMPLIFICATION**, qui ne parle d'aucun mécanisme — « un
  dépassement ne fauche plus le fichier suivant en entier ». C'est la seule
  mesure qui dirait qu'une garde a cessé de garder, parce qu'elle ne dépend
  d'aucun de ses mécanismes.

Quatre alternatives ont été MESURÉES puis écartées, et les deux premières le
sont par une erreur de l'outil, pas par un goût : patcher `bun:test` lève
`TypeError: Attempted to assign to readonly property` (`configurable: false`) ;
bun n'expose ni `expect.getState()` ni `testPath` ; rejeter tout `act()`
concurrent tire sa victime au sort entre le corps abandonné et le témoin
innocent ; et sniffer `Bun.version` serait faux en silence le jour où bun répare
`enterWith`.

## Le second lot : un budget d'horloge qui mesurait le transpileur

`top-band-hold.test.tsx` sondait le DOM **500 × 20 ms** pour attendre deux chunks
`lazy()`. #21432 avait élargi ce budget de 3 s à 10 s trois jours plus tôt ; il
expirait quand même (10 257 ms puis 11 097 ms en CI, 1 234 ms sur ce poste).

Les MÊMES modules, importés dans `beforeAll`, entrent dans le cache de modules du
processus : l'usine de `lazy()` les retrouve résolus, et **UN tour de rendu
suffit** — vérifié en abaissant la borne à 1, le témoin reste vert. Le budget de
la SORTIE se dérive désormais de `BANNER_EXIT_MS`, la durée que le composant
DÉCLARE.

> **Un budget attaché à une durée DÉCLARÉE tient sur n'importe quel hôte ; un
> budget attaché à la vitesse d'un transpileur, non.** Et élargir le second est
> ce qu'un lot avait déjà fait : il a expiré trois jours plus tard.

## Ce que l'instruction de #21472 a mesuré, et qui devient #21658

La cascade décrite par l'issue n'existe pas. Les mesures :

| affirmation de #21472 | mesuré |
|---|---|
| « 200 rouges causés par cette PR » | ensemble IDENTIQUE (200/200) sur `dev` NU, run 47434267699, sha `0c05d8a8` |
| « cascade partie de `top-band-hold` » | 1er rouge au fichier **748**, suivants au **2761**, **2 012 fichiers VERTS entre les deux** |
| « la garde anti-cascade est rouge sur `dev` » | VERTE sous 1.3.14 ; et **aucun `ActLeftOpenError` dans le journal CI** — elle n'a rien eu à refermer |
| « le budget de `top-band-hold` est calibré trop juste » | **vrai** — le seul des quatre |

La grappe de queue est une FAMILLE : les témoins d'ANIMATION de `kit/`, `game/`
et `admin/`, dont le spy sur `Element.prototype.animate` ne reçoit rien, entourés
de deux signatures de contamination inter-fichiers (`Detected multiple
renderers`, `An update to FaceAvatar … not wrapped in act`). Elle ne se reproduit
PAS localement :

| mesure | verdict |
|---|---|
| suite complète, bun 1.4.4 | 37 355 / 1 |
| suite complète, **bun 1.3.14** (la version de la CI), 2 914 fichiers | **37 567 / 1** |
| fenêtre des fichiers 2 730 → 2 830, dans l'ORDRE du run | 1 921 / 0 |
| suite complète, 1.3.14, **avec `--coverage`** (la commande RÉELLE de la CI) | 5 rouges, **tous de la famille des IMAGES** (`driveMediaFrames`, `frameDrive`) |

Cinq, pas deux cents — mais de la même nature. `--coverage` est la seule
différence de commande identifiée entre la CI et une mesure locale, et elle n'est
pas neutre. Suite : **#21658**.

> **« Ces deux rouges se suivent » n'est pas « celui-ci cause celui-là ».** La
> mesure qui tranche est l'ORDRE DU RUN, pas l'ordre du rapport final : le
> journal de CI numérote ses fichiers, et 2 012 verts entre deux rouges ferment
> la question en une commande.

Et une seconde chose, trouvée en cherchant un verdict récent de `dev` : **les
runs de `dev` sont presque toujours `cancelled`** par le groupe de concurrence,
`dev` bougeant toutes les quelques minutes. Le dernier verdict COMPLET de
`Tests · web` sur `dev` datait de plusieurs heures. Une routine dont le critère
de fusion est « CI verte » dépend donc d'un verdict que la branche obtient
rarement.

## Le troisième lot : le quatrième canal d'une mention (#20971)

Le cycle 229 laissait #20971 avec « trois de ses quatre populations déjà
fermées ; il reste la demande de message en attente. Remesurer avant d'écrire une
ligne. » Remesuré, et la remesure a changé le REGISTRE du défaut.

### Ce que l'issue dit, et ce qui est faux dedans

#20971 range cette population parmi « ceux qui n'ont pas le droit de LIRE le
message ». C'est faux, et c'est vérifiable : aucune route de
`routes/conversations/` ne porte de refus sur `messageRequestAt`, et la BOÎTE DE
DEMANDES existe précisément pour que le destinataire voie la conversation
(médias floutés, texte visible) et puisse « Répondre », ce qui vaut accord
(#16053).

Le défaut n'est donc pas une FUITE : c'est une incohérence de CANAL. La loi de
#14107 est qu'une demande non acceptée ne **s'annonce** pas — « ni bannière, ni
mention, ni réponse ne la lui annoncent ». La boîte aux mentions est un canal
d'annonce en mode PULL, et elle sortait la demande de sa boîte pour la poser dans
la liste des choses qui réclament l'attention du destinataire. Pour une demande
CONTENUE (RG-21, vers un mineur), la règle écrite est littéralement « aucune
notification ni mention » : là, le canal PULL contredit une règle NOMMÉE.

> **Une population peut être taisible sans que son contenu soit secret.** Lire
> « canal à taire » comme « texte à protéger » aurait fait écrire une garde de
> confidentialité là où il fallait une garde de cohérence — et le dépôt se serait
> retrouvé avec une protection qui ANNONCE plus qu'elle ne tient, ce que le
> cycle 124 a déjà payé dans l'autre sens.

### Deux pièges du correctif, tous deux mesurés

**1. Le prédicat partagé a la bonne règle et la MAUVAISE GRANULARITÉ.**
`pendingRequestUserIds` répond « quels UTILISATEURS taire dans UNE
conversation ». Ici le lecteur est UN, sur PLUSIEURS conversations : son
`User.id` entrerait dans l'ensemble dès qu'une SEULE de ses conversations porte
une demande, et TOUTES ses mentions tomberaient. L'employer aurait rendu un
témoin vert pour une raison fausse. La clause partagée, elle, a la bonne
granularité : `viewerRequestClause('exclude')` est ce que
`GET /conversations?requests=exclude` pose pour retirer les demandes de la liste
principale — la même question, par LIGNE.

**2. L'étaler aurait retiré la garde de bannissement, en silence.**
`viewerRequestClause` porte une clé `OR` ; `PARTICIPATION_VIVANTE` aussi
(`unsetOrNull('bannedAt')`), et son doc-comment le dit : « un `where` qui a déjà
le sien passe par `AND` ». Côte à côte, la seconde gagne. **Mesuré** : la
mutation « étalement au lieu de `AND` » fait tomber TROIS témoins sur deux
suites, dont celui du lecteur actif-et-banni que #20969 venait de poser.

> **Composer deux clauses partagées n'est pas les additionner.** Une loi qui
> publie sa forme (`OR`) publie aussi sa règle de composition, et la lire fait
> partie de la reprise — sans quoi le lot d'après retire la garde du lot d'avant
> sans qu'un seul témoin ne rougisse dans SA suite.

## Preuve

| gate | verdict |
|---|---|
| `act-leak-guard.test.ts` | **3/3 sous bun 1.4.4 ET sous bun 1.3.14** |
| `top-band-hold.test.tsx` | 1/1, 851 ms (borne du 1er tour abaissée à 1 : toujours vert) |
| ROUGE prouvé — garde d'avant + témoin d'après, 1.4.4 | 0 pass / 5 fail, `ActLeftOpenError` absent |
| `mentions-me-pending-request-20971.test.ts` | 5/5 ; **ROUGE prouvé** : 1 rouge / 5 avant correctif |
| mutation « étalement au lieu de `AND` » | **3 rouges / 2 suites** — la composition est portante |
| les 5 suites de `routes/mentions` | 48/48 |
| `src/__tests__/unit/routes` + `src/services/messaging/__tests__` | **1 089 suites, 16 108 témoins** |
| `npx tsc --noEmit` (passerelle) | 0 erreur |
| `bun run type-check` (`apps/web`) | 0 erreur |
| cliquets `audience-law-scope`, `audience-law-nested-scope` | 29/29 |
| `claude-md-paths-exist-guard`, `lessons-numbering-single-key-guard` | 11/11, 4/4 |
| suite web COMPLÈTE, bun 1.3.14, 2 914 fichiers | 37 567 / 1 (`useEffacingControl`, hors périmètre) |

## Ce que ce cycle laisse ouvert

- **#21658** (ouverte par ce cycle) : `Tests · web` rouge sur `dev`, 200 témoins
  d'animation, par fuite d'état entre fichiers. Irreproductible localement ; la
  piste est `--coverage` + la lenteur de l'hôte, et la bissection se fait par
  PRÉFIXE dans l'ordre du run (la fenêtre 2 730-2 830 est verte seule).
- **Les runs de `dev` sont presque toujours annulés** par la concurrence. Cela
  mérite peut-être son issue : une branche dont le critère de fusion dépend d'un
  verdict qu'elle n'obtient pas.
- **#20415 / #20410** — inchangés depuis le cycle 228 : ils exigent un train de
  release iOS, hors de portée d'un conteneur sans Xcode.
- **#20971 est fermée par ce lot**, mais son énoncé reste à corriger pour la
  postérité : la population n'était pas « sans droit de lire », et un futur lot
  qui reprendrait sa phrase écrirait une garde du mauvais registre.

---

## CHAPITRE FINAL — les 199 rouges sont trouvés, et `Tests · web` est VERTE

Ce journal s'est clos, plus haut, sur « #21658 : irreproductible localement ; la
piste est `--coverage` + la lenteur de l'hôte ». **Les deux pistes étaient
fausses, et le cycle a continué.** Résultat : PR #21657 fusionnée dans `dev` le
2026-12-05 à 05:12 UTC, CI entièrement verte sur `6ec04769` (run 47480251847),
`Tests · web` à **37 837 témoins / 0 rouge**, contre 200 au départ.

### La méthode, qui vaut plus que les cinq correctifs

Ni le fichier seul, ni la suite entière. **La FENÊTRE** — les fichiers du run,
dans son ordre, par tranche de 200 :

| expérience | sensibilité | verdict |
|---|---|---|
| un fichier seul | trop FAIBLE : processus propre, toutes les préconditions vraies | vert |
| la suite ENTIÈRE | trop FORTE : elle contient aussi les fichiers qui réparent l'état par hasard | vert |
| **la fenêtre** | garde l'ORDRE, retire le bruit | **rouge, en 140 s** |

Puis dix sondes de bissection par préfixe, ~6 min chacune, pour passer de
« quelque part dans 2 881 fichiers » à un nom.

### Les cinq coupables, et la forme qui se lit comme du code correct

| # | fichier (rang) | ce qui restait derrière | rouges |
|---|---|---|---|
| 1 | `lib/view/use-pull-to-refresh.test.tsx` (1166) | `HTMLDivElement.prototype.scrollTop` en accesseur SANS mutateur, jamais rendu | **195** |
| 2 | `lib/view/exit-presence.test.tsx` (1242) | `animate` « rendu » par AFFECTATION d'une valeur HÉRITÉE | 3 |
| 3 | `lib/view/list-reorder-flip.test.ts` (1192) | idem, + `getBoundingClientRect` | 3 |
| 4 | `lib/view/list-reorder-flip-sections.test.ts` (1218) | idem | 3 |
| 5 | `lib/view/use-setting-focus.test.tsx` | `scrollIntoView` redéfini dans un témoin, jamais rendu | 3 |

La n°1 casse le RENDU, pas les assertions de défilement : les modules étant en
mode strict, `el.scrollTop = x` **LÈVE** sur un accesseur sans mutateur.

La n°2 est la leçon du cycle :

```ts
const original = HTMLElement.prototype.animate;  // animate vit sur Element.prototype → LECTURE PAR HÉRITAGE
HTMLElement.prototype.animate = original;        // → crée une propriété PROPRE : une OMBRE définitive
```

> **Un `x.p = original` ne rend un état que si `original` venait d'une propriété
> PROPRE de `x`.** Sinon il en fabrique une, qui masque le parent pour tout le
> processus — et l'espion de chaque fichier suivant n'est plus jamais appelé.

### Trois choses que ce chapitre a appris sur la MÉTHODE

**1. Un canari ne voit que la propriété qu'il espionne.** Les quatre premières
fuites ont été trouvées avec `meeshy-segmented.test.tsx`, canari d'ANIMATION ; le
même balayage a déclaré `use-setting-focus` propre. C'est le NOM des rouges
restants (`MeeshyColorDots`, `AdminTabs`) qui a désigné le bon canari — pas
l'intuition du motif. **Lire ce que la CI NOMME avant de chercher ce qu'on
reconnaît.**

**2. Les neuf autres candidats du même motif ont été MESURÉS, pas corrigés.**
Chacun joué devant le canari : zéro rouge pour les neuf. Un correctif en aveugle
en aurait touché neuf pour rien, et chaque ligne touchée est une occasion de
casser un témoin qui marche.

**3. Le correctif qui précharge peut détruire la PRÉMISSE du témoin.** Le premier
jet importait `mini-audio-player` dans `beforeAll` — exactement le remède
appliqué à la bannière. La pastille passait alors de `shown` à `leaving` au
moment où le témoin l'affirme : la lenteur du mini-lecteur n'était pas un
obstacle à contourner, c'était le SUJET. **Avant de préchauffer ce qu'un témoin
attend, demander lequel de ses attentes est une précondition et lequel est
l'objet de la mesure.**

### Et ce que le cycle a fait de ses propres erreurs

Trois affirmations de ce journal ont été écrites puis mesurées fausses dans le
même cycle : « `--coverage` déplace le verdict » (artefact d'arbre, corrigé),
« la piste restante est l'hôte » (faux), et le préchargement du mini-lecteur
(net-négatif). Les trois sont corrigées là où elles ont été écrites — commentaire
d'issue, `budgets.json`, doc-comment du témoin — **et non effacées** : c'est
l'écart entre les deux qui dit à un cycle futur que la mesure a eu lieu.

> **Le diagnostic hérité le plus cher n'est pas celui qui manque : c'est celui
> qui est précis, écrit avec assurance, et jamais confronté.** #21472 décrivait
> un mécanisme en quatre points dont trois étaient faux, et il a envoyé deux lots
> élargir un budget d'horloge (#21432 puis celui-ci) pendant que le défaut était
> un descripteur non rendu à 400 fichiers de là.

### Ce que ce chapitre laisse ouvert

- **Le cliquet des fuites de prototype n'existe pas.** Les cinq coupables ont été
  trouvés par bissection, les neuf innocents par une mesure qui ne se rejoue pas.
  Ce qu'il faudrait refuser statiquement est écrit dans le commentaire de
  clôture de #21658 (trois formes, dont une qui demande de savoir où vit la
  propriété).
- **#21666** (`décision-produit`) : trois relèvements du plafond de première
  peinture en trois jours. Le lot a relevé 103 → 104 **en attribuant les octets
  au module près** — ce que les deux relèvements précédents n'avaient pas fait —
  mais la question « faut-il un plafond arbitré une fois, ou une règle ? » est au
  porteur.
- **#21661**, fermée par le cycle 232 pendant celui-ci : `dev` n'obtenait plus de
  verdict CI (35 runs annulés sur 40 en 5 h, zéro vert). Les deux rouges que ce
  lot a réparés (`Qualité TS`, `Gardes du dépôt`) **empêchaient `Tests · web` de
  tourner du tout sur `dev`** — c'est pour cela que personne ne voyait les 200
  bouger.
