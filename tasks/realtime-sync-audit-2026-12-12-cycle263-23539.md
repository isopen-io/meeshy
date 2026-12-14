# Cycle 263 — un appel que quelqu'un a DÉCROCHÉ n'est manqué par personne (#23539)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-3sw51f` ·
**`dev` contenue** : `45ffdf92` · **Issue** : #23539 ·
**Milestone** : « Un appel vidéo tient en qualité et en énergie, passe derrière tout
pare-feu, et dit sa qualité » · **Instruit par** : les cycles 258 à 262 (la famille des
refus et des jointures d'appel), les leçons 261 et #23469

## Comment ce cycle a choisi son lot

Le relevé de terrain a d'abord rendu `dev` ROUGE — `Qualité TS (bun)`,
« DEPASSEMENT : `call_engine` 16.02 Ko > plafond 16 Ko ». **Le verdict portait sur
`99f2401f`, à dix commits de la tête**, et `b5b9d6ac5` (cycle 260) l'avait déjà corrigé :
remesuré ici sur l'arbre courant, `bun run build` puis `measure-weight.mjs` rendent
**15,75 Ko**, sous le plafond. Rien à faire — mais la mesure valait d'être jouée plutôt
que déduite du journal du cycle d'avant, qui annonçait 15,76.

Lot retenu : #23539, libre au relevé (`lot-libre.mjs` : « aucune PR ouverte ne la
réclame »), dans la même famille que les cinq cycles précédents, et entièrement côté
passerelle — ce qui importait, la marge de `call_engine` étant à 246 octets.

## Le défaut, et la moitié de l'issue qui était FAUSSE

`CallSession.answeredAt` n'est posé qu'à la réponse SDP. `endCall` rangeait donc TOUTE fin
émise avant elle — sans raison explicite — en `CallStatus.missed` / `CallEndReason.missed`.
Juste d'une sonnerie que personne n'a prise ; faux d'un appel **décroché** dont la
négociation n'a pas abouti, ce que produit iOS quand `endCall()` est appelé en
`.connecting`. Résultat mesuré : une bulle « Appel audio manqué » chez LES DEUX parties et
un `call:ended {reason: 'missed'}` chez l'appelant, pour un appel que quelqu'un avait bel
et bien pris. Android s'en protégeait en envoyant `reason: 'rejected'` dans cette fenêtre
(#23503) — divergence de plateforme pour un même geste.

**L'autre moitié du constat de l'issue — « `handleMissedCall` notifie les appelés, y
compris celui qui vient de raccrocher » — est mesurée FAUSSE.**
`unrespondedParticipantUserIds` retire déjà tout membre dont l'appel porte une ligne
`CallParticipant`, quittée ou non : l'appelé qui a décroché n'était pas destinataire.

> **Un constat d'issue est une affirmation, pas une mesure** — même du constat qui
> MOTIVE le lot, et même quand la première moitié est juste. Ce qu'il fallait réparer
> était le STATUT et ce qu'il entraîne (le résumé, le filtre « manqués » du journal, la
> raison servie sur `call:ended`), pas l'éventail. Le fait est désormais gelé par un
> témoin, parce que c'est la seule raison pour laquelle ce lot ne touche pas l'éventail :
> sans lui, le prochain lot qui élargit le relevé des destinataires rouvrirait le défaut
> que l'issue décrivait, sans qu'aucun témoin tombe.

## La loi

La preuve du décroché était déjà dans la ligne, et personne ne la lisait : **aucun client
n'émet `call:join` à la SONNERIE** — le web depuis `accept()` et depuis la jointure d'un
appel en cours (`apps/web/src/lib/calls/engine.ts`), iOS depuis son décroché. La ligne
`CallParticipant` VIVANTE d'un APPELÉ prouve donc qu'il a pris l'appel.

`preAnswerEndProvesPickup` (`services/calls/preAnswerPickup.ts`), pure, lue par `endCall`
et par rien d'autre. Trois bornes, chacune protégeant quelque chose de précis :

| borne | ce qu'elle protège |
|---|---|
| l'INITIATEUR est exclu | sa ligne naît avec l'appel, donc ne prouve aucun décroché ; et son annulation pendant la sonnerie doit rester `missed` — c'est elle que le résumé rend « Appel annulé » par `endedByInitiator`, et elle qui déclenche l'« appel manqué » de l'appelé |
| TÊTE-À-TÊTE seul | dans un groupe, `missed` est ce qui porte l'« appel manqué » des invités qui n'ont jamais répondu ; y rendre `ended` pour le décroché d'UN appelé priverait TOUS les autres de leur notification |
| ligne VIVANTE (`leftAt` nul) | une ligne déjà quittée ne dit pas que l'émetteur tient l'appel maintenant |

**La raison dit POURQUOI, le serveur ne décide que du MANQUE.** La loi ne gouverne que la
fin SANS raison. Le dépôt portait déjà l'asymétrie qui tranche le point produit que
l'issue laissait ouvert : un `rejected` de non-initiateur TIENT, celui de l'initiateur est
rabattu — **c'est le client qui déclare un refus, jamais le serveur qui l'infère.** Un
client qui ne dit rien a raccroché, et la bulle honnête est « Appel audio · 00:00 ».
Décision écrite, retournable en une ligne :
`services/gateway/decisions/2026-12-12-un-appel-decroche-avant-la-reponse-sdp-se-termine-il-n-est-pas-manque-23539.md`.

Rétrocompatible sans aucune charge nouvelle : `ended` / `completed` sont les valeurs que ce
même chemin sert déjà pour un appel décroché, et que les trois clients rendent depuis
l'origine.

## Preuve

| gate | résultat |
|---|---|
| `CallService.preAnswerPickup-23539.test.ts` (neuf) | **8 pass** ; RED d'abord : 2 rouges nommant `missed` là où `ended` est attendu |
| suites d'appel de la passerelle (`--testPathPatterns "[Cc]all"`) | **205 suites / 2 321 témoins verts** |
| voie de parité passerelle | 126/129 suites ; les **3 rouges sont `heif-convert` ABSENT** du conteneur (discriminant joué : `heif-convert`, `avifenc`, `jpegtran` absents, `ffmpeg` et `redis-server` présents), tableau du `CLAUDE.md` racine |
| `tsc --noEmit` passerelle | vert |
| `call_engine` | 15,75 Ko (plafond 16) — ce lot n'y met aucun octet |

Les cinq témoins de non-régression valent autant que les deux rouges : le `rejected`
explicite d'Android, l'annulation de l'initiateur, le refus AVANT la jointure, le groupe,
et l'appel réellement décroché.

## Ce que ce lot ne ferme pas

- **La symétrie** (#23558) : l'initiateur qui annule APRÈS que l'appelé a décroché laisse encore
  « manqué » à un appelé qui avait pris l'appel. Toucher ce cas déplace la sémantique
  documentée d'`endedByInitiator` (« Appel annulé ») — décision produit à part.
- **`leaveCall` IGNORE son `endReasonHint` sur ses DEUX branches pré-réponse** : une perte
  de connexion pré-réponse, que le web signale par `call:leave {reason: 'connectionLost'}`
  (`engine.ts`, phase `reconnecting`), est persistée `missed` / `missed` au lieu de
  `failed`. Même famille, autre verbe — **#23559**.
- **#23461** — la parité iOS / Android du mécanisme de vols, suivi du cycle 262, toujours
  ouvert. Rien reçu par les miroirs ici : ce lot est serveur SEUL, et aucun client ne
  change (c'est la définition de sa rétrocompatibilité).
