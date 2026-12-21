# Les stickers à deux

> Document de DESIGN. Il dit ce que le concept est, comment il se joue et ce qu'un créateur peut y ajouter. L'ÉTAT de chaque lot vit dans son issue : #22857 (la loi), #22858 (la fusion dans iOS), #22853 (le web), #22875 (la taille en conversation), #22810 (la feuille de stickers iOS), #22860 à #22862 (le format ouvert aux créateurs), #22874 (les combinaisons déposées par les créateurs), #22876 (la décision sur le consentement).

## Le concept, en une phrase

Deux personnes s'envoient chacune une moitié, et la conversation affiche un troisième sticker : leur réunion, animée, signée des deux.

Une moitié seule reste un sticker ordinaire, joli et complet. Elle appelle simplement sa complémentaire. Quand l'autre personne la lui envoie, les deux messages se lisent comme UN sticker, la **fusion**, que personne n'a envoyé seul.

## Ce que chacun voit

1. Alice envoie « câlin, bras ouverts ». Chez elle comme chez Bob, c'est un sticker comme un autre.
2. Bob ouvre sa feuille de stickers. Les stickers qui complètent celui d'Alice y sont proposés **en premier**.
3. Bob en choisit un. Son message part comme une **réponse** à celui d'Alice.
4. Les deux moitiés se rejoignent : l'entrée de la fusion se joue une fois, puis le sticker entier boucle, **plus grand** qu'un sticker ordinaire, avec les deux auteurs.
5. Si d'autres messages se sont glissés entre les deux moitiés, la moitié d'Alice reste à sa place et renvoie à la fusion, affichée à la place de la réponse de Bob.

## Le vocabulaire

| mot | sens |
|---|---|
| **moitié** | un sticker qui entre dans une combinaison, dans le rôle `a` (celle qui ouvre) ou `b` (celle qui complète) |
| **complément** | la moitié de l'autre rôle, dans la même combinaison |
| **fusion** | le sticker entier que la réunion des deux moitiés affiche |
| **combinaison** | les trois ensemble : une moitié `a`, une moitié `b`, une fusion, sous une **clé** |
| **clé** | le nom de la combinaison : `calin` pour une combinaison Meeshy, `<pack>.<nom>` pour celle d'un créateur |

Les rôles `a` et `b` ne disent pas qui envoie en premier : n'importe laquelle des deux moitiés peut ouvrir. Ils disent quelle place chaque auteur prend dans la fusion.

## La règle d'appariement

Rien ne voyage de plus sur le fil. Chaque message porte déjà son sticker, et la table des combinaisons dit de chaque sticker dans quelles combinaisons il entre. L'appariement se **déduit** de la conversation, chez chaque client, par une seule loi.

Message par message, du plus ancien au plus récent :

- une moitié désigne **une** candidate : le message auquel elle répond si elle répond à quelque chose, sinon le message juste au-dessus d'elle ;
- la candidate la complète si les deux stickers partagent une combinaison, chacun dans un rôle, qu'ils viennent de **deux personnes**, et qu'aucune fusion n'a déjà pris la candidate ;
- si plusieurs combinaisons réunissent les deux mêmes stickers, la plus petite clé l'emporte ;
- sinon la moitié reste ouverte, et appelle ses compléments.

Quatre conséquences voulues :

- **La réponse dit l'intention.** Une moitié qui répond à autre chose ne fusionne pas avec sa voisine.
- **Une moitié ne fusionne qu'une fois.** Si deux personnes la complètent, la plus ancienne l'emporte.
- **Une fusion ne se défait pas.** La candidate d'une moitié est toujours plus ancienne qu'elle : un message ajouté ne change rien à ce qui est déjà réuni.
- **On ne se complète pas soi-même.** Il faut être deux.
- **Un message supprimé ou échu reste seul.** Il ne se réunit à rien, et ne compte plus comme le message d'avant.

### Une moitié protégée se réunit une fois ouverte

