## Une note qui justifie de NE PAS faire quelque chose scelle la question qu'elle ne pose pas (#20824)

### Le fait

Quatre familles de mutations de message — `deleted`, `expired`, `pinned`,
`unpinned` — ont été élargies, en trois lots, pour atteindre les rooms
PERSONNELLES des lecteurs en plus de la room de conversation : un lecteur revenu
sur sa liste a quitté `conversation:<id>` et garde la sienne, et la file hors
ligne ne le rattrape pas (elle saute les comptes connectés).

La cinquième — l'**ÉDITION**, celle qui porte le TEXTE que les gens lisent — est
restée dehors, sous cette note :

> « Élargir n'ouvre aucune surface de confidentialité : ces charges ne portent
> que des ids, jamais de contenu (ce qui rend l'arbitrage simple, **et ce qui le
> distingue de l'édition, gardée par `readership`**). »

Chaque mot est vrai. Elle répond à la question de la **SÉCURITÉ** — *élargir
fuirait-il ?* — et ce qui restait ouvert était la question de la
**COMPLÉTUDE** : *la portée étroite perd-elle un lecteur AUTORISÉ ?*

Elle a tenu trois lots.

### Pourquoi une telle note est plus coûteuse qu'une absence de note

Parce qu'elle **contient un arbitrage**. Une ligne sans justification invite à
instruire ; une ligne qui pèse deux choses et conclut dispense de le refaire —
elle se relit comme un arbitrage COMPLET, alors qu'elle n'est complète que sur
sa propre question.

Et le piège s'aggrave quand la note est JUSTE : rien n'y accroche l'œil, aucune
mesure ne la contredit, aucun témoin ne rougit. C'est la forme du cycle 124 (« un
champ qui DÉCLARE une restriction ne la fait pas respecter ») déplacée sur une
PROSE de décision : la note déclare un périmètre, et ne dit rien de ce que le
périmètre perd.

### La question à poser

Devant toute exemption écrite — « ceci ne s'applique pas à X parce que… », « ce
qui distingue X, c'est… », « inoffensif ici parce que… » :

> **De quelle question cette note est-elle la réponse, et est-ce la mienne ?**

Et le signal le moins coûteux à chercher : **une famille traitée à part de ses
sœurs**. Quatre sur cinq avaient reçu le correctif ; la cinquième portait une
raison de ne pas l'avoir. Une asymétrie justifiée reste une asymétrie à
re-instruire, parce que la justification porte sur la dimension où l'on a REGARDÉ.

### Le corollaire qui a doublé la portée du lot

En réparant, le paramètre d'audience a été rendu **REQUIS**, sans repli. `tsc` a
alors nommé **deux autres appelants** — le transport SOCKET et la livraison du
résumé d'appel — qui portaient le même défaut, et que l'issue ne nommait pas :
le plan par lecteur ne couvre que les messages qui PORTENT une pièce, donc une
édition de TEXTE repliait aussi sur la room de conversation.

> **La forme d'un correctif décide de ce qu'il attrape.** Un paramètre REQUIS
> transforme le compilateur en relevé d'appelants ; un paramètre optionnel avec
> un repli « comme avant » corrige un site et transforme les autres en angle
> mort — en restant vert. Même raison qu'une table TOTALE préférée à une
> énumération, sauf que l'inventaire est ici rendu par `tsc`, gratuitement.

### Et le relevé que `tsc` rend n'est pas celui qu'on croit

Le lot a écrit « le défaut était dans les TROIS transports ». L'audit
adversarial l'a mesuré faux : c'est vrai des trois **appelants de la fonction**,
et il existe un **quatrième ÉMETTEUR** du même événement, hors de la loi,
portant le même défaut de complétude.

> **Un paramètre requis inventorie les APPELANTS d'une fonction ; il ne dit
> rien des ÉMETTEURS d'un événement.** Les deux ensembles se ressemblent, ne
> coïncident pas, et c'est le second que la question de complétude concerne.

C'est la leçon 261 retournée contre le lot qui l'invoquait : la garantie
nouvelle était réelle, et l'affirmation d'exhaustivité qu'on en a tirée portait
sur un autre ensemble que celui mesuré.
