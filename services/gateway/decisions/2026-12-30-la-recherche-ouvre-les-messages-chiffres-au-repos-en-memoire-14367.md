## 2026-12-30 : La recherche ouvre les messages chiffrés au repos en mémoire, et ne range rien (#14367, #26229)

**Statut** : Accepté

**Contexte** : un message `server` ou `hybrid` range `content: ''`, son texte et ses traductions chiffrés. La base ne sait pas y chercher un mot. Sans chiffrement de bout en bout, toutes les fonctions du serveur existent (#9224), la recherche comprise.

**Décision** :
1. La passerelle ouvre ces messages comme elle les ouvre pour les servir (`serverAtRest.ts`, un seul déchiffreur), compare en mémoire, et oublie. Ni le clair, ni un index qui en dérive (mots, empreintes, n-grammes) ne se range : une copie de la base ne doit pas répondre à « ce mot a-t-il été écrit ? ».
2. Le balayage (`atRestSearch.ts`) va du plus récent au plus ancien, par lots de 500, et ouvre au plus 2 000 messages par requête. Arrêté avant la fin, il rend `hasMore: true` et un curseur à l'endroit exact où il s'est arrêté ; la page ne contient rien de plus ancien.
3. Il ne décide d'aucun droit. Il n'ouvre que la portée du lecteur (membre, plancher d'historique, masquage personnel), et ce qui répond est relu par la requête gardée de l'appelant, puis passe la loi de sortie, celle des réponses mortes et celle des avis de capture.
4. Une conversation `e2ee` ne se cherche jamais, ses anciens messages au repos compris.
5. Une ligne qu'aucune clé n'ouvre est ignorée. Le journal n'en dit que le nombre et la conversation, jamais le mot cherché ni un texte.
6. Trois surfaces : la recherche globale, celle d'un fil (ses deux adresses), et l'index `view=media` quand la demande porte sur le texte (`q`, `link`, `conversation`).

**Mesure** (MongoDB 8.0.4 réel, trois traductions par message, mot absent, médiane, poste chargé) : 200 messages, 21 ms ; 1 000 messages, 95 ms dans un fil et 122 ms en recherche globale ; au plafond, 249 ms et 260 ms. L'index des liens, qui n'ouvre pas les traductions : 121 ms au plafond. Le pire cas, un mot porté par tous les messages de l'index avec le total demandé, prend 357 ms au plafond.

**Référence** : AES-256-GCM (NIST SP 800-38D), déjà en place ; ce lot n'ajoute aucune primitive et ne change aucun format.

**Modèle de menace couvert** : une copie de la base sans la clé maîtresse. **Hors du modèle** : un serveur compromis, qui détient la clé maîtresse et lit ces modes par construction ; la durée d'une recherche, qui varie avec le nombre de messages ouverts. Seul `e2ee` protège du serveur.

**Alternatives rejetées** : un index de mots chiffré ou haché (il révèle les répétitions et se teste par dictionnaire) ; ouvrir tout l'historique à chaque requête (coût sans borne).
