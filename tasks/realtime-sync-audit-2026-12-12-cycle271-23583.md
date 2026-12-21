# Cycle 271 — « fin `missed` ⇒ notification » décide à UN endroit, pour les deux transports (#23583)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-u5udmv` ·
**`dev` contenue** : `0b29f9ec9` (les cycles 268, 269 et 270, fusionnés) ·
**Issue** : #23583 · **Milestone** : « Un appel vidéo tient en qualité et en
énergie, passe derrière tout pare-feu, et dit sa qualité »

## Comment ce cycle a choisi son lot

Suivi direct du cycle 267, ouvert par lui, LIBRE par issue, et déjà instruit :
l'issue dit la forme du remède, où le poser, et ce qu'il faut justifier.

## Ce que la mesure a ajouté au constat de l'issue

L'issue parlait de **cinq** recopies dans `CallEventsHandler`. Il y en a **six**
qui portent la décision, plus une septième dans `CallService` (posée par
#23568), et les six socket l'écrivent sous **trois orthographes** :

| site | la garde, telle qu'elle était écrite |
|---|---|
| grâce de déconnexion | `dcStatus === 'missed'` |
| nettoyage forcé | `forceEnded.status === CallStatus.missed` |
| force-end orphelin | `forceEnded.status === CallStatus.missed` |
| `call:leave` | `finalStatus === 'missed'` |
| `call:force-leave` | `forceLeaveStatus === 'missed'` |
| `call:end` | `(callSession.status as string) === 'missed'` |

Chacune portait en plus sa propre promesse détachée, son propre
`/* istanbul ignore next */` et son propre message de journal. **Le `as string`
du dernier est le symptôme le plus net** : une décision qu'on retape finit par
exiger un cast pour tenir.

## Le site qui n'est PAS de cette famille, et il est dit sur place

Le **délai de sonnerie** appelle `handleMissedCall` **sans garde de statut**, et
il a raison : il n'observe pas une fin classée `missed`, **il EST la transition
qui la classe**. Le faire passer par le module supposerait le statut déjà
écrit — faux de ce chemin-là — et le rendrait muet. C'est écrit dans le
doc-comment du module : *une énumération porte deux affirmations ; celle-ci dit
laquelle de ses voisines n'en est pas.*

## L'écart entre les deux PRODUCTEURS est délibéré, et le module le tabule

| transport | producteur | pourquoi |
|---|---|---|
| socket | `handleMissedCall` | il ÉCRIT `missed` puis notifie |
| non-socket | `createMissedCallNotifications` | l'écriture terminale a déjà eu lieu ; rejouer `markCallAsMissed` serait redondant |

Le module ne décide donc pas QUI notifie — il reçoit `notify`. Et le
dédoublonnage n'est pas chez lui : il vit chez le producteur
(`missedCallNotifiedAt`, TTL 10 min par `callId`), ce qui est exactement
pourquoi la CONVERGENCE suffit — un seul dédoublonnage couvre les deux
transports.

## Preuve

| gate | résultat |
|---|---|
| `missedCallAfterEnd.test.ts` (neuf) | **9 pass** ; RED d'abord (module absent) |
| `missed-call-decision-single-site-ratchet.test.ts` (neuf) | **4 pass** ; **prouvé ROUGE** en réécrivant la décision de `call:end` à la main |
| suites d'appel de la passerelle (`--testPathPatterns "[Cc]all"`) | **212 suites / 2 364 témoins verts** (211/2 356 au cycle 267, +1 suite +8 témoins : exactement les miens) |
| 33 suites de `services/calls` | **276 verts** |
| cliquets, balayages et gardes de la passerelle | **224 suites / 3 152 témoins verts** |
| `tsc --noEmit` | vert |
| budgets | `CallService.ts` **−21** (2 943 → 2 922) ; `CallEventsHandler.ts` **−16** ; module neuf **106** lignes ; `server.ts` **inchangé** |

## Un gate qui ne dit RIEN n'est pas un gate vert

Première tentative de la recette d'appel : `jest $(grep -rln "call\|Call" src
--include=*.test.ts)` — **2 175 fichiers**, ligne de commande inutilisable, et
le tube a rendu **exit 0 sans une ligne de sortie**. J'ai failli l'écrire
« vert ».

> **C'est « une suite sautée est VERTE » (#21126) sous une autre forme : ici ce
> n'est pas la suite qui se saute, c'est la COMMANDE qui ne s'exécute pas, et
> son silence a exactement la forme d'un succès.** Un gate se lit sur son
> COMPTE de suites et de témoins, jamais sur son code de sortie — et c'est ce
> compte (212 / 2 364, à comparer aux 211 / 2 356 du cycle 267) qui prouve que
> la recette a tourné.

## Ce que ce lot ne ferme pas

- **#23558** et **#23569** — décisions produit, inchangées.
- Découper `CallService.test.ts` (6 145 lignes) et `CallEventsHandler.test.ts`
  (4 645 lignes, plafond de dette 4 650) : la dette est RELEVÉE depuis le cycle
  266 et **sans issue**. C'est elle qui a imposé de poser les témoins de ce lot
  dans des fichiers NEUFS — ajouter à un fichier hors budget est interdit, et
  c'est ce qui a fait rougir `dev` au cycle 266.
