# 2026-11-29 — Le compte de non-lus a TROIS lectures, et la troisième certifie un SOUS-compte (#20939)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-6ahir3` · **Issue** : #20939

Suivi DIRECT de #20873, ouvert par son audit adversarial. Lot RÉSERVÉ ;
journal en cours pendant l'instruction.

La direction est l'INVERSE de celle de #20873, et c'est la pire : un
`unreadCount: 0` certifié vaut `bridgeComputed(undefined)`, donc `bridge: null`
chez les cinq émetteurs — soit l'EFFACEMENT, l'incident exact que #20825
existe pour fermer.

## Le défaut

`uncountedCaptureNotices` (`services/messaging/captureNoticeVisibility.ts`)
avalait sa panne et rendait, en fail-CLOSED, « tous les candidats sont écartés,
pour tout le monde ». Les deux cœurs de comptage le lisaient comme une mesure,
donc le verdict sortait `complete: true` sur un compte amputé.

Un `unreadCount: 0` CERTIFIÉ vaut `bridgeComputed(undefined)` chez les cinq
émetteurs, donc `bridge: null`, donc l'EFFACEMENT du pont par les deux clients
— l'incident que #20825 existe pour fermer, atteint par la troisième lecture du
même verdict.

## La réparation

`{ proven, uncountedFor }`. **La posture de CONTENU ne change pas** ; ce qui
change est que l'ignorance se dit, et que `measureUnreadCount` exige désormais
les DEUX lectures auxiliaires (masquage #20873 *et* qualification des avis) —
un verdict n'est pas plus honnête que la plus faible des lectures qui le
composent.

## Ce que l'audit adversarial a cassé — trois constats, deux bloquants

### F1 — ma justification était une AFFIRMATION, et la mesure la réfute

J'avais écrit, pour justifier de garder le fail-closed : « l'erreur est BORNÉE
par le nombre de candidats de la fenêtre (souvent zéro, parfois un) […] une
pastille à 7 au lieu de 8 n'est pas un effacement ». J'ai demandé à l'audit de
**mesurer la borne au lieu de me croire**. Elle est fausse dans les deux sens :

| ce que j'affirmais | ce qui est mesuré |
|---|---|
| « souvent zéro, parfois un » | 30 avis/h (`MESSAGE_CAPTURE_NOTICES_HOURLY`) retenus 24 h ⇒ jusqu'à ~720 vivants, et la fenêtre part du plancher le PLUS BAS |
| « 7 au lieu de 8 », donc pas un effacement | **100 %** : un éphémère capturé dont l'avis est le SEUL non-lu de son auteur fait tomber son compte de 1 à **0** |

> **Une justification qui a la FORME d'une mesure et le CONTENU d'une intuition
> est pire qu'une absence de justification** : elle clôt la question. Celle-ci
> citait un mécanisme réel (le nombre de candidats) et une magnitude plausible,
> et aucun de ses deux termes n'avait été compté. C'est la règle du cycle 94
> — « un commentaire qui ÉNONCE une contrainte est une AFFIRMATION » — commise
> dans le lot qui l'invoquait contre le commentaire de quelqu'un d'autre.

La posture, elle, est juste — mais pour une **autre raison**, qui est désormais
écrite : compter un avis qu'on ne peut pas qualifier le compte pour un lecteur à
qui `captureNoticeAudience` ne l'a jamais livré, donc une pastille que le
défilement **ne peut pas éteindre**. Un sous-compte se rattrape au prochain
événement de non-lu ; une pastille indélébile, non. Le résiduel — le zéro servi
aux lectures REST, qui jettent le verdict — est ÉCRIT sur le site et suivi
(#20979), au lieu d'être sous-entendu.

### F2 — le grain était trop large, et mesurablement

Je marquais TOUS les planchers non prouvés. Or un candidat SOUS le plancher d'un
participant ne peut pas changer SON compte : les deux chemins de comptage
écartent déjà ses propres messages et tout ce qui est au niveau ou sous le
plancher. Taire ce plancher-là retire une pastille pour rien — et depuis #20873
`emitUnreadCountsToRecipients` tait PAR DESTINATAIRE, donc le grain n'est pas
cosmétique : mesuré, 50 planchers et UN avis donnaient `unproven.size === 50`,
soit aucune pastille pour personne.

Le prédicat exact est à coût NUL (les candidats sont déjà en mémoire) :
`c.senderId !== f.id && (f.floorMs === null || c.createdAt > f.floorMs)`. Et
`unreadCountsPartlyProven` tient l'invariant quand l'ensemble est vide — un
candidat sous tous les planchers rend le verdict COMPLET, ce qui est la vérité.

### F3 — mon témoin gardait UNE des DEUX lectures que son `catch` protège

Le `try` couvre `loadCaptureNotices` (ce qui EST un avis) **et**
`loadCapturedMessages` (ce que l'avis NOMME, donc de QUI il compte). Mes quatre
témoins ne faisaient lever que la première. La mutation
`loadCapturedMessages(...).catch(() => new Map())` — une « défense » tout à fait
plausible — restaure le défaut ENTIER, avec `proven: true`, et **ne faisait
tomber aucun témoin sur 844 suites** (vérifié à la main : 46 suites, 664 témoins,
tous verts sous la mutation).

Et mon propre tableau annonçait « TROIS lectures passent par
`prisma.message.findMany` ». Il y en a **QUATRE** :

| lecture | `AND` | `id.in` |
|---|---|---|
| la FENÊTRE de messages | ✗ | ✗ |
| le RELEVÉ des candidats (axe 1) | ✓ | ✗ |
| `loadCaptureNotices` | ✓ | ✓ |
| **`loadCapturedMessages`** | **✗** | **✓** |

La quatrième n'avait aucun discriminant : elle retombait dans le repli de la
FENÊTRE et recevait des lignes de MESSAGE déguisées en `CapturedMessage`. Le
témoin « les lectures concluent » ne l'exerçait même pas (`ids.length === 0`).

> **La leçon 261 commise à l'intérieur du lot qui corrige la leçon 261.** Et le
> code de production le disait déjà, à la ligne : « seule une fenêtre qui
> CONTIENT un avis paie **les deux lectures** de classement ». Une énumération
> qu'on écrit soi-même se vérifie comme celle d'autrui — et le discriminant d'un
> double est une énumération.

Deux témoins neufs la gardent, le témoin de succès exerce désormais les quatre
lectures **et le prouve** (`expect(seen).toContain('captured')`), et la mutation
fait tomber les deux.

### F7 — une phrase fausse qui dimensionnait trois lots

« La liste web tourne en `staleTime: Infinity` » vivait sur quatre sites de la
passerelle et justifiait le « et rien ne le répare » de #20825, #20873 et
#20939. Mesuré : `staleTime: 30_000` par défaut, avec `refetchOnMount` /
`refetchOnWindowFocus` par prédicat. Corrigée sur les quatre ; sweep en #20981.

Elle coupe dans les deux sens, et c'est ce qui la rend utile : elle MINORE la
gravité d'un effacement servi par la liste (borné dans le temps) et MAJORE celle
de la pastille d'icône iOS, écrite en cache DISQUE, qu'aucun `staleTime` ne
répare.

## Preuve

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` (sans pipe) | **0 erreur** |
| `unread-capture-notice-unproven-20939.test.ts` (neuf) | **8 verts** ; 2 prouvés ROUGES avant, et 2 de plus tombent sous la mutation de F3 |
| les suites touchées + cliquets | **57 suites, 997 verts** |
| mutation F3 appliquée | les DEUX témoins de la lecture NOMMÉE tombent (ils ne tombaient pas avant) |
