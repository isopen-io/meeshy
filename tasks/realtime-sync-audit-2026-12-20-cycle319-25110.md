## Cycle 319 — une entrée illisible du coffre effaçait TOUS les comptes de l'appareil (#25110)

**Date** : 2026-12-20 · **Branche** : `claude/exciting-planck-on9i5f` ·
**Issues** : #25110 (soldée) ·
**Lot précédent de la routine** : #25089 (cycle 318), dont ce lot est le
prolongement sur le TROISIÈME client.

### Comment ce lot a été trouvé

Le cycle 318 a porté sur Android la propriété « une valeur persistée que ce
build ne connaît pas ne doit pas coûter le LOT ». Restait le web. Un relevé de
lecture (délégué, lecture seule) a rendu un verdict NET et utile : **sur le
chemin chaud de la messagerie web, le défaut n'existe pas** — messages,
conversations et TOUS les événements Socket.IO n'ont aucune validation à
l'exécution (typage structurel effacé à la compilation, plus des gardes de forme
par événement qui REJETTENT la charge au lieu de lever). Mesuré : 128 `safeParse`
et zéro `.parse()` sur de la donnée de fil, et des replis nommés là où un
`z.enum` aurait refusé (`encryptionModeOf`, `directionOf`, le mode de lecture).

> **Une réponse « le défaut n'existe pas ici » est un résultat, à condition de
> dire PAR QUEL MÉCANISME on y échappe.** Ici c'est l'absence de décodeur : ce
> qui protège le fil est la même chose qui laisserait passer une valeur inconnue
> jusqu'au rendu — donc la propriété tient, et la question suivante n'est pas la
> même.

Le relevé a cependant rendu **deux** lectures qui décident par LOT, hors
messagerie. L'une (`app-preferences.ts`, `ThemeMode`) est un choix ASSERTÉ par
son propre témoin, donc une décision produit, pas un oubli. L'autre ne l'était
pas, et c'est ce lot.

### Le fait, vérifié ligne à ligne avant d'y croire

`readAccounts` (`apps/web/src/lib/api/accounts.ts`) validait le coffre des
comptes **en un bloc** : `vaultSchema.safeParse(...)` sur
`z.object({ accounts: z.array(accountSchema) })`, puis `[]` en cas d'échec. Une
seule entrée illisible rendait donc un coffre VIDE.

**Et ce n'est pas un défaut d'affichage, c'est une perte.** Tout ce qui écrit le
coffre commence par le relire et réécrit ce qu'il a lu : `noteActive` grave
`[entry, ...accounts.filter(…)]`, `update` (par où passent `stash`, `take`,
`forget`, `refreshUser`, `restash`) réécrit son `flatMap`. Après une lecture
rendue à `[]`, **la connexion suivante grave un coffre qui ne contient plus
qu'elle** : les autres comptes et leurs sessions gardées partent du disque, sans
que rien ne le dise.

### Le lot

- `readAccounts` valide **par entrée** (`z.array(z.unknown())` puis un
  `safeParse` par compte) : l'entrée illisible tombe seule. Le motif est celui
  que le dépôt tient déjà ailleurs — `send-queue.ts` filtre par job,
  `conversation-categories` écarte la ligne seule.
- Deux témoins : une entrée illisible parmi d'autres ne fait tomber qu'elle ; et
  la connexion qui suit n'efface pas les comptes qu'elle masquait (la session
  gardée d'alice est toujours là après un `noteActive(bob)`).
- Le témoin existant a été RENOMMÉ : « une entrée corrompue rend un coffre
  vide » décrivait un coffre dont **la seule** entrée est corrompue. Son
  contenu ne change pas, et il passe sous les deux implémentations — c'est son
  titre qui affirmait plus que son corps.

### Mesures

| gate | résultat |
|---|---|
| `bun test src/lib/api/accounts.test.ts` | **27 verts** (25 avant le lot, 2 ajoutés) |
| les mêmes témoins SANS le correctif | **2 ROUGES** — la propriété est prouvée par son absence |
| les 10 suites qui touchent au coffre ou à la session | **162 verts** |
| `npx tsc --noEmit` (`apps/web`) | **vert** |
| `gates-transverses.mjs web` | **vert** — 72 cliquets, 1 064 témoins, 79 fichiers |
| `ci.yml` (`workflow_dispatch`, périmètre `branche`, run 50609132092) | **VERT** — 18 jobs, dont « Tests · web », « Qualité TS », « Gardes du dépôt », la voie de parité, les trois tranches passerelle et les quatre tranches Playwright |

**Et le premier essai de ce run a rendu un ROUGE qui n'appartenait pas au lot.**
« Web · gardes navigateur (Playwright) · tranche 2 » est tombée dans
`check-profile.mjs:464`, sur un `waitForSelector` de 20 s attendant l'avis
d'envoi après la retouche de l'avatar — un chemin que ce lot ne touche pas (il
ne change qu'une lecture de `localStorage`). Le **rejeu des seuls jobs rouges, sur
l'ARBRE IDENTIQUE, a rendu vert** : c'est la preuve du caractère intermittent,
pas une supposition. Le discriminant utile est celui-là — *le même arbre,
rejoué, change-t-il de verdict ?* — et il se joue par
`gh api -X POST …/rerun-failed-jobs`, sans toucher à la branche.

### Dimensions

**1** (sécurité — une session gardée effacée par une entrée voisine), **9**
(compatibilité — un retour arrière après une version qui a enrichi l'entrée),
**13** (complétude — la propriété « une entrée illisible ne coûte qu'elle » vaut
désormais pour les trois clients), **8** (expérience — se reconnecter partout
sans savoir pourquoi).

**Non mûre** : la propriété est tenue POUR CETTE LECTURE. Le relevé a nommé une
seconde lecture par lot — `app-preferences.ts` (`ThemeMode` en `z.enum`, dont un
`theme` inconnu fait rendre `null` à `decodeAppPreferences`, donc TOUS les
réglages tombent pour un mot) — et **elle est ASSERTÉE par son propre témoin**
(`app-preferences.test.ts:201`). Ce n'est donc pas un oubli mais une décision :
la retourner demande de retourner ce témoin, ce qui relève d'une issue
`décision-produit`, pas d'un correctif. Et aucune garde ne DÉRIVE, pour
l'ensemble des décodeurs du web, ceux qui valident une COLLECTION en un bloc —
deux lectures corrigées à la main ne font pas une propriété (leçon 261).
