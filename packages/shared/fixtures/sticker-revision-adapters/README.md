# Les lois de sens nourries par les manifestes de pack (#23141, #23144)

Ces vecteurs sont ÉCRITS À LA MAIN d'après les règles ci-dessous, jamais obtenus en exécutant le code TS.
`__tests__/sticker-revision-adapters.vectors.test.ts` les rejoue ; `MeeshySDK` (I1) et `apps/android` (A1) les
rejoueront à l'identique.

## Ce que nourrissent les adaptateurs

Les quatre lois de sens restent inchangées, à l'octet comme leurs vecteurs. Les adaptateurs
(`utils/sticker-revision-adapters.ts`) leur donnent ce qu'elles lisent déjà :

| Loi | Ce qu'elle lit | Ce que l'adaptateur lui donne |
|---|---|---|
| Recherche et suggestion (`utils/sticker-search.ts`) | un cœur et un document par langue | `stickerCatalogueOfRevisions(versions, lexiques)` |
| Moment (`utils/sticker-moment.ts`) | des entrées et leur `q` | les entrées du même cœur |
| Combinaisons (`utils/sticker-combinations.ts`) | des combinaisons nommées par identités | `stickerCombinationsOfRevisions(versions)` : ce qui se combine aujourd'hui |
| Appariement (`utils/sticker-pairing.ts`) | les moitiés de chaque message | `stickerHalvesOfRef(versions, référence)` ; la fusion annoncée s'affiche par `stickerFusionRefOf(versions, référence, clé)` |

Une version est un manifeste lu par `readStickerPackRevision` (`fixtures/sticker-pack-revision/`). Les
vecteurs nomment leurs manifestes ; chaque manifeste passe d'abord ce juge.

## Les règles

1. **Une version par pack.** Parmi les versions d'un même pack, seule reste la plus haute ; à version égale,
   la première. Celle qui reste garde sa place, les autres disparaissent (`currentStickerPackRevisions`).
   Le catalogue (règles 3 à 5) et ce qui se combine aujourd'hui (règle 6) l'appliquent d'eux-mêmes ; un
   message déjà envoyé, non : il se lit dans la version qu'il cite (règle 7).
2. **L'identité d'un item est celle de sa référence**, `stickerRefIdentity` : `<pack>/<clé>`. La référence
   d'un item est `{ kind: 'pack', pack, rev, key, alt }`, sans variante ni texte de zone
   (`stickerRefOfItem`). La version n'entre pas dans l'identité.
