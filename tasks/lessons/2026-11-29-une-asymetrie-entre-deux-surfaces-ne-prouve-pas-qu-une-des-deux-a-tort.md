## Une asymétrie entre deux surfaces ne prouve pas qu'une des deux a tort

Trois lots d'affilée ont été trouvés par la même phrase : « la surface qui sert
le TEXTE a une garde de moins que celle qui sert l'événement ». Elle a été juste
deux fois (#20969, #20970) et **fausse la troisième**, et la troisième fois elle
avait exactement la même tête.

Le quatrième lot visait `GET /mentions/me` et la marque
`Participant.messageRequestAt` — la demande de message en attente. Quatre sites
la lisent pour retenir quelque chose : ne pas sonner (`callRingPolicy`), ne pas
pousser de bannière (`messageNotificationFanOut`), ne pas compter dans la
pastille (`conversationUnreadBadge`), ne pas émettre `mention:created` (les six
émetteurs). L'inbox des mentions, elle, ne la lisait pas. L'asymétrie était
réelle, elle portait sur du TEXTE, et le lot précédent venait d'en corriger une
de forme identique sur la même route.

Elle ne prouvait rien. Mesuré :

- `viewerRequestClause('only')` est littéralement « **la boîte de demandes** » :
  la conversation EST servie au porteur par `GET /conversations?requests=…` ;
- aucune garde `messageRequestAt` sur la lecture des messages — zéro occurrence
  dans `messages-retrieval.ts`, `messages-list.ts`, `core.ts` ;
- `togetherGate.ts` dit déjà de sa propre absence : « *C'est une question de
  produit, pas un oubli : #19757* ».

La marque est un interdit de **SOLLICITATION**, jamais de lecture. Le porteur a
le droit de lire ce texte. Les quatre sites qui la lisent ont tous en commun de
POUSSER quelque chose vers quelqu'un ; l'inbox des mentions est tirée, pas
poussée — **l'asymétrie était la trace d'une règle qui ne gouverne qu'un côté**,
pas d'un oubli d'un côté.

> **Avant de ranger un lot en « sécurité », mesurer que la population qu'on
> retient n'a PAS le droit de lire ce qu'on lui retire.** L'asymétrie dit où
> chercher ; elle ne dit jamais qui a tort. La question qui tranche est : *quelle
> ACTION cette marque gouverne-t-elle chez ceux qui la lisent déjà ?* — et elle
> se répond en lisant les sites qui l'honorent, pas celui qui l'ignore.

### Le corollaire de coût

Un lot présenté comme un correctif de confidentialité, mais qui n'en est pas un,
**dépense la confiance des cycles où il y en a vraiment un** : il passe par un
audit de sécurité, mobilise la relecture adversariale, et le prochain lot qui
annonce une fuite est lu avec un cran de scepticisme en plus. C'est pourquoi un
tel lot se RETIRE plutôt que de se reformuler en « amélioration de produit » :
la reformulation garde le code, et le code embarquait ici une régression
exploitable.

### Et le signe qui aurait dû alerter plus tôt

Le dépôt portait DÉJÀ une issue pour cette question (#19757), écrite dans un
doc-comment du sous-système voisin. Une règle dont l'absence est **documentée
comme choisie** quelque part n'est pas un oubli ailleurs tant qu'on n'a pas lu
ce quelque part. `grep` sur le nom de la colonne, dans les COMMENTAIRES autant
que dans le code, aurait rendu `togetherGate.ts:103` au premier essai.
