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

- (2026-12-28) Une fenêtre dont seuls les accusés ont bougé n'est plus retéléchargée (`live-receipts`, `HeldMessageWindows`). La copie gardée en mémoire reçoit chaque `read-status:updated`, fil ouvert ou fermé ; sur un 304 c'est elle qui est rendue, puis gravée. Elle ne vaut que dans la connexion qui l'a lue entière : une coupure l'oublie et la lecture suivante est entière. Une page lue pendant qu'un accusé arrivait n'est pas gardée. Cette lecture ne consulte pas `URLCache`, qui resservirait les compteurs d'avant.

**Refus levé (2026-12-28).** `live-receipts` avait été écarté parce que iOS rebâtissait ses sockets à chaque retour et qu'un fil fermé ne gravait pas les accusés reçus : un 304 y aurait figé les coches. Un court passage en arrière-plan garde désormais la connexion (#26647), et la copie rendue porte ces accusés. Restent ceux du dernier 200, comme sur Android et le web : `deliveredToAllAt`, et `recipientCount` quand un membre arrive ou part sans accusé.

**Les fenêtres jointes à la liste (2026-12-28).** Au retour d'une vraie absence, `/sync` joint les trente derniers messages de dix fils changés au plus (`windows=30`) ; `ServedThreadWindows` les garde une minute et le préchargement les grave au lieu de les demander un à un.
- Elles ne se demandent que si la socket a manqué une minute ou plus, et si la base n'a rien reçu depuis : connectée, ou suivie par les push, l'app a déjà ces messages.
- Jamais en arrière-plan ni pour un invité, ni quand une conversation est verrouillée : `/sync` ne sait pas l'exclure, et ses messages ne se demandent pas (#11387).
- Une fenêtre sert à son compte, dans ses langues, si elle porte le message que la liste annonce. Elle n'avance pas le filigrane de contiguïté : un trou se comble à l'ouverture, comme avant. Absente ou illisible, passerelle ancienne : le fil se lit par sa route.
- L'`etag` servi avec elle n'est pas gardé : il vaut pour une lecture sans `live-receipts` ni personnes réduites, que ce client ne fait pas.
- Écarté : la collection `messages` de `/sync`. Elle coupe du plus ancien au plus récent et laisserait des trous par fil.
