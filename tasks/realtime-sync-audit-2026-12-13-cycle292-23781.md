# Cycle 292 — #23781 a été livré DEUX FOIS en parallèle, et voici ce qu'il en reste

## Le fait, daté

| heure (UTC) | ce qui s'est passé |
|---|---|
| **17:29:37** | une AUTRE session commite l'accusé socket sur `claude/exciting-planck-e6gdzu` |
| **17:46** | ma session démarre |
| ~17:47 | `node scripts/ci/lot-libre.mjs 23781 --moi <ma-branche>` → **LIBRE** *(juste : aucune PR n'existait)* |
| **17:48:23** | je commite — **en reprenant par `cherry-pick` le commit de 17:29 pris sur cette même branche** |
| **17:53:05** | l'autre session ouvre la PR #23788, titre et `Closes #23781` |
| **18:15:06** | #23788 **fusionne dans `dev`** : les trois moitiés y sont |
| **18:33:45** | je l'apprends par une notification de **conflit de fusion** |

Les deux lots ont écrit le même champ, aux mêmes trois endroits, dans les mêmes
sept catalogues. Cinq fichiers en conflit, tous les cinq au cœur du lot.

## La leçon est MIENNE, et ce n'est pas un défaut d'outil

Le `CLAUDE.md` racine donne la commande de réservation sur **une seule ligne**,
sous **deux formes** :

```bash
node scripts/ci/lot-libre.mjs <issue> --moi <ta-branche>   # 0 tu écris · 1 tu cèdes
node scripts/ci/lot-libre.mjs <issue> --chemins <a> <b>    # + le CONTENU, délégué au relevé par chemins
```

**J'ai joué la première et pas la seconde.** La première interroge les PR par
numéro d'issue : à 17:47 elle disait vrai, la PR concurrente naissant six
minutes plus tard. La seconde interroge le **CONTENU** — les branches vivantes
qui écrivent déjà mes chemins — et elle aurait rendu `claude/exciting-planck-e6gdzu`,
dont le commit avait **dix-sept minutes**.

> C'est l'**asymétrie de forme** de #22200, rejouée un cran plus bas. Là-bas, de
> deux étapes du même relevé, celle qui était une commande a été jouée et celle
> qui était en prose ne l'a été qu'une fois sur deux. Ici les deux sont des
> commandes, sur la même ligne du même fichier — et j'ai joué **la plus courte**.
> Une liste de formes se lit comme une alternative ; c'en était une conjonction.

### Et j'avais la preuve en main, sans la lire pour ce qu'elle était

Je n'ai pas manqué un signal faible : j'ai lancé
`git log origin/dev..cc5b16a9c1` et **vu** un commit non fusionné sur la branche
d'une autre session, touchant exactement mes fichiers. Je l'ai lu comme *du
travail laissé pour moi* — parce que le corps de #23781 dit que les trois
moitiés sont « déjà écrites et mesurées », et parce que la session précédente de
cette routine portait un nom de branche voisin.

**Un commit de dix-sept minutes sur la branche d'une autre session n'est pas un
héritage : c'est une branche VIVANTE.** Et la doctrine le dit mot pour mot :

> « Une session qui découvre, au relevé, qu'une branche vivante écrit déjà ses
> chemins **cède ce travail et en prend un autre** — elle ne négocie pas, ne
> fusionne pas en avance, ne double pas. »

Le discriminant n'est pas « ce commit est-il fusionné ? » mais **« quel âge
a-t-il, et sa branche respire-t-elle ? »** — et la seconde moitié ne se lit pas
dans un `git log` : elle se lit dans le relevé des branches vivantes, que je n'ai
pas lancé.

## Résolution : les corrections de `dev` gardées, le lot adapté

Conformément à la directive du 2026-11-15, `dev` a été fusionnée DANS la branche
et **ses corrections gardées partout où les deux côtés ont touché le même
endroit** : le code de production des trois moitiés est celui de `dev`, mot pour
mot, et la formulation des sept catalogues est la sienne
(« Message modifié — mention non vérifiée »).

**Un défaut que la fusion automatique a FABRIQUÉ, et que rien n'annonçait** : la
clé `message.edit.mentions-unresolved` s'est retrouvée **deux fois dans chacun
des sept catalogues**, les deux côtés l'ayant ajoutée à des lignes voisines. Git
ne signale rien — ce ne sont pas les mêmes lignes. Dédoublée, formulation de
`dev` gardée.

## Ce qui RESTE de ce lot, et pourquoi

Trois témoins additifs, chacun justifié par **la mutation qui le fait tomber
quand ceux de `dev` restent verts**. Aucun n'est une préférence de style : les
trois sont mesurés.

### 1. Un témoin COMPORTEMENTAL de l'accusé REST

`dev` garde cette route par un cliquet de **TEXTE SOURCE**
(`routes/__tests__/mentions-unresolved-rest-ack-23639.test.ts`), qui lit le
fichier et y cherche des motifs. Son propre doc-comment le dit :

> « il ne prétend rien prouver du comportement servi »

Et personne d'autre ne le prouve : aucun témoin de `dev` ne fait traverser à
cette route sa couche de sérialisation.

**Mutation discriminante, mesurée** — la route gagne un schéma de réponse muet
sur le marqueur, **porté par une VARIABLE** au lieu d'un littéral :

| | verdict |
|---|---|
| cliquet de texte source (`dev`) | **3/3 VERTS** — sa regex `/\bresponse\s*:\s*\{/` ne voit pas `response: EDIT_REPLY_SCHEMA` |
| témoin comportemental (ce lot) | **2 rouges** — le champ est supprimé, et la réponse servie le dit |

C'est la limite que le dépôt documente déjà de ses propres balayages : *un
schéma qui est un appel, un ternaire ou un paramètre n'a pas de littéral à lire*.
Sous un littéral, les deux rougissent ; les garder tous les deux est délibéré —
l'un dit *« le site d'appel a changé »*, l'autre *« ce qui part a changé »*.

### 2. Les formes TRUTHY que `=== true` interdit

`dev` garde la **polarité** (`false` et l'absence se taisent). Il ne garde pas
la **forme**.

**Mutation discriminante, mesurée** — la lecture devient `Boolean(x)` :

| | verdict |
|---|---|
| les 14 témoins web de `dev` | **tous VERTS** — `Boolean(false)` vaut `false`, `Boolean(null)` aussi |
| le témoin ajouté | **le seul rouge** |

### 3. L'auteur VOIT-il la phrase ?

`dev` n'a **aucun** témoin sur `use-message-edit`. Ses témoins prouvent que
l'ISSUE change ; entre l'issue et la phrase il reste une table
(`PIECE_OF_OUTCOME`), un catalogue chargé à la demande et sept traductions. Une
issue juste peut s'y annoncer comme un succès nu sans qu'un témoin d'issue
tombe — ce qui est, à la lettre, le défaut du **cycle 122** que tout ce chantier
existe pour fermer.

Deux témoins ferment cet espace, dont un qui exige que la phrase diffère **et**
du succès nu **et** de l'échec.

## La leçon du témoin de PORTE tient, et elle a été corrigée en vol

Écrite avant la collision, mesurée, et elle survit :
`tasks/lessons/2026-12-13-un-temoin-de-porte-se-justifie-par-la-mutation-qui-le-distingue-du-temoin-de-valeur.md`.
J'avais justifié le témoin de porte par « aucun témoin de valeur ne tomberait » —
**faux**, sous un schéma muet les deux tombent. La mutation qui les distingue
vraiment est le schéma **ouvert**, puis le schéma **par variable** ci-dessus.

> **Deux témoins ne sont des filets distincts que si l'on connaît une mutation
> qui en fait tomber un sans l'autre.** C'est la règle qui a servi à trier ce
> qu'il restait de ce lot après la collision — chaque témoin gardé a dû produire
> la sienne. Sans elle, j'aurais gardé les trois par conviction, ou tout jeté
> par prudence.

## Gates, rejoués sur l'arbre FUSIONNÉ

- Passerelle : `tsc --noEmit` VERT · les suites d'édition **21/21** (dont le
  cliquet de `dev` et le témoin comportemental côte à côte).
- Web : `tsc --noEmit` VERT · `edit-message` **15/15** · `use-message-edit` **10/10**.
- `gates-transverses.mjs` : à rejouer après la fusion (voir plus bas).
- SHA de `dev` contenu : **`cab6c17d2`**.

## Ce qui reste, nommé

- **#23790** — le harnais d'édition du web n'attend qu'UN tour de macrotâche
  quand le puits optimiste se charge à froid.
- **#23795** — « les DEUX accusés d'édition » en énumérait deux sur **QUATRE** :
  `PUT /conversations/:id/messages/:messageId` et `PATCH /messages/:messageId`
  (**le transport d'Android**) appellent déjà `reconcileEditedMentions` et
  restent muettes. L'issue porte aussi un commentaire de la passerelle mesuré
  FAUX sur son client vivant. **`dev` ne les a pas prises non plus** : le
  relevé vaut toujours.
- Le chemin d'**ENVOI**, les lecteurs **iOS** et **Android** : inchangés.
