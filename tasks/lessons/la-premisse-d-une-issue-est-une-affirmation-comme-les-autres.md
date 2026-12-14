## La PRÉMISSE d'une issue est une affirmation comme les autres (cycle 298, #23902)

**Date** : 2026-12-14 · **Issue** : #23902 · **Cycle** : 298

### Le fait

#23902 — écrite par un cycle PRÉCÉDENT de la même routine, à partir d'un audit
adversarial — ouvre ainsi :

> Le registre des fermetures manquées porte **deux gardes par ligne
> `Participant`** (salon de communauté, conversation close), **qui coexistent**
> depuis #23755. […] Quand `slice(limit)` la renvoie à la passe suivante, la
> ligne reste active **jusqu'à une heure** dans un fil clos.

Son critère de fin en découle : *« une réouverture par une garde relit aussi les
autres gardes **inscrites** pour la même ligne »*.

**Mesuré : les deux gardes ne coexistent pas.**
`SALON_WITHDRAWAL_BACKLOG_KEY` est un hachage à **un champ par ligne
`Participant`** — `hset(KEY, missed.participantId, payload)` — et son propre
doc-comment l'assume : « un second échec sur la même ligne remplace le
premier ». La part en mémoire est une `Map` clé par `participantId`, et
`pending()` refusionne les deux par cette même clé.

Un relevé de trois lignes le dit : deux `record()` sur une même ligne, puis
`pending()` ⇒ **une** entrée, celle écrite en dernier.

### Pourquoi ça change le lot

Deux conséquences, et l'issue n'en portait aucune :

1. **Le défaut est PERMANENT, pas d'une passe.** La garde effacée n'est jamais
   rejouée — pas « en retard d'une heure » : absente. La sévérité annoncée était
   un plancher, et l'issue la présentait comme un plafond (« une fenêtre d'une
   passe »).
2. **Le correctif demandé est irréalisable tel quel.** Relire « les autres
   gardes **inscrites** » ne rend rien : il n'y en a pas. Un lot qui aurait suivi
   la lettre de l'issue aurait écrit une boucle sur un ensemble vide — verte,
   démontrable, et sans effet.

La réparation juste **dérive** les voisines de l'état de la base, ce qui est à
la fois la seule forme possible et une forme strictement plus forte : elle
couvre la garde qui n'a **jamais** été inscrite, parce que sa fermeture n'a
jamais échoué — un cas qu'aucune lecture du registre n'atteint.

### La forme de l'erreur

Le dépôt sait déjà qu'**une énumération de sites porte deux affirmations** dont
la seconde n'est presque jamais vérifiée (leçon 261). Une issue en porte une
troisième, et c'est la plus coûteuse : **le MODÈLE du système sur lequel son
critère de fin est bâti.**

Elle se lit comme du contexte — « voici comment ça marche » — alors que c'est
une mesure, et elle est d'autant plus crédible ici qu'elle :

- cite un numéro d'issue à l'appui (« qui coexistent **depuis #23755** ») ;
- vient d'un audit adversarial, dont le métier est précisément de douter ;
- a été écrite par la même routine, donc « par soi-même » ;
- est **cohérente** : si deux gardes coexistaient, tout le reste de l'issue —
  le `slice(limit)`, la fenêtre d'une passe, le critère de fin — suivrait.

> Une prémisse FAUSSE mais cohérente ne se trahit par aucune contradiction
> interne. C'est en ouvrant le STOCKAGE qu'elle tombe, pas en relisant l'issue.

### La règle

**Avant d'implémenter le critère de fin d'une issue, mesurer la prémisse dont il
dépend** — et la mesurer là où elle vit (le schéma, la clé, le `where`), jamais
dans la prose qui l'énonce. La question tient en une phrase :

> *De quel fait du système ce critère de fin dépend-il, et qui me l'a prouvé ?*

Trois marqueurs qui la rendent urgente, tous présents ici :

| marqueur | dans #23902 |
|---|---|
| le critère dit « les autres X **inscrits** » | suppose une coexistence, donc une forme de stockage |
| la sévérité est bornée par un MÉCANISME (« une passe », « une heure ») | suppose que le mécanisme préserve ce qu'il diffère |
| « depuis #Y » | un numéro à l'appui n'est pas une mesure — #23755 ne touche pas la clé du hachage |

Et le corollaire de livraison : **quand la prémisse tombe, elle se dit, et le
témoin la gèle.** Ce lot porte un témoin nommé `MESURE — le registre ne garde
qu'UNE garde par ligne`, dont le seul rôle est d'empêcher le prochain cycle de
rebâtir dessus. Corriger le code sans corriger la prémisse laisse l'issue
suivante repartir du même modèle faux.

### Parenté

- Leçon 261 (une énumération porte deux affirmations) — même famille, un cran
  plus haut : ici ce n'est pas la liste qui est fausse, c'est le modèle.
- `CLAUDE.md` § *Une loi peut être complète par un invariant qu'elle ne NOMME
  pas* (#23469) — le symétrique : là une issue déclarait cassé ce qui tenait,
  ici elle déclarait bénin ce qui était permanent. Les deux envoient réparer la
  mauvaise chose, et les deux se tranchent en ouvrant **ce qui ÉCRIT**.