3. **L'entrée d'un item**, dans l'ordre des versions puis des items :
   - `id` : son identité ; `f` : le slug du pack ; `t` : son titre français ; `e` : son `alt` ;
   - `k` : ses mots-clés français, `[]` s'il n'en a pas ;
   - `q` : son moment, absent s'il n'en a pas ;
   - `m` : son humeur. Un item sans humeur reçoit son identité : une humeur à lui seul, qu'aucun mot ne
     trahit, ni du lexique ni de la preuve (une humeur portée par un seul sticker n'atteint jamais 40 % de
     trois) ;
   - `c` : sa catégorie (règle 4) ;
   - `u` : la première combinaison du manifeste où l'item tient un rôle, `{ key: '<pack>.<clé>', role }`,
     le rôle lu dans l'ordre `a`, `b`, `fusion`. Un item qui ne tient aucun rôle n'a pas de `u` : il ne se
     combine pas (#23160 : Mee & Meo est un sticker normal). `u` dit qu'un item se combine ; la table se
     construit depuis le manifeste (règle 6), jamais depuis `u` ;
   - `r` : `svg`. Le moteur de rendu se lit dans l'actif ; la loi de recherche ne lit pas `r` ;
   - ni `d`, ni `s`, ni `w` : un manifeste ne les porte pas.
4. **La catégorie d'un item** (#23211). Elle appartient à son ÉDITEUR, que ses packs partagent :
   - l'éditeur `meeshy` écrit la clé nue : ce sont les catégories du catalogue d'aujourd'hui, donc les
     mêmes suggestions et la même fiche ;
   - un autre éditeur l'écrit `<éditeur>/<clé>` : aucun éditeur ne touche la catégorie d'un autre, même de
     même clé et de mêmes libellés ;
   - les packs d'un même éditeur qui donnent à une catégorie les MÊMES libellés la partagent. Deux libellés
     sont les mêmes quand ils S'AFFICHENT pareil dans chacune des sept langues, un libellé absent se lisant
     en français. Ils se comparent unité UTF-16 par unité UTF-16, sans normalisation Unicode, puisque le juge
     garde un texte tel quel : en Swift, on compare `.utf16`, jamais `==`, qui tient « ê » et « e + ◌̂ »
     pour égaux ;
   - si tous la libellent pareil, elle garde son nom. Sinon, chaque façon de la libeller forme un groupe,
     nommé `<catégorie>#<pack>`, où `<pack>` est le plus petit slug du groupe dans l'ordre des unités
     UTF-16. Un pack ne renomme jamais la catégorie d'un autre, et deux packs qui la libellent pareil la
     partagent encore. Seules comptent les déclarations qu'un item du pack nomme ;
   - un item sans catégorie compte dans celle de son pack, `#<pack>`, libellée du nom du pack.

   Ni `/` ni `#` n'entrent dans un slug ou une clé : deux catégories distinctes ne s'écrivent jamais pareil.
   Aucun nom ne dépend de l'ordre des versions. Un nom de catégorie se recalcule à chaque index : il ne se
   garde nulle part.
5. **Les documents de langue**, un par lexique, dans l'ordre des lexiques :
   - `lang` et `moods` : ceux du lexique, tels quels. Les libellés et les mots des 29 humeurs ne sont dans
     aucun manifeste ;
   - `categories` : le libellé de chaque catégorie qu'une entrée porte, dans la langue, sinon en français ;
   - `packs` : le nom et la description de chaque pack, dans la langue, sinon en français ;
   - `titles` : vide en français ; dans une autre langue, le titre de chaque item qui en a un ;
   - `keywords` : vide. La loi ne lit les mots-clés d'une autre langue que par un lexique partagé, indexé par
     mot-clé français ; rebâti des manifestes, il prêterait à un item les mots d'un autre, ou les lui
     retirerait. Les mots-clés des autres langues attendent la loi de #23236 ;
   - chaque table est SANS PROTOTYPE : `constructor` est une clé de catégorie, une clé d'item et un mot-clé
     valides, et la loi les cherche par `table[clé] ?? repli`.

   Le cœur : `{ version: 1, count, moods, stickers }`, où `moods` sont les humeurs que portent les entrées,
   dans l'ordre de `STICKER_MOODS`.
6. **Ce qui se combine aujourd'hui** : les combinaisons de la version courante de chaque pack (règle 1), dans
   l'ordre des versions puis du manifeste, `{ key: '<pack>.<clé>', a, b, fusion }`, chaque item nommé par son
   identité. Elles passent la table (`stickerCombinationTable`) sans refus : le juge du manifeste a déjà écarté
   ce qu'elle refuserait, et deux packs n'ont ni clé ni identité communes. Cette table dit ce qu'on peut
   ENVOYER ; elle ne dit pas ce qu'un message déjà envoyé porte (règle 7).
7. **Les moitiés d'un message se lisent dans la version qu'il CITE**, jamais dans la plus récente : la table
   de cette seule version (règle 6, appliquée à elle), puis `stickerHalvesOf` sur l'identité de sa référence.
   - La version citée est la première, parmi celles qu'on a, qui porte le pack et la version de la référence.
   - Une version qu'on n'a pas, une fusion, un item qui ne se combine pas, un emoji, un sticker de
     bibliothèque et un média KLIPY n'ont aucune moitié. Un message dont la version manque s'affiche seul
     jusqu'à ce que son manifeste arrive.
   - Une nouvelle version qui retire une combinaison ne réécrit donc pas une conversation, et deux clients qui
     n'ont pas installé les mêmes versions la rendent pareil. Les clés `<pack>.<clé>` sont communes à toutes
     les versions d'un pack : deux messages qui citent deux versions se complètent quand chacune déclare la
     combinaison.
   - Une clé publiée désigne donc pour toujours les MÊMES moitiés : une version qui la recâblerait vers
     d'autres items ferait fusionner deux messages en une paire qu'aucune version ne déclare. C'est à la
     publication de le refuser, pas à l'adaptateur : #23252 l'y ajoute.
   - Ces clés sont celles de la table des packs de créateurs d'aujourd'hui (`publishedStickerPackCombinations`),
     exprès : un pack migré garde ses combinaisons. Une table héritée et une table de version ne se fusionnent
     jamais en une seule `stickerCombinationTable` ; un message hérité tire ses moitiés de la table héritée.
   - **La fusion** qu'annonce la loi s'affiche sur le message qui complète : c'est l'item fusion de la
     version que CE message cite (`stickerFusionRefOf`), sa référence `{ kind: 'pack', pack, rev, key, alt }`.
     `null` si cette version manque ou ne déclare pas la combinaison.

## Ce que la loi de recherche ne sait pas encore dire (#23236)

La loi lit ses entrées dans la forme du catalogue d'hier. Quatre pertes sont donc assumées, et écrites dans
les vecteurs pour que les trois plateformes les partagent. #23236 les solde AVANT que la recherche d'un
client se branche sur les manifestes :
- les mots-clés des langues autres que le français ne se cherchent pas, et la fiche de ces langues n'en
  montre aucun (`search` : « cat » ne trouve pas le chat) ;
- la fiche d'un item sans humeur rend son identité en guise d'humeur et de libellé ;
- `f` et `m` sortent des types fermés du catalogue (vingt packs, 29 humeurs) : le code TS passe par deux
  transtypages, justifiés là où il les fait ;
- la preuve d'humeur compte tous les items de l'index : trois items d'un pack de tiers qui partagent un
  mot-clé et une humeur font « trahir » cette humeur à ce mot, pour les stickers de tous les packs.

D'ici là, deux règles pour qui consomme ces entrées :
- une humeur qui contient `/` n'est pas une humeur : une fiche ne l'affiche pas, ni son libellé ;
- une entrée de l'adaptateur n'est PAS une entrée du catalogue d'hier : son `id` est une identité
  `<pack>/<clé>`, jamais `<dossier>.<nom>`. Elle ne passe jamais par les fonctions du catalogue
  (`stickerCatalogueTemplateId`, `stickerCombinationsOfCatalogue`, `catalogueMessageSticker` du web) : un
  message cite une référence (`stickerRefOfItem`), une combinaison se lit dans le manifeste (règles 6 et 7).

## Le format

- `lexicons` : par langue, les 29 humeurs `{ label, words }` d'un document de langue.
- `manifests` : des manifestes valides, par nom. Un cas cite un manifeste par son nom, ou par
  `{ manifest, rev, combinations? }` : une copie dont changent la version et, si elles sont données, les
  combinaisons. La copie passe le juge comme l'original.
- `refs` : `{ manifest, item, expected, identity }` : la référence de l'item et son identité.
- `current` : `{ manifests, expected }` : les versions qui restent, écrites `<pack>@<rev>`.
- `catalogue` : `{ manifests, lexicons, expected: { core, docs } }`. Un document attendu omet `moods`, qui
  est celui du lexique.
- `ids` : `{ manifests, expected }` : les identités des entrées, dans l'ordre.
- `categories` : `{ manifests, lexicons, expected: { of, labels } }` : la catégorie de chaque entrée, et la
  table `categories` de chaque document.
- `combinations` : `{ manifests, expected }`.
- `halves` et `pairing` : les versions qu'on a (`manifests`), puis des cas ; les moitiés suivent la règle 7.
  Un message de `pairing` porte une référence, ou `null` pour un message sans sticker. `fusions`, facultatif,
  donne pour chaque message que la loi rend en `fusion` la référence du sticker entier qu'il affiche ; absent,
  aucun message ne fusionne.
- `fusion` : les versions qu'on a, puis `{ ref, key, expected }` : la référence que rend
  `stickerFusionRefOf(versions, ref, key)`, ou `null`.
- `moment` : les entrées tirées de `manifests`, puis `{ reading, expected }` : les identités que
  `stickerMomentNow` rend.
- `search` : des groupes `{ manifests, lexicons, cases }`. Un cas fait `suggest` (avec `packs` si présent),
  `search` (les identités rendues), ou `semantics` (`{ id, lang }` → la fiche de `stickerSemanticsIn`).
