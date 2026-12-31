## 2026-12-30 : La recherche ouvre les messages chiffrés au repos en mémoire, et ne range rien (#14367, #26229)

**Statut** : Accepté

**Contexte** : un message `server` ou `hybrid` range `content: ''`, son texte et ses traductions chiffrés. La base ne sait pas y chercher un mot. Sans chiffrement de bout en bout, toutes les fonctions du serveur existent (#9224), la recherche comprise.

**Décision** :
1. La passerelle ouvre ces messages comme elle les ouvre pour les servir (`serverAtRest.ts`, un seul déchiffreur), compare en mémoire, et oublie. Ni le clair, ni un index qui en dérive (mots, empreintes, n-grammes) ne se range : une copie de la base ne doit pas répondre à « ce mot a-t-il été écrit ? ».
2. Le balayage (`atRestSearch.ts`) va du plus récent au plus ancien, et ouvre au plus 2 000 messages par requête. Il désigne d'abord les messages (identifiant et date), puis lit et ouvre leur texte 250 à la fois, le lot suivant se lisant pendant que le courant s'ouvre : une recherche ne garde jamais plus de deux lots en mémoire (#26911). Arrêté avant la fin, il rend `hasMore: true` et un curseur à l'endroit exact où il s'est arrêté ; la page ne contient rien de plus ancien.
   **Une page vide ne s'arrête pas là** : les clients livrés affichent « aucun résultat » sans demander la suite. Tant que rien ne répond, en clair ou au repos, le balayage continue jusqu'à 10 000 messages, 20 fois par minute et par compte (`at-rest-search-allowance.ts`). Ce droit épuisé ne refuse rien : la recherche s'arrête à 2 000 et dit qu'il reste à chercher.
3. Il ne décide d'aucun droit. Il n'ouvre que la portée du lecteur (membre, plancher d'historique, masquage personnel), et ce qui répond est relu par la requête gardée de l'appelant, puis passe la loi de sortie, celle des réponses mortes et celle des avis de capture.
   **La loi de sortie passe avant le COMPTE**, au repos comme en clair (`searchVisibleRows.ts`) : un message à vue unique ou éphémère qui porte le mot ne remplit pas la page. Compté puis retiré, il faisait dépendre `hasMore` de son texte, qu'un membre pouvait alors deviner de proche en proche.
   **Elle passe d'abord en BASE** (`onlyDiscoverable`, `searchExitLaw.ts`) : écarté seulement après lecture, un message protégé qui porte le mot coûtait une lecture de plus, et la durée de la réponse le disait (505 ms contre 1 014 ms sur 40 000 messages). Vaut aussi pour `view=media` quand un mot est donné. Limite connue : Prisma ne compare pas des bits, donc une flamme sans durée qui combine plusieurs effets d'apparence n'est écartée qu'après lecture. Levé pour la recherche par #26911 (point 8).
   **L'index `view=media` cherché par un mot n'a pas de lecture après laquelle écarter** : il compte et pagine en base. Il relève donc d'abord, sans regarder le mot, les valeurs de bits que la liste n'énumère pas dans cette conversation (`vanishingFlagsUnlisted`, #26907), et les écarte de la page, du total et des messages ouverts.
   **Une réponse morte se retire avant le compte, elle aussi** (`aliveForReader`, #26907) : retirée après, elle prenait la place d'un résultat plus ancien, que la page déclarait inexistant. Elle ne se reconnaît pas en base (la chaîne citée se lit), donc une page en lit au plus 1 000 lignes ordinaires par moitié ; au-delà elle dit où elle s'arrête. Les lignes protégées n'entrent pas dans ce nombre, qui ne dit donc rien d'elles.
4. Une conversation `e2ee` ne se cherche jamais, ses anciens messages au repos compris.
5. Une ligne qu'aucune clé n'ouvre est ignorée. Le journal n'en dit que le nombre et la conversation, jamais le mot cherché ni un texte.
6. **Une page vide dit « rien », ou « il en reste »** (#26907). La recherche globale lit les traductions et les transcriptions en clair hors de la base, par lots : 200 puis 800 messages de chaque sorte, le coût d'une recherche ordinaire. Si RIEN n'a répondu, et avec le même droit que le long balayage (un seul débit par requête), elle continue par lots de 1 000. **La borne : 10 000 messages traduits, 10 000 transcrits, 10 000 chiffrés au repos.** Une première page vide avec `hasMore: true` veut dire que la première de ces bornes est atteinte ; la suite se demande avec le curseur. Le contrat des clients : une page vide qui a une suite la demande d'elle-même, huit fois au plus, puis laisse le geste à la personne. Le fil n'a pas cette borne pour les traductions en clair, que la base cherche elle-même.
7. Trois surfaces : la recherche globale, celle d'un fil (ses deux adresses), et l'index `view=media` quand la demande porte sur le texte (`q`, `link`, `conversation`).

8. **La base désigne en langage MongoDB, Prisma relit et décide** (#26911). Prisma enferme un `where` dans une expression : MongoDB passait plus de temps à choisir un plan qu'à lire, et `attachments: { some }` joignait les pièces de chaque message lisible avant toute limite.
   - Une lecture native ne rend que de quoi DÉSIGNER des messages. Ce qui part au lecteur vient toujours d'une relecture par Prisma sous le `where` d'origine, puis de la loi de sortie et de celle des réponses mortes.
   - Aucun droit n'est réécrit : `nativeFilterOf` (`nativeMessageFilter.ts`) TRADUIT le `where` composé par l'appelant (membre, plancher, masquage, curseur, loi de sortie). Une forme qu'il ne connaît pas rend `null` : le balayage garde Prisma (l'index des médias), une recherche de texte lève. Une clause n'est jamais perdue en silence.
   - La loi de sortie y est complète, bits compris (`discoverableBits`). Un flouté n'y est pas désigné pour un client qui ne sait pas le voiler.
   - Le nom d'une pièce et les transcriptions partent des messages du lecteur (`carriedBy`, une jointure par mois). Les traductions en clair se comparent en base.
   - Les bornes du point 6 ne changent pas. La passerelle rend la main entre deux tranches de 250 messages ouverts.

**Mesure de #26911** (données du staging, sans HTTP, médiane) : recherche globale d'un mot absent, 1 437 → 265 ms ; dans un fil, 558 → 173 ms. Banc et détail : `.amsf/benchmarks/gateway-recherche-messages.md`. Les mesures qui suivent datent d'avant.

**Mesure** (MongoDB 8.0.4 réel, trois traductions par message, mot absent, médiane, poste chargé) : 200 messages, 21 ms ; 1 000 messages, 95 ms dans un fil et 122 ms en recherche globale ; au plafond, 249 ms et 260 ms. L'index des liens, qui n'ouvre pas les traductions : 121 ms au plafond. Le pire cas, un mot porté par tous les messages de l'index avec le total demandé, prend 357 ms au plafond.

Le long balayage d'une page vide coûte jusqu'à cinq fois le plafond ordinaire ; il ne se paie que là où la réponse serait vide.

Le tour de page de #26907 (MongoDB 8.0.15 réel, 12 000 messages à trois traductions, médiane de 11, poste très chargé, donc à ±50 %) : un mot fréquent, dans le texte ou dans une traduction, garde sa durée (environ 100 ms avant comme après). Un mot absent prend environ 1,1 s pour 10 000 messages traduits, contre 0,4 à 0,6 s pour 1 000 auparavant.

**Limites acceptées (#26907)** :
- *Une flamme sans durée à plusieurs effets d'apparence*, cherchée dans l'index des médias, passe par un relevé préalable ; ailleurs, elle est écartée en base depuis #26911. Aucun client ne produit ces bits (une flamme part toujours avec une durée ou l'échéance de rétention). L'énumération complète compte 14 336 valeurs, et une liste de 2 047 ajoute déjà 40 ms ou plus à chaque lecture ; jusqu'à deux effets (784 valeurs), une page passe de 2,5 à 7,6 ms. Le relevé préalable de l'index des médias, 20 ms pour 40 000 messages, ne se paie que là où il corrige une réponse.
- *Le total de `view=media` sans mot* peut compter une flamme déjà échue pour ce lecteur, comme celui de la chronologie : l'échéance vit par lecteur dans `MessageStatusEntry`, sans relation que `count` sache joindre. Il n'y a pas de mot à deviner, la page ne sert pas le contenu, et la suite se lit dans `cursorPagination`.
- *La portée native et celle de Prisma* ne diffèrent que sur un `null` ÉCRIT dans `translations` : Prisma le garde, la lecture native l'écarte. Il n'y a rien à y chercher.
- *Le temps croît avec l'historique* : un mot absent coûte la lecture de tout ce que la borne permet. Sur un historique plus long que celui du staging, une page vide peut dépasser 300 ms.
- *Les messages porteurs d'une pièce transcrite, ou dont une pièce porte le mot dans son nom*, sont désignés tous ensemble : leurs identifiants voyagent dans la requête suivante. MongoDB borne une requête à 16 Mo, soit plusieurs centaines de milliers de messages pour un même lecteur.
- *Une pièce protégée sur un message ordinaire* échappe à la base. Aucun chemin n'en crée : `associateAttachmentsToMessage`, seul à écrire ces drapeaux, les prend au message, et une copie impose au message neuf la protection des pièces de sa source (`copyExitProtection.ts`).
- *Une réponse morte qui porte le mot* coûte une lecture de plus. Son texte avait été servi à ce lecteur.

**Référence** : AES-256-GCM (NIST SP 800-38D), déjà en place ; ce lot n'ajoute aucune primitive et ne change aucun format.

**Modèle de menace couvert** : une copie de la base sans la clé maîtresse. **Hors du modèle** : un serveur compromis, qui détient la clé maîtresse et lit ces modes par construction ; la durée d'une recherche, qui varie avec le nombre de messages ouverts (jamais avec le texte d'un message protégé, hors la limite du point 3). Seul `e2ee` protège du serveur.

**Alternatives rejetées** : un index de mots chiffré ou haché (il révèle les répétitions et se teste par dictionnaire) ; ouvrir tout l'historique à chaque requête (coût sans borne).