Règle du porteur (#22944, web #22946, iOS #22947), précisée par ses deux décisions du 2026-12-08 (#22952, #22953 ; web #22977, iOS #22976). La loi d'appariement ne lit pas les protections, mais **elle se joue par lecteur, sur les seules moitiés que ce lecteur a ouvertes**. Une moitié éphémère, floutée ou à vue unique qu'il n'a pas ouverte n'est pas une moitié pour lui.

- **La fusion ne paraît, pour un lecteur, qu'une fois les deux moitiés ouvertes par lui.** Avant, chaque moitié reste à sa place, sous sa protection, et rien ne s'absorbe.
- **Une moitié voilée ne prend pas son complément tant qu'elle n'est pas ouverte** (#22953). Pour qui n'a pas levé le voile, le complément reste une moitié seule : la feuille le propose à compléter, et une autre moitié peut le rejoindre. Lever le voile rejoue l'appariement.
- **Une moitié que le lecteur n'a pas ouverte ne fait rien proposer dans la feuille**, et ne cache pas la moitié ouverte qui la précède. Le fil et la feuille se tiennent exactement comme si le message voilé était un message ordinaire : rien ne laisse deviner qu'il est l'autre moitié d'un duo.
- **La fusion vit dans le message de celui qui complète, sous les protections de CE message.** Flouté, il montre la fusion sous son flou ; éphémère, la fusion part avec lui et la première moitié revient seule.

Conséquence assumée : **deux lecteurs de la même conversation peuvent lire deux fusions différentes.** Le chemin ordinaire y mène rarement, parce qu'une réponse à un message flouté est floutée à son tour (la contagion, #8557) : Alice envoie une moitié floutée, Bob lève le flou et la complète depuis la feuille, son complément part en réponse et arrive donc flouté. Carol, qui n'a rien levé, voit deux voiles, et sa feuille ne propose rien. Les lectures divergent dans trois cas :

- Carol lève le flou de Bob sans lever celui d'Alice. Le sticker de Bob est alors, pour elle, une moitié seule : la feuille le propose, et si elle le complète elle lit sa fusion avec Bob, quand Alice lit la sienne. Si Carol lève ensuite le flou d'Alice, elle lit la fusion d'Alice et de Bob, et son propre sticker redevient une moitié seule.
- Bob pose son complément juste dessous **sans répondre**, donc sans contagion : son sticker est en clair, et seul pour qui n'a pas levé le flou d'Alice.
- La moitié est à vue unique, qui ne se transmet pas à la réponse : son complément reste en clair, et seul pour tout le monde, puisqu'une vue unique ne se réunit pas.

Ce qui reste visible sans lever le voile : un complément part en réponse à sa moitié, donc sa citation désigne le message voilé. Et celui qui complète un sticker déjà pris chez les autres leur montre qu'il n'a pas levé le voile, puisque son sticker reste seul chez eux.

| la moitié | ouverte par ce lecteur |
|---|---|
| sans protection, ou éphémère encore vivante | oui |
| la sienne, hors vue unique | oui |
| floutée, elle ou une de ses pièces | dès qu'il a levé le flou une fois dans la session ; relancer l'application la remet sous son voile |
| à vue unique | jamais chez qui la reçoit : voir ci-dessous |
| supprimée, échue | jamais : elle ne s'apparie même pas |

**Une vue unique ne se réunit pas** (#22952). Tant qu'elle n'est pas ouverte, elle ne prend rien, comme toute moitié voilée. Une fois ouverte, elle est consommée : le serveur ne sert plus son contenu à ce lecteur, l'application ne le connaît plus, et il ne reste rien à réunir. Le web retire désormais le sticker au scellement, comme le reste du contenu. Dans iOS, la vue unique s'ouvre en plein écran et son contenu est retiré de l'appareil à la fermeture ; sa moitié n'entre jamais dans la loi, **son auteur compris**, à qui le fil ne la montre pas non plus à sa place. Sur le web, la règle porte sur celui qui la reçoit.

**Dans iOS, une moitié protégée garde sa ligne.** Deux moitiés voisines tiennent d'ordinaire sur une ligne : la plus ancienne quitte le fil. Une moitié protégée ne le quitte jamais, même une fois sa fusion formée, parce que sa ligne est la seule à tenir ce que sa protection demande : le flou qui revient, la flamme et son échéance, la capture d'écran noire ou déclarée, l'accusé de lecture qui fait partir une flamme-œil. Le fil montre alors la moitié à sa place et, sur la ligne de celui qui complète, le sticker entier, comme pour une moitié complétée de loin (`MessageRecord.keepsItsRowWhenFused`).

- **La ligne du sticker entier suit en tout le message qui complète**, capture d'écran comprise : c'est la règle « sous les protections de CE message », appliquée sans exception.
- **Sous le voile, la signature se tait.** « Alice + Bob » dit qui a envoyé quoi : elle ne paraît qu'avec le sticker.
- **Les flous levés se retiennent par compte**, le temps de la session : ce qu'un compte a levé n'ouvre rien à un autre compte sur le même appareil.
- **Une moitié sans protection, absorbée, est comptée comme vue** quand la ligne de sa fusion l'est : elle n'a plus de ligne pour le dire (`MessageListStickerFusions.seen`).

Une moitié restée seule est proposée à compléter pendant les **huit** messages qui la suivent. Au-delà, elle reste un sticker ordinaire.

## Une moitié, plusieurs combinaisons

Un sticker porte une moitié **par combinaison où il entre**. C'est ce qui ouvre le concept :

- **Compléter une moitié existante.** « Câlin, bras ouverts » peut être complété par sa moitié d'origine, et aussi par la moitié qu'un autre créateur a dessinée pour lui : un ours, un robot, un cactus. Chaque complément affiche **sa** fusion.
- **Réunir autrement des stickers déjà publiés.** Un créateur peut déclarer que deux stickers qui existent déjà, mis ensemble, affichent une fusion qu'il a dessinée.
- **Ouvrir et compléter.** Un même sticker peut ouvrir une combinaison et en compléter une autre.
- **Se combiner avec soi-même.** Un sticker peut tenir les deux rôles d'une combinaison : deux personnes envoient le même cœur, et le grand cœur apparaît.

Celui qui est invité à compléter une moitié se voit alors proposer tous les stickers qui la complètent, quel que soit le pack qui les a dessinés.

## Ce qu'un créateur déclare

Un pack déclare ses combinaisons à côté de ses stickers, dans le manifeste de sa proposition. Chacune nomme trois stickers **du pack** par leur clé :

```json
{
  "slug": "ours",
  "items": [
    { "key": "calin-a", "title": "Bras ouverts", "emoji": "🧸", "kind": "static", "asset": "calin-a.png" },
    { "key": "calin-b", "title": "J'arrive", "emoji": "🧸", "kind": "static", "asset": "calin-b.png" },
    { "key": "calin-entier", "title": "Câlin d'ours", "emoji": "🧸", "kind": "cinematic", "asset": "calin-entier.png", "film": "calin-entier.json" }
  ],
  "combinations": [
    { "key": "calin", "a": "calin-a", "b": "calin-b", "fusion": "calin-entier" }
  ]
}
```

- `key` est le nom de la combinaison **dans le pack**. Elle est publiée sous `<nom du pack>.<key>` (ici `ours.calin`) : aucun créateur ne peut prendre la clé d'un autre, et il n'a pas à y penser.
- `a`, `b` et `fusion` sont des clés de stickers du pack. Ils sont publiés par leur identifiant de message, `pack.<nom du pack>.<clé>`.
- `fusion` est **toujours** un sticker du pack qui déclare : le créateur propose le résultat. Ce ne peut pas être un Instant, puisque personne ne l'envoie et que personne n'écrirait donc son texte.
- Un pack déclare au plus 40 combinaisons.

C'est l'état livré par #22861 : un pack réunit **ses** stickers. Nommer dans `a` ou `b` un sticker déjà publié par quelqu'un d'autre (une moitié Meeshy, la moitié d'un autre créateur) est le lot #22874 ; il attend la décision sur le consentement du premier créateur (#22876). La grammaire le prévoit : une clé de sticker ne contient pas de point, un identifiant publié en contient.

La table des combinaisons est **publique**, comme le catalogue. Celui qui LIT une fusion n'a pas besoin de posséder le pack qui la propose : il voit le résultat. Seul celui qui ENVOIE la moitié d'un créateur doit la posséder. Les combinaisons du catalogue Meeshy sont publiées dans un fichier (`combinations.json`) ; celles des packs de créateurs **publiés** sont servies par la passerelle à tout compte inscrit, `GET /api/v1/sticker-combinations`, dans l'ordre de publication des packs, chacune avec le sticker entier qu'elle affiche (son image, et son film s'il en a un). Un pack en attente ou refusé n'y entre pas. Une combinaison publiée arrive chez un lecteur en six minutes au plus : la passerelle relit ses packs une fois par minute, et un client garde la table cinq minutes avant de la revalider par son empreinte (`ETag`). Un participant anonyme ne lit pas cette table : il voit les deux moitiés, comme un ancien client.

Le dépôt de combinaisons par un créateur reste **fermé** tant que la relecture d'un pack ne les montre pas au modérateur (#22935) : approuver un pack publierait une réunion que personne n'a regardée. Le régime est celui du dépôt de films, décrit dans `docs/product/stickers-format-createurs.md`.

Le créateur n'écrit pas ce manifeste à la main. Dans l'éditeur de pack de la boutique (web, « Proposer un pack »), la section « Stickers à deux » ajoute une combinaison et lui fait choisir la première moitié, la seconde et le résultat parmi les stickers qu'il vient de déposer ; l'outil montre « A + B = résultat » par leurs images, nomme la combinaison lui-même, et dit chaque refus du tableau ci-dessous sur la combinaison en cause, avant l'envoi. La section n'apparaît que là où le dépôt de combinaisons est ouvert. Détail : `docs/product/stickers-format-createurs.md`, § « L'outil de dépôt ».

### Ce qui est refusé, et pourquoi

| refus | raison |
|---|---|
| une clé déjà prise | une clé ne désigne qu'une combinaison |
| deux stickers déjà réunis, dans un sens ou dans l'autre | deux stickers n'ont qu'une fusion, sinon deux lecteurs pourraient voir deux résultats |
| une fusion qui serait l'une de ses moitiés | la réunion doit afficher autre chose que ce qu'on a envoyé |
| une clé ou un identifiant mal formés | la table se lit par des machines |
| un rôle qui ne nomme aucun sticker du pack | une combinaison incomplète ne fusionnerait jamais |
| une fusion Instant | personne n'envoie la fusion, donc personne n'écrirait son texte |

La première combinaison publiée l'emporte. Ces refus sont rendus au créateur au dépôt, avec leur raison et l'endroit du manifeste qui les porte (`combinations.0.b`), jamais découverts en conversation. C'est le même validateur dans l'outil de dépôt et dans la passerelle (`validateStickerPackManifest`), et il juge par la table que lisent les clients.

## La taille en conversation

La taille d'un sticker n'est plus une constante : elle dépend du sticker.

| gabarit | taille | pour quoi |
|---|---|---|
| petit | 0,75 × l'unité | un sticker de quelques lettres, un pictogramme |
| moyen | l'unité (200 pt aujourd'hui) | le sticker ordinaire, valeur par défaut |
| grand | 1,2 × l'unité | une scène, un Instant riche |
| **fusion** | 1,4 × l'unité | deux moitiés réunies : le sticker le plus grand de la conversation |

Le gabarit est déclaré par le sticker (le créateur le choisit) et vaut « moyen » quand rien n'est dit. La fusion prend toujours la taille la plus grande : elle tient la place de deux messages, et c'est le moment que le concept met en scène. Toutes les tailles restent bornées par la largeur de la conversation. Ces rapports sont une proposition, à recaler à l'œil sur appareil dans #22875.

## La feuille de stickers

- Les stickers se touchent : **aucun espace** entre les cases.
- **Aucun fond**, aucun cadre derrière un sticker : le dessin est posé sur la feuille.
- Les cases sont **plus grandes** : elles prennent toute la largeur de leur colonne. Sur un téléphone, la feuille tient **trois stickers par rangée** ; sur un écran plus large, elle gagne une colonne dès qu'une case dépasserait 140 points, pour montrer plus de stickers plutôt que des stickers géants.
- La règle de la grille est une seule fonction par client (iOS : `StickerSheetGrid`, `packages/MeeshySDK/Sources/MeeshyUI/Story/StickerSheetGrid.swift`) : toutes les familles de la feuille la lisent, donc aucune ne garde sa propre taille de case.
- Quand une moitié attend dans la conversation, les stickers qui la complètent ouvrent la feuille, avant tout le reste.
- Une moitié se reconnaît à un signe discret sur sa case, qui dit qu'elle se joue à deux.

### La page du catalogue (iOS, #22810)

Le catalogue a sa page dans la feuille, « Meeshy ». De haut en bas :

1. la **recherche** : un mot ou une humeur, dans la langue du lecteur. Elle traverse toutes les séries, et trouve aussi les Mee et les Meo qui répondent au mot (#22958) : on cherche un sens, pas une page. Un Mee trouvé là se redessine par le moteur Mee et part comme depuis son onglet ; hors recherche, la page ne les liste pas, ils ont leur onglet. Rien ne part au serveur : l'index se bâtit sur l'appareil, que la conversation soit chiffrée ou non ;
2. **« Pour compléter »** : les stickers qui complètent la moitié la plus récente qu'une autre personne a laissée ouverte, dans l'ordre de la table des combinaisons. Quand cette section existe, la feuille s'ouvre sur cette page ;
3. **« Pour votre message »** : ce que le message en cours d'écriture appelle, huit stickers au plus ;
4. les **séries** et les **humeurs**, en puces, puis les stickers de la série choisie.

Ce que la page règle :

- Le complément choisi part **en réponse** à la moitié qu'il complète, sans autre geste. Une réponse que l'auteur a déjà posée garde la main, et la loi du menu décide comme pour tout geste de réponse.
- Ce qu'un sticker complète se lit **au moment où il part**, dans son descripteur, pas sur la page où il a été pris (#23048) : la règle est la même pour la page « Meeshy », l'onglet d'un pack de créateur, les Récents et les Favoris du panneau. L'invitation est celle de cet instant : si la moitié a été réunie pendant que la feuille était ouverte, le sticker part sans réponse (#23007).
- La ligne qui porte le sticker entier **ne cite pas** la moitié qu'elle a absorbée : la citation mènerait à la ligne elle-même. Une moitié complétée de loin garde sa citation.
- Le **sticker entier** d'un duo ne se choisit pas : il n'existe que par la réunion de ses deux moitiés.
- Un sticker n'est offert que s'il a son **film** : la case le joue, et l'image qui part est l'image de repos de ce film. Sous « Réduire les animations », la case montre cette image.
- Les sources : `StickerCatalogueSource`, `StickerCatalogueListing` et `StickerComplementInvitation` (`apps/ios/Meeshy/Features/Main/Components/StickerCatalogueSource.swift`), `StickerComplementReply` (`StickerCataloguePick.swift`).

### Les packs de créateurs dans iOS (#22861, #22862)

iOS lit les deux tables de combinaisons et les réunit en une : celle du catalogue Meeshy d'abord, puis celle des packs publiés, que la passerelle sert aux comptes inscrits. À clé ou à paire égale, la combinaison du catalogue tient. Les deux se gardent sur l'appareil : une conversation s'ouvre avec ses fusions déjà en place, et la table relue arrive ensuite.

- **La fusion d'un créateur se montre sans posséder son pack.** La table apporte le sticker entier avec la combinaison (`fusionItem`) : son image, et son film s'il en a un. La ligne dessine l'image tout de suite, puis le film la remplace. Une combinaison servie sans son sticker entier n'est pas jouée : les deux moitiés restent deux stickers, comme chez un client plus ancien.
- **Un sticker de pack joue son film**, dans la feuille comme dans le fil. Le film est nommé par l'empreinte de ses octets : iOS le télécharge une fois, vérifie l'empreinte entière, et le garde. Un film altéré ne se joue pas ; le sticker reste son image. Seul le film d'un pack **publié** se lit (`GET /api/v1/pack-assets/<empreinte>.lottie`). Sous « Réduire les animations », l'image reste.
- **La feuille s'ouvre où attend le complément.** Si un sticker du catalogue complète la moitié ouverte, la page « Meeshy » passe devant. Sinon, la feuille s'ouvre sur le premier pack installé qui porte un complément, et ce pack présente ses compléments en premier. Leur case porte le signe des stickers à deux, le même que sur la page « Meeshy » (`StickerPairSign`), et le lecteur d'écran dit « Complète le sticker reçu ».
- **Le complément d'un pack part en réponse à sa moitié** (#23048), comme celui du catalogue : la réunion tient même si d'autres messages se sont glissés entre les deux.
- **Le complément attend dans un pack qu'on n'a pas** (#23049). Quand ni la page « Meeshy » ni un pack installé ne propose le complément, la feuille le dit en une ligne, en bas : le signe des stickers à deux, « Son complément est dans le pack « Nom » », et « Voir le pack ». Un toucher ouvre la fiche de ce pack au-dessus de la feuille, sans quitter la conversation (#23105) : c'est la fiche de la Boutique de la feuille (`stickerPackShowcase`), « Installer » s'y fait en un geste, et la fiche refermée, la feuille est sur ce pack, compléments en premier, tant qu'on n'a pas choisi un autre onglet entre-temps. Un pack que la Boutique n'a pas encore lu, ou qu'elle ne liste pas, garde l'ancien chemin : la vitrine, comme « Voir le pack » sur la fiche d'un sticker reçu. La ligne ne paraît que là où la feuille mène à la vitrine (la conversation), et pas avant que les packs installés soient connus : elle ne dit jamais « vous ne l'avez pas » sans le savoir. Le nom vient de la Boutique, cache d'abord ; sans nom connu, la ligne dit « un pack que vous n'avez pas ».
- Ce qui manque encore : la table des créateurs se relit en entier toutes les six heures (#23050).
- Les sources : `StickerCombinationCenter` (`apps/ios/Meeshy/Features/Main/Services/`), `StickerCombinationStore.creators`, `StickerPackFilmStore` et `StickerFilmSources` (`packages/MeeshySDK/Sources/MeeshySDK/Stickers/`), `StickerPackFilmView` (`packages/MeeshySDK/Sources/MeeshyUI/Story/`).

### Garder un sticker reçu (iOS, #23113)

Un sticker reçu se garde de deux façons : en favori (son identité : emoji, gabarit du catalogue, Mee) ou dans « Mes stickers » (son image, pour ce qu'on ne possède pas). **Les deux suivent la loi de sortie du message qui le porte.** Un sticker flouté, à flamme (à durée ou après lecture) ou à vue unique ne se garde pas : ni par le menu du message, ni par sa fiche. Le favori est refusé lui aussi, bien qu'il ne garde que l'identité du sticker : une flamme ne laisse rien derrière elle. Cette lecture est une décision de la session, à infirmer par le porteur (`apps/ios/decisions/2026-12-09-garder-un-sticker-suit-la-loi-de-sortie-de-son-message.md`).

La fiche d'un sticker ne s'ouvre ni sous un voile ni depuis l'aperçu d'appui long, au toucher comme par VoiceOver. Ouverte sur un flou levé, elle se referme quand le flou revient, et son aperçu sort noir d'une capture quand la bulle sort noire. « Voir le pack » reste offert : il ne garde rien.

## L'animation

- La fusion est un film à deux temps : une **entrée**, jouée une fois, où les deux moitiés se rejoignent, puis une **boucle**.
- La moitié complétée par le message juste en dessous disparaît dans la fusion. Complétée plus loin, elle reste et renvoie à la fusion.
- La légende de la fusion n'est pas dans le dessin : chaque client l'écrit dans la langue du lecteur.
- Avec « Réduire les animations », la fusion s'affiche à son image de repos, sans entrée ni boucle.
- Un lecteur d'écran lit la fusion comme un seul message : son titre, puis ses deux auteurs.
- Tant que le film de la fusion n'est pas sur l'appareil, le client montre les deux moitiés côte à côte, à la taille de la fusion : rien ne saute quand le film arrive.
- La fusion est signée de ses deux auteurs, dans l'ordre des rôles : « Alice + Bob ». Le lecteur s'y lit « Vous ».

## Les anciens clients

Un client qui ne connaît pas les stickers à deux voit deux stickers qui se répondent. Rien ne casse, rien ne manque : chaque moitié est un sticker complet. C'est pour cela que l'appariement se déduit et ne s'écrit pas dans le message.

## Ce qui reste à décider

Ces points sont des décisions de produit, portées par l'issue #22876, qui fait foi.

- **Le consentement du premier créateur.** Compléter la moitié d'un autre, c'est dessiner avec son personnage. Faut-il que chaque pack dise si ses moitiés sont ouvertes aux autres créateurs, et quelle est la valeur par défaut ?
- **Le partage des revenus** quand la fusion d'un créateur s'appuie sur la moitié d'un autre.
- **La modération** d'une fusion : elle engage l'image du sticker qu'elle complète.

## Les sources de vérité

| quoi | où |
|---|---|
| la loi d'appariement | `packages/shared/utils/sticker-pairing.ts`, miroir `packages/MeeshySDK/Sources/MeeshySDK/Models/StickerPairing.swift` |
| les vecteurs que les deux lois rejouent | `packages/shared/fixtures/sticker-pairing/sticker-pairing.vectors.json` |
| la table des combinaisons | `packages/shared/utils/sticker-combinations.ts`, miroir `packages/MeeshySDK/Sources/MeeshySDK/Models/StickerCombinations.swift` |
| la table publiée aux clients qui LISENT une conversation | `apps/web/public/stickers/catalogue/combinations.json`, tirée de `core.json` par `apps/web/scripts/catalogue-combinations.ts` et gardée par son témoin |
| les combinaisons du catalogue Meeshy | les entrées `u: { key, role }` de `apps/web/public/stickers/catalogue/core.json` |
| les combinaisons d'un pack de créateur | le champ `combinations` du manifeste (`packages/shared/types/sticker-pack.ts` : `validateStickerPackManifest`, `publishedStickerPackCombinations`), gardé sur `StickerPack.combinations` |
| la table des packs publiés, servie aux lecteurs | `GET /api/v1/sticker-combinations` (`services/gateway/src/routes/sticker-combinations.ts`, `services/gateway/src/services/packs/stickerPackCombinations.ts`) |
| la taille en conversation | `packages/shared/utils/sticker-size.ts`, miroir `packages/MeeshySDK/Sources/MeeshySDK/Models/StickerSize.swift` |
| ce que le fil iOS pose | `apps/ios/Meeshy/Features/Main/Views/StickerFusionPlacement.swift` |
| ce qu'iOS lit des packs de créateurs | `StickerCombinationStore.creators`, `StickerPackFilmStore` (`packages/MeeshySDK/Sources/MeeshySDK/Stickers/`), `StickerCombinationCenter` (`apps/ios/Meeshy/Features/Main/Services/`) |
| les films, dont ceux des fusions | `apps/web/public/stickers/catalogue/films/`, index `films.json` |
