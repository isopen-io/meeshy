## 2026-12-30 : La recherche ouvre les messages chiffrés au repos en mémoire, et ne range rien (#14367, #26229)

**Statut** : Accepté

**Contexte** : un message `server` ou `hybrid` range `content: ''`, son texte et ses traductions chiffrés. La base ne sait pas y chercher un mot. Sans chiffrement de bout en bout, toutes les fonctions du serveur existent (#9224), la recherche comprise.

**Décision** :
1. La passerelle ouvre ces messages comme elle les ouvre pour les servir (`serverAtRest.ts`, un seul déchiffreur), compare en mémoire, et oublie. Ni le clair, ni un index qui en dérive (mots, empreintes, n-grammes) ne se range : une copie de la base ne doit pas répondre à « ce mot a-t-il été écrit ? ».
2. Le balayage (`atRestSearch.ts`) va du plus récent au plus ancien, par lots de 500, et ouvre au plus 2 000 messages par requête. Arrêté avant la fin, il rend `hasMore: true` et un curseur à l'endroit exact où il s'est arrêté ; la page ne contient rien de plus ancien.
   **Une page vide ne s'arrête pas là** : les clients livrés affichent « aucun résultat » sans demander la suite. Tant que rien ne répond, en clair ou au repos, le balayage continue jusqu'à 10 000 messages, 20 fois par minute et par compte (`at-rest-search-allowance.ts`). Ce droit épuisé ne refuse rien : la recherche s'arrête à 2 000 et dit qu'il reste à chercher.
3. Il ne décide d'aucun droit. Il n'ouvre que la portée du lecteur (membre, plancher d'historique, masquage personnel), et ce qui répond est relu par la requête gardée de l'appelant, puis passe la loi de sortie, celle des réponses mortes et celle des avis de capture.
   **La loi de sortie passe avant le COMPTE**, au repos comme en clair (`searchVisibleRows.ts`) : un message à vue unique ou éphémère qui porte le mot ne remplit pas la page. Compté puis retiré, il faisait dépendre `hasMore` de son texte, qu'un membre pouvait alors deviner de proche en proche.
   **Elle passe d'abord en BASE** (`onlyDiscoverable`, `searchExitLaw.ts`) : écarté seulement après lecture, un message protégé qui porte le mot coûtait une lecture de plus, et la durée de la réponse le disait (505 ms contre 1 014 ms sur 40 000 messages). Vaut aussi pour `view=media` quand un mot est donné. Limite connue : Prisma ne compare pas des bits, donc une flamme sans durée qui combine plusieurs effets d'apparence n'est écartée qu'après lecture.
4. Une conversation `e2ee` ne se cherche jamais, ses anciens messages au repos compris.
5. Une ligne qu'aucune clé n'ouvre est ignorée. Le journal n'en dit que le nombre et la conversation, jamais le mot cherché ni un texte.
6. Trois surfaces : la recherche globale, celle d'un fil (ses deux adresses), et l'index `view=media` quand la demande porte sur le texte (`q`, `link`, `conversation`).

**Mesure** (MongoDB 8.0.4 réel, trois traductions par message, mot absent, médiane, poste chargé) : 200 messages, 21 ms ; 1 000 messages, 95 ms dans un fil et 122 ms en recherche globale ; au plafond, 249 ms et 260 ms. L'index des liens, qui n'ouvre pas les traductions : 121 ms au plafond. Le pire cas, un mot porté par tous les messages de l'index avec le total demandé, prend 357 ms au plafond.

Le long balayage d'une page vide coûte jusqu'à cinq fois le plafond ordinaire ; il ne se paie que là où la réponse serait vide.

**Référence** : AES-256-GCM (NIST SP 800-38D), déjà en place ; ce lot n'ajoute aucune primitive et ne change aucun format.

**Modèle de menace couvert** : une copie de la base sans la clé maîtresse. **Hors du modèle** : un serveur compromis, qui détient la clé maîtresse et lit ces modes par construction ; la durée d'une recherche, qui varie avec le nombre de messages ouverts (jamais avec le texte d'un message protégé, hors la limite du point 3). Seul `e2ee` protège du serveur.

**Alternatives rejetées** : un index de mots chiffré ou haché (il révèle les répétitions et se teste par dictionnaire) ; ouvrir tout l'historique à chaque requête (coût sans borne).
