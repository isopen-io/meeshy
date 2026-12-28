## 2026-12-27 : Un push se lit depuis la fin du fil détenu, et une fenêtre ne demande que les langues du lecteur (#26651)

**Contexte.** Chaque push relisait trente messages pour un seul nouveau, chaque lancement relisait les fils courts inchangés, chaque fenêtre transportait toutes les langues traduites, et un trou de plus de cinquante messages restait ouvert après une passe : l'app demandait cent lignes à une passerelle qui en sert cinquante, et prenait la première page pleine pour la dernière.

**Décision.**
- `ConversationSyncEngineProviding.ensureMessages(for:holding:)` lit `after` le filigrane de contiguïté. La page ne vaut que si elle contient le message annoncé. Sinon (réaction ou édition d'un ancien message, base vide, passerelle qui ignore `after`) la fenêtre récente se relit comme avant.
- `ReaderPrism.requestedLanguages()` est la liste de `?languages=` : les langues que la personne lit et la langue de l'interface. Ce n'est pas ce qu'un écran affiche sans geste, qui est vide par défaut.
- Une fenêtre filtrée ne retire pas de l'appareil la piste audio d'une langue demandée au toucher, tant que la même pièce sert la même transcription. Une transcription retirée ou réécrite n'en garde aucune.
- Le trou se comble par pages de cinquante, tant que `hasMore` le dit ; sans ce champ, une page pleine en annonce une autre.
- Le préchargement retient ses passes d'un lancement à l'autre (`ConversationPrefetchLedger`, app). Une marque ne vaut que si la base détient encore le dernier message annoncé.
- (2026-12-28) Le préchargement d'arrière-plan des fils non lus lit de même après ce qu'il détient (`UnreadThreadPrefetch`), et un cache frais ne se relit pas.
- (2026-12-28) Les langues d'une fenêtre se retiennent d'une ouverture à l'autre (`HeldWindowLanguages`, app) : un fil rouvert à cache chaud redemande ses traductions une fois quand le lecteur a ajouté une langue.

**Écarté.** Les accusés servis à part (`live-receipts`) : le contrat impose de relire un fil entier après chaque reconnexion, iOS reconstruit ses sockets à chaque retour au premier plan, et un fil fermé ne grave pas les accusés reçus par la socket. Un 304 y figerait les coches sans que rien ne le dise.
