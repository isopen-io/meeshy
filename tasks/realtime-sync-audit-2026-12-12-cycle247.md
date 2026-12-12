# Cycle 247 — `dev` était rouge sur deux témoins instables, et un audit adversarial a cassé mon propre lot

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-8ht05y` ·
**Issues livrées** : #22835, #22786 (PR #23445, fusionnée), #23429, #23443, #23404, #23405 (PR #23446) ·
**Issues ouvertes en chemin** : #23447, #23458, #23459, #23460, #23461 ·
**Instruit par** : cycle 246 (#23402 et son balayage de la classe), leçon 261, #21945, #22036, #20795, #21946

## Comment ce cycle a choisi ses lots

`node scripts/ci/dev-verte.mjs` a répondu **ROUGE** : un verdict `failure` du
2026-12-11T22:05:30Z, trois jobs rouges dont deux causes et un agrégat.

| job | ce qui tombait |
|---|---|
| `Tests · web` | 40 467 verts, **1 rouge** — `AdminEntityList > seule la colonne primaire porte un lien`, 0 lien trouvé |
| `Web · gardes navigateur · tranche 3` | `check-access-column` — « validation en cours @ 1440×900 : aucun contenu perceptible trouvé » |

**Les deux avaient déjà leur issue**, et aucune n'était réclamée
(`lot-libre.mjs` : LIBRE pour les deux) : #22835 (deux verdicts différents sur
un même commit) et #22786 (5 rouges sur 5 dans un clone de longue durée, 3
verts sur 3 dans un worktree neuf, mêmes sources et même `dist`). Un `dev`
rouge dont les deux causes sont des témoins instables déjà diagnostiqués est le
lot le plus rentable du dépôt : il débloque toutes les autres fusions.

Les quatre lots suivants viennent du **relevé que le cycle 246 a laissé
ouvert** — « trois budgets restent de la classe, chacun avec son issue ».

## Lot 1 — la matrice servie à un témoin n'est pas à la merci d'un voisin (#22835)

Le chemin complet est dans
`tasks/lessons/2026-12-12-un-singleton-de-module-partage-par-tous-les-fichiers-d-un-processus-de-test-perd-ce-qu-un-voisin-vide.md`.
En une phrase : `appQueryClient` s'abonne à `sessionStore` et vide TOUT le cache
à chaque changement d'identité ; les deux sont des singletons de module,
partagés par tous les fichiers d'un processus `bun test` ; un voisin qui
établit ou quitte une session — y compris par un travail asynchrone qui
atterrit après la fin de son fichier — retirait la matrice du témoin en cours,
et un lien d'entité se rendait en `<span>` (le composant est fail-closed).

Deux choses apprises en l'écrivant, et la seconde a coûté une rédaction :

- **Le voisin n'a pas été identifié, et ça n'importe pas.** La matrice servie à
  un témoin est un FAIT du témoin. Elle se pose désormais en deux endroits dont
  un seul survit à `clear()` : la donnée, et les **DÉFAUTS de la clé**, qui
  vivent sur le client et non dans le cache (vérifié sur query-core 5.108 :
  `clear()` ne vide que les deux caches). Fermer la porte pour tous coûte moins
  cher que trouver celui qui est passé par là.
- **Le premier témoin ne pouvait pas tomber.** Il montait le lien, provoquait le
  changement de session, puis relisait le DOM : vert des deux côtés de la
  mutation, parce qu'un lecteur DÉJÀ monté garde la dernière valeur de son
  observateur. Celui qui tombe est le sous-arbre monté APRÈS le vidage — un
  observateur neuf qui relit un cache vide. C'est la rangée d'une liste dont les
  données arrivent au tour suivant, donc exactement la forme du rouge de `dev`.

## Lot 2 — la colonne des pages d'accès se mesure une fois POSÉE (#22786)

`check-access-column.mjs` lisait la géométrie **400 ms** après avoir vu l'ancre
de l'état. Les états d'accès paraissent par une animation CSS
(`.signup-spring`, 320 ms) dont les images intermédiaires portent un
`transform` : le délai est un pari sur la vitesse de la machine (cliquet
#7176).

Le gate attend désormais le FAIT que les 400 ms approximaient : **aucune
animation en cours** (`document.getAnimations()`), du contenu perceptible, et
une géométrie identique au sondage précédent.

**La première version du correctif a rendu DEUX rouges neufs**, et c'est la
mesure la plus instructive du lot : avec la seule stabilité de la COLONNE, le
gate mesurait trop tôt — la colonne atteint ses 384 px pendant qu'un bouton
grandit encore (« Valider mon compte maintenant » à 292,9 px dans un conteneur
de 302). La signature de stabilité porte donc **tout ce que le gate juge**,
actions comprises.

> **Remplacer un délai par un fait demande de nommer le fait que le délai
> couvrait, et il est souvent plus large que celui qu'on voit.** Le délai
> couvrait « l'écran a fini de paraître » ; la première version a nommé « la
> colonne ne bouge plus », qui en est un sous-ensemble strict.

Et l'attente ne RECOPIE pas le prédicat du perceptible : elle appelle la mesure
elle-même, installée dans la page. Deux définitions du perceptible, c'est une
attente qui verdit sur un fait que la mesure ne lit pas.

Preuve : 18 états × 3 gabarits verts (« validation en cours » comprise aux
trois — elle ne mesurait RIEN à 1440×900), et **10 passages consécutifs verts**
dans le clone de longue durée où l'issue mesurait 5 rouges sur 5.

## Lots 3 à 5 — les deux derniers budgets de la classe, et le cœur extrait

Le cycle 246 avait laissé trois issues ; deux sont fermées ici (#23404,
#23405), la troisième n'est pas de cette classe (#23406).

**#23404 — `call:force-leave` et `call:leave`.** Le plus sévère du relevé, pour
une raison qu'il faut dire : **le no-op n'est pas le cas du rejeu, c'est le cas
NOMINAL, et le client le PRESCRIT** — iOS émet `call:force-leave` avant CHAQUE
appel sortant, et son commentaire dit « idempotent, no-op si pas de zombie ».
Mesuré : vingt pré-vols sans zombie remplissaient le seau de 20 et fermaient la
terminaison d'appel suivante, qui le PARTAGE.

L'instruction du point 1 de l'issue — « le rendu ou le retrait du pré-vol ? » —
est écrite dans l'issue avant la première ligne, et tranche pour le rendu :
le pré-vol répare une panne réelle du serveur (une participation zombie ferme
`call:initiate` pour toute la conversation), et la rétrocompatibilité impose que
les versions iOS déjà livrées continuent de l'émettre.

**#23405 — l'enregistrement d'appel.** Deux branches rendaient `success` sans
rien écrire. L'issue demandait de trancher les deux séparément, et la question
était juste : un consentement déjà donné pourrait être une LECTURE SERVIE.
Mesuré : non — son ack ne porte ni la phase du fil, ni les consentements, ni le
démarrage. **Mais les deux ne se RECONNAISSENT pas pareil**, et c'est la
décision de structure : un éventail VIDE est l'issue nominale d'un PREMIER
consentement — qui a bien écrit — autant que celle d'un consentement répété. Un
handler qui aurait déduit l'inertie de `broadcasts.length === 0` aurait rendu le
jeton de chaque premier consentement, sur la branche la plus fréquente. D'où
`RecordingOutcome.sansEffet`, DÉCLARÉ par l'autorité et APPLIQUÉ par le
handler : deux moitiés, un témoin chacune.

**Le cœur a été extrait par la famille qui en aurait écrit la cinquième
copie.** #23404 avait écrit, dans son propre doc-comment, qu'extraire était un
lot à part ; #23405 a changé l'arbitrage. Les trois familles aînées restent à
migrer (#23447), et ce qui NE déménage pas est délibéré : le discriminant de
chaque famille, son allocation, et son arbitrage de sévérité — c'est là qu'un
futur lot de cette famille les cherchera.

**Et #23405 a trouvé un double PARTIEL que `tsc` ne pouvait pas voir** (le
`tsconfig` exclut les tests) : le harnais passait `{ checkLimit }` seul, si bien
que les trois verbes rendaient `INTERNAL_ERROR` dès que le handler a dépensé par
`spend`. La panne a été bruyante — c'est la bonne moitié de ce défaut-là.

## Lot 6 — et l'audit adversarial a cassé mon propre lot

Le lot de #23429 / #23443 a été soumis à `auditeur-adversarial` pendant que la
CI tournait. Verdict : **non bloquant sur la régression, BLOQUANT sur la
justification** — et il avait raison.

Le lot posait la règle *« une jointure en vol doit son départ, sauf preuve que
l'appel est fini »*, puis lui donnait deux exceptions qui paraissaient
évidentes : `call:ended` et `call:force-leave`, « la passerelle a déjà fermé la
participation ». **Faux dès qu'une jointure est en vol** : on ne ferme pas une
ligne qui n'existe pas encore, et c'est la jointure qui la crée ensuite. Sur
`reason: 'removed'`, un **exclu revenait dans l'appel**, diffusé
`participant-joined` à tous les pairs, et rien ne l'en sortait pour le reste de
l'appel — aucun niveau du ramasse-miettes ne balaie par PARTICIPANT.

Détail et généralisation :
`tasks/lessons/2026-12-12-une-preuve-de-fermeture-ne-dit-rien-d-une-chose-creee-apres-elle-par-une-requete-en-vol.md`.

**Trois témoins portaient la prémisse fausse, dont un pré-existant.** Un témoin
écrit sous une prémisse fausse la GÈLE : il ne mesure plus la règle, il mesure
la croyance de son auteur. Les trois sont scindés en leurs deux moitiés vraies.

**Deux garde-fous absents, chacun prouvé par sa mutation** :

| garde-fou | avant | après |
|---|---|---|
| le SENS DANGEREUX du jeu de preuve (l'élargir à trois codes réels) | 28 verts, 0 rouge | **4 rouges** |
| `forget()` ne jette pas une dette déjà inscrite | vert | **1 rouge** |

Le premier est une leçon de forme à lui seul
(`…un-temoin-qui-recopie-la-constante-qu-il-juge-ne-garde-qu-une-direction.md`) :
la liste du témoin était la même que celle de la production, donc elle
n'exerçait que ce que le code affirme déjà.

**Ce que l'audit a demandé et que ce lot n'a PAS fait**, avec sa raison écrite :
la correction du constat 3 (le même fantôme sur la jointure NON abandonnée) a
été écrite, mesurée, et **retirée** — elle fait tomber trois garanties
existantes, parce que la plupart des refus de `call:join` sont PRÉ-écriture.
Elle demande l'énumération des refus qui peuvent SUIVRE une écriture, donc son
propre lot : #23458. De même #23459 (la rejointe de reconnexion), #23460 (trois
codes qui prouvent), #23461 (la règle est web-seule).

## Dimensions

**Mûres** : 1 (sécurité — une participation fantôme est une présence annoncée
aux autres participants d'un appel dont on a été exclu ; quatre budgets de la
classe fermés), 11 (maintenabilité — un cœur de débit rendable, un site unique
pour la matrice servie aux témoins, un refus de seau composé à un seul
endroit), 13 (complétude — la classe du cycle 246 est close).

**Non mûres, et chacune a son issue** : la règle de la jointure en vol est
web-seule (#23461), le fantôme de la jointure non abandonnée (#23458), la
rejointe de reconnexion (#23459), les trois codes prouvants (#23460), les trois
familles de budget à migrer (#23447).

**Dimension 2 (performance)** non visée : aucune mesure de latence. Le lot 2
retire un délai fixe de 400 ms par état d'accès et par gabarit (54 mesures),
donc le gate est plus RAPIDE, mais ce n'est pas la propriété visée.

## Preuve

- `dev` fusionnée dans la branche à chaque étape, gates rejoués sur l'arbre
  fusionné.
- `bun test` entier d'`apps/web` : **vert** (exit 0), deux fois — avant et après
  le lot des appels.
- `src/lib/calls` : **2 668 verts, 0 rouge**.
- `check-access-column` : **10 passages consécutifs verts** là où l'issue
  mesurait 5 rouges sur 5.
- Voie de parité de la passerelle : **126 / 129 suites vertes**. Les 3 rouges
  (4 témoins) sont les suites HEIC documentées par le `CLAUDE.md` racine —
  discriminant joué : `heif-convert`, `avifenc` et `jpegtran` **ABSENTS** du
  conteneur, installés par la CI. Rouge d'environnement, pas de lot.
- `tsc --noEmit` web et passerelle : exit 0.
- Mutations jouées sur chaque témoin neuf de règle : tous tombent sous la
  mutation qu'ils nomment.
