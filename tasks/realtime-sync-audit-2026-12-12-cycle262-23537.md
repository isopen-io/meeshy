# Cycle 262 — le cliquet des refus ne devine plus ce qu'une fonction appelée lève : il l'exige DÉCLARÉ (#23537)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-1y5xnj` ·
**`dev` contenue** : `78dae3e0` · **Issue** : #23537 · **Milestone** : #198 ·
**Instruit par** : les cycles 258 à 261, leçon 261

## Comment ce cycle a choisi son lot

Dernier suivi ouvert de la série, et le seul qui ne touche pas le produit. Il ferme la
limite que le cycle 258 avait ÉCRITE dans son propre cliquet : *un `throw` d'une fonction
appelée est invisible à un relevé de littéraux* — et c'est par là que `CALL_NOT_FOUND`, un
code du jeu de PREUVE, était devenu atteignable après l'écriture.

## Le défaut du cliquet, et pourquoi la rustine ne suffisait pas

Le cycle 258 avait fermé le cas CONNU par une liste d'appels INTERDITS dans la tranche
post-écriture : une entrée, `this.getCallSession(`, avec sa raison. C'est une
**énumération**, donc elle porte la seconde affirmation que personne ne vérifie — « ce
sont LES appels dangereux » (leçon 261). Rien ne la tenait à jour, et le prochain helper
de lecture ajouté là passait en silence.

## Le renversement

Le relevé rend désormais **TOUS les appels de code du dépôt** faits après l'écriture, et
le cliquet exige que chacun soit **DÉCLARÉ** avec un verdict et une raison. Un appel neuf
non déclaré est un ROUGE — ce qui force à lire ce qu'il lève, dans le lot qui l'ajoute.

| verdict | ce qu'il affirme |
|---|---|
| `aucune-levee` | ce code ne peut pas lever — mesuré sur sa source |
| `levee-non-classee` | il peut lever, et aucun code classé ne peut en sortir |
| `preuve-admise` | il peut lever un code du jeu de preuve, et c'est JUSTE ici |
| `frontiere` | c'est l'écriture elle-même, la borne de la tranche |

Les dix appels de la tranche sont déclarés, chacun sur une lecture de sa source — par
exemple : `this.activeCallClaim.notifyChanged` ne peut pas lever (son corps entier est
dans un `try/catch` qui avale), les deux `throw` de `TURNCredentialService` sont dans son
CONSTRUCTEUR et portent un message `[SECURITY] …`, et `this.joinCallAttempt` — la
RÉCURSION — peut bien lever `CALL_STATE_CONFLICT`, ce qui est juste puisque la tentative
en conflit a jeté depuis sa transaction.

## Ce que la mesure a changé au lot

**Un de mes propres témoins a trouvé une déclaration PÉRIMÉE, et c'était un angle mort,
pas une coquille.** La règle « aucune déclaration ne survit à l'appel qu'elle décrit » a
rougi sur `socket.join` : il était DÉCLARÉ et **INVISIBLE au relevé**, qui ne connaissait
que `this.x(` et les identifiants importés. Or `socket.join` traverse l'adaptateur
Socket.IO et peut lever — c'est exactement un appel qu'il faut voir.

> **Un inventaire se garde dans les DEUX sens.** « Tout appel est déclaré » attrape
> l'élargissement de la tranche ; « aucune déclaration ne survit à son appel » attrape son
> rétrécissement — et c'est cette seconde règle, posée par prudence, qui a révélé que le
> relevé ne voyait pas une des formes qu'il prétendait juger. Une déclaration périmée est
> pire qu'une déclaration absente : elle rend le cliquet vert pour un appel que le code ne
> fait plus.

Le relevé reconnaît donc aussi les deux RÉCEPTEURS d'infrastructure nommés, `socket` et
`io`. Il continue de ne PAS compter un appel de méthode sur une valeur locale
(`rows.find(`, `map.has(`) — un témoin le dit, nommément, sur huit formes de bruit.

## Preuve

| gate | résultat |
|---|---|
| `jest src/__tests__/security/call-join-refusal-classes.test.ts` | **11 pass** (4 règles au cycle 258, 2 au 258 bis, 5 ici) |
| mutation « un appel de domaine neuf, non déclaré, après l'écriture » | **ROUGE**, en nommant `this.isDuoSession` |
| mutation « une déclaration dont l'appel a disparu » | **ROUGE** — c'est elle qui a trouvé `socket.join` |
| `tsc --noEmit` passerelle | voir le commentaire de clôture |

## Ce que ce lot ne ferme pas

- **#23461** — la parité iOS / Android du mécanisme de vols. **Ce que les miroirs n'ont
  pas reçu : tout.** Une autre session travaille les appels Android en parallèle
  (`CallRingGuardController`, `CallViewModelLateJoinAck`) : la coordination passe par
  l'issue, pas par ce journal.
- Le relevé juge la tranche de `call:join` SEULE. Les autres verbes d'appel
  (`call:leave`, `call:end`, `call:signal`) n'ont pas d'équivalent, et rien ne dit qu'ils
  en aient besoin — leur refus ne gouverne aucune dette de départ.
