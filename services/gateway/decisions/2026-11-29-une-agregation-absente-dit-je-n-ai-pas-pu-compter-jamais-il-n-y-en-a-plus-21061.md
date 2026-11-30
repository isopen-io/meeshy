## Une agrégation absente dit « je n'ai pas pu compter », jamais « il n'y en a plus » (2026-11-29, #21061, instruit #20991)

**Décision.** `ReactionUpdateEvent.aggregation` est **optionnelle**, et son
absence est un état DÉCLARÉ du contrat : le serveur ne sait pas compter cet
emoji. L'événement part quand même — en direct **et** dans la file hors ligne —
et le lecteur applique un delta local sans caler son compte.

**Contexte.** La réaction est écrite en base, le client a reçu `success`, puis
l'agrégation est une LECTURE de plus, qui peut tomber après le commit. Elle
vivait dans un `try` qui absorbe l'enfilage durable et dont le `catch` ne fait
que journaliser : une panne transitoire perdait la diffusion ET l'entrée de
file. La diffusion est légitimement best-effort — les pairs en ligne se
réconcilient au prochain `reaction:sync` — mais **l'entrée de file est le seul
canal d'un pair HORS LIGNE et rien ne la rejoue** : la réaction était perdue
définitivement pour les absents, pendant que le réacteur avait son accusé.

**Alternatives écartées, et pourquoi.**

1. **Ne rien enfiler** (l'état d'avant). C'est le défaut.
2. **Enfiler avec une agrégation de substitution** — `{ count: 0 }`,
   `participantIds: []`. **Pire que le défaut.** iOS cale le nombre de lignes
   d'un emoji sur l'agrégat servi (`ReactionLedger.calibrated`) : une liste vide
   mais NON NULLE rend `served = Set([])`, donc chaque ligne attribuée à autrui
   est élaguée. Le repli corrompait le cache de tous les lecteurs. `{ count: 0 }`
   est du même ordre : un compte est une AFFIRMATION, pas un silence.
3. **Retenir l'enfilage et retenter la lecture.** Un réessai en arrière-plan
   après un accusé déjà rendu crée un état que rien ne borne, pour une donnée que
   la prochaine relecture de la page sert de toute façon.

**Conséquences.**

- Le champ est optionnel au TYPE, et **un seul producteur peut l'omettre** —
  `ReactionHandler._reactionUpdateEventBestEffort`, sur son chemin d'échec
  exclusivement. `ReactionService.createUpdateEvent` le pose toujours.
- Les deux clients natifs le déclaraient DÉJÀ optionnel, chacun avec son chemin
  de delta testé (iOS `aggregation?`, Android `aggregation: … ? = null`) : **le
  décodeur le plus strict de cet événement était celui qui vit côté serveur.**
  Le web, lui, refusait la charge ENTIÈRE et a reçu sa garde dans le même lot —
  l'absence passe, « ma réaction » bascule, le compte est laissé tel quel.
- **La jumelle PIÈCE JOINTE ne prend pas cette décision**, et c'est mesuré :
  `ConversationEventDeltas.attachmentReactions(summary = null)` fait
  `copy(reactionSummary = null)` — Android EFFACE. Ce champ est nullable au
  décodeur et autoritaire à l'application, donc son absence y dit « plus aucune
  réaction ». Cette famille a besoin des trois états du pont ✦
  (`bridgeComputed` / `bridgeComputed(null)` / `bridgeNotComputed`), clients
  d'abord : #21047.

**La lecture d'ADRESSE, elle, a été supprimée par #20991 / #21051** (son
`_resolveReactor` rend ce qu'il avait déjà lu). Ce lot ne la touche pas : il
n'ajoute que la moitié que cette livraison avait DÉCLINÉE.

**Ce qu'il instruit, et comment.** #21051 avait gelé la décision inverse par un
témoin, en l'argumentant ainsi : « le client POSE le total qu'on lui sert
(`withCount`), donc un total fabriqué s'inscrirait durablement comme un
MENSONGE ». Juste, et intact — mais la décision supposait DEUX termes (servir
faux / ne rien servir) là où il y en a TROIS. Le troisième est d'omettre le
champ, et ce lot ne fabrique rien : son témoin garde l'ABSENCE de la clé, pas
seulement la présence de l'entrée de file. Les deux pertes ne sont d'ailleurs pas
symétriques — un total faux se corrige au prochain `reaction:sync`, une entrée de
file absente ne se corrige par rien, `reaction:sync` supposant un pair qui
REVIENT DANS LE FIL alors que le pair visé est celui qui n'y est pas.

> **Une décision gelée se relit par sa PRÉMISSE, pas par son verdict.** Le
> témoin de gel est CORRIGÉ en place, jamais supprimé : la trace de la décision
> renversée vit là, et il a rendu le service qu'il annonçait — forcer le
> renversement à être délibéré et à s'écrire.
