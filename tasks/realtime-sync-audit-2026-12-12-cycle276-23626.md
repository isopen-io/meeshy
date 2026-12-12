# Cycle 276 — le nettoyage journalier ne lève plus sur un compte antérieur à la mesure (#23626)

Jumelle de #22268, trouvée en le livrant. Même clause, autre table — et une
population d'absence que le schéma ÉCRIT lui-même.

## Le défaut

`SignupActiveDaysRecorder.purgeExpired` filtrait
`{ signupActiveDays: { isEmpty: false } }` sur les comptes de plus de quatorze
semaines. Trois faits, lus et non supposés :

1. `User.signupActiveDays` est un `Int[]` **sans `@default([])`** — la clé
   manque sur toute ligne antérieure au champ, et rien ne la pose
   rétroactivement.
2. Le schéma le DIT : « Absent ou vide = rien de gardé (compte inscrit avant la
   mesure…) ». L'absence est un état NOMMÉ, pas un bord.
3. La portée du filtre est exactement cette population : les comptes les plus
   anciens.

Donc le nettoyage journalier (`cleanupExpiredData`) levait `P2010` à chaque
passage, et la rétention que le schéma promet ne s'appliquait pas.

## Le correctif

`NOT: { signupActiveDays: { equals: [] } }` — la forme de #22268, pour la même
raison : Prisma double toute négation d'une exigence de présence de la clé
(#8309), donc une liste ABSENTE n'apparie pas, et c'est le verdict JUSTE
(« rien de gardé, donc rien à vider »). Le compte rendu redevient exact : il
valait zéro parce que la requête ne rendait rien du tout.

## Trois instruments, et ce que chacun attrape

| instrument | ce qu'il attrape | ce qu'il ne peut PAS attraper |
|---|---|---|
| le double partagé (#22268) | un chemin EXERCÉ avec une ligne sans la clé | un chemin dont le témoin compare la clause à sa propre copie |
| le témoin de comportement de ce lot | la purge, sur les quatre formes de ligne | un site qu'aucune suite n'exerce |
| le balayage de source de ce lot | la clause à l'ÉCRITURE, dans les deux racines qui servent | un `isEmpty` dont le champ porteur n'est pas résoluble — il le PUBLIE au lieu de certifier |

Aucun ne subsume les autres, et c'est le sens du lot : #22268 a fermé une
instance avec un instrument qui ne voit que les chemins exercés ; la jumelle
vivait précisément dans un chemin dont le témoin ne pouvait pas tomber.

> **Un témoin qui réaffirme la clause qu'il attend passe aussi bien avec une
> clause juste qu'avec une clause qui JETTE.** Le témoin remplacé ici était de
> cette espèce, et il a tenu la panne verte.

## Témoins

- `services/game/__tests__/SignupActiveDays.test.ts` — le témoin de clause est
  REMPLACÉ par deux témoins de comportement sur un magasin évalué par le double
  partagé : ligne sans la clé (ne lève pas, ne compte pas), et les quatre formes
  ensemble (absent · vide · garni ancien · garni récent ⇒ un seul vidé).
  **Rouges d'abord** : les deux tombent sous la clause d'avant.
- `__tests__/isEmpty-on-scalar-list-sweep.test.ts` (6) — le cliquet de source,
  inventaire **VIDE**, prouvé rouge en réintroduisant la clause. Il reconnaît la
  forme fautive, ignore les commentaires, publie un porteur indécidable, et
  prouve d'abord qu'il lit bien ses deux racines.

## Ce que le lot a dû faire en plus, et pourquoi

La garde #8309 (`negated-filter-on-absent-field-guard`) a ROUGI sur le nouveau
site : sa règle 1 absout une négation de liste dès que le champ porte
`@default([])`, et `signupActiveDays` ne le porte pas. La réparation n'est pas
de poser le défaut (il ne toucherait aucune ligne existante — c'est la prémisse
fausse de #23627) mais de donner aux listes l'inventaire que les scalaires
optionnels ont déjà : `LISTES_JUSTIFIEES`, une entrée, sa raison écrite, et un
témoin qui retire l'entrée quand le site disparaît.

L'asymétrie reste, et elle est écrite dans la garde : `invitedUserIds` porte
`@default([])`, donc le site jumeau de #22268 est absous en SILENCE pour une
raison que la production a mesurée fausse. La réforme est **#23627**.

> **Un lot qui introduit une forme hérite de la question de sa justification.**
> Ici la garde ne savait pas l'exprimer : la rendre capable de la tenir faisait
> partie du lot, pas d'un suivi.

## Gates

- `npx tsc --noEmit` (passerelle) : 0.
- 178 suites consommatrices du double partagé : 3 119 verts.
- Le jeu nommé cliquets / balayages / gardes / budgets : voir le commentaire de
  clôture de l'issue.
- Relevé final : `grep -rn "isEmpty: \(true\|false\)"` sur `services` et
  `packages` ne rend plus que des COMMENTAIRES — les trois qui expliquent
  pourquoi la forme est interdite.
