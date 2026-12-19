## 2026-11-28 — Une dérogation ne vaut que ce que vaut sa borne, et une borne est une AFFIRMATION (#20824, #20868)

### Ce qui s'est passé

Le lot #20824 élargit l'audience de `message:edited` (une charge qui porte le TEXTE d'un
message) de `conversation:<id>` aux rooms personnelles de ceux qui peuvent lire. En
l'instruisant, j'ai correctement mesuré que la loi d'audience du dépôt
(`PARTICIPATION_VIVANTE`) **ne filtre pas l'échéance d'un lien de partage** — donc que
l'élargissement nommerait un porteur de lien ÉCHU.

J'ai alors écrit la dérogation dans le doc-comment, avec sa borne :

> « Le delta exact est une socket du même **invité** qui a quitté la room pour la liste,
> et seulement pendant la fenêtre de révocation — bornée à `GUEST_LINK_RECHECK_MS`
> (5 min, gigue ±20 %), le **REST relisant le lien à CHAQUE requête et révoquant
> sur-le-champ**. »

L'audit adversarial a mesuré les **trois** termes faux :

| le terme | la mesure |
|---|---|
| « un invité » | `routes/conversations/link-admission.ts` pose `shareLinkId` sur une ligne `type: 'user'` — un **INSCRIT** entre par lien et porte son id |
| « bornée à 5 min » | `AuthHandler._authenticateJWTUser` **`dispose()`** le minuteur de lien ; seule la porte ANONYME l'arme. Pour cet inscrit, la fenêtre est la **session entière** |
| « le REST révoque » | `services/messaging/messageReadAccess.readingLawOf` **refuse la requête** (rend `null`) ; il ne désactive aucune ligne et ne coupe aucune socket. Et `shareLinkActiveGuestsWhere` porte `type: 'anonymous'`, donc la révocation de masse ne le rattrape pas |

Le lot servait donc le texte édité **sans aucune borne** à un lecteur à qui
`GET …/messages` refuse ce même message **par cette exacte loi**.

### Pourquoi la borne a été crue

Parce qu'elle avait **l'apparence d'une mesure** : un nom de constante réel
(`GUEST_LINK_RECHECK_MS`), une durée, un fichier qui existe (`guestLinkWatch.ts`), et un
mécanisme décrit juste — pour les invités ANONYMES. Tout était vrai d'une population, et
rien n'avait été vérifié sur l'autre. C'est la famille « un commentaire qui ÉNONCE une
contrainte est une AFFIRMATION » dans sa variante la plus chère : écrite, elle aurait
autorisé POUR TOUJOURS ce qu'elle prétendait borner à cinq minutes, et le lot suivant
l'aurait lue comme un arbitrage instruit — pas comme une question ouverte.

Le piège de méthode est plus précis que « je n'ai pas vérifié ». J'avais identifié
l'écart correctement, puis **cherché une borne au lieu de chercher le filtre**. La
raison que je me donnais pour ne pas filtrer était un coût supposé (« une lecture de
liens de plus par édition ») — et ce coût est **nul** quand personne n'est entré par
lien, parce que `withoutExpiredShareLinks` rend ses participants tels quels dès que
l'ensemble des `shareLinkId` est vide, sans ouvrir de requête.

### La règle

- **Devant un écart qu'on s'apprête à DOCUMENTER plutôt qu'à fermer, la question n'est
  pas « jusqu'où va-t-il ? » mais « pourquoi ne le ferme-t-on pas ? »** — et la réponse
  doit être mesurée, pas supposée. Un coût allégué se mesure sur le cas NOMINAL (ici :
  zéro requête) avant de servir d'argument.
- **Une borne est une affirmation, et elle se vérifie TERME PAR TERME contre chaque
  population qu'elle prétend couvrir.** Trois termes ⇒ trois mesures. Un terme vrai des
  anonymes ne dit rien des inscrits, et c'est exactement là que cette borne est morte.
- **Un mécanisme de révocation se vérifie sur ce qu'il RÉVOQUE, pas sur ce qu'il
  REFUSE.** « Le REST relit le lien à chaque requête » était vrai et sans effet : refuser
  une lecture ne retire ni la ligne de participation, ni la socket, ni l'appartenance à
  une room — donc ne borne aucune diffusion.
- Quand la loi d'une admission existe déjà dans le dépôt (`withoutExpiredShareLinks`), la
  réutiliser est moins cher que de documenter pourquoi on s'en passe.

### Le corollaire sur les cliquets

Le filtre exige `shareLinkId` dans le `select` de l'audience. L'ajouter au `select`
PARTAGÉ (`ROOM_TARGET_SELECT`) aurait été le geste naturel — et il aurait cassé un
cliquet en silence : `liveAudienceSharedBound.test.ts` reconnaît une lecture de
LECTORAT d'une lecture d'AUDIENCE par trois marqueurs de projection, dont `shareLinkId`,
« qu'aucune lecture d'AUDIENCE ne demande ». Les lectures des quatre familles d'ids
seraient passées sous un discriminant qui ne les visait pas, sans qu'un témoin rougisse.

> **Élargir un `select` partagé peut reclasser les lectures d'autrui chez un cliquet qui
> trie PAR PROJECTION.** Avant d'ajouter une colonne à un `select` partagé, chercher qui
> TRIE sur la forme de ce `select`.
