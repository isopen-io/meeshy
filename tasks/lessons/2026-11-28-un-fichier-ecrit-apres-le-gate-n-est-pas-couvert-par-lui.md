## Un fichier écrit APRÈS le passage du gate n'est pas couvert par lui — la portée d'une preuve est TEMPORELLE autant que spatiale (#20817)

### Le fait

`journal-one-file-per-entry-guard` a rougi en CI sur un lot dont j'avais rejoué
`src/socketio` **et** `src/__tests__` — c'est-à-dire le répertoire où ce gate
vit, et je l'avais lancé.

Le gate avait tourné sur un arbre qui ne portait pas encore le fichier qui le
fait rougir. L'ordre réel était :

1. code + témoins écrits ;
2. `npx jest src/socketio src/__tests__` ⇒ **2 547 suites vertes** ;
3. journal et leçon écrits dans `tasks/` ;
4. re-runs CIBLÉS (AuthHandler, le module, le balayage) — qui ne rappellent
   jamais le gate de journal.

La suite large a donc été lancée une seule fois, **avant** les deux fichiers
qu'elle était la seule à juger.

### Pourquoi la leçon spatiale ne suffit pas

Le dépôt porte déjà « la portée d'un GATE n'est pas la portée du DIFF »
(2026-11-22, #20438) : elle envoie chercher **qui** juge les fichiers écrits.
J'avais trouvé le bon juge, et je l'avais lancé. La question manquante n'est pas
*où* mais **quand** :

> **Une preuve est datée.** « J'ai lancé cette suite » ne veut rien dire sans
> « sur quel arbre ». Un gate qui balaie des RÉPERTOIRES (journaux, décisions,
> leçons, inventaires de fichiers) juge un état du disque, pas un diff : il doit
> donc tourner **après la dernière écriture**, et les re-runs ciblés qui suivent
> ne le rappellent pas, par construction — ils sont ciblés.

### La question à poser

Avant d'annoncer des gates rejoués : **quel fichier a été écrit après le dernier
passage de la suite large ?** Si la réponse n'est pas « aucun », la suite large
n'a pas vu le lot qu'on livre.

Le journal, la leçon, la décision et le commentaire de clôture sont écrits en
DERNIER par bonne pratique — donc ils sont, par la même bonne pratique,
systématiquement hors de la dernière preuve. C'est le seul endroit du cycle où
l'ordre naturel du travail fabrique l'angle mort.

### Le corollaire de procédé

Rejouer la suite large **après** l'écriture du journal coûte une fois son temps.
Ne pas le faire coûte un aller-retour de CI, et sur un dépôt dont la CI des PR
est gelée — où la preuve passe par un `workflow_dispatch` épinglé au SHA de sa
création, qu'un push annule — il coûte **deux** : le dispatch en cours meurt avec
le push qui corrige, et le suivant repart au bout de la file.
