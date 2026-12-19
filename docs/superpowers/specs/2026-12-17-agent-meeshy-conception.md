# L'agent Meeshy : un compte IA qui répond à chacun et anime les salons

Statut : à valider par le porteur. Rien ne se construit avant.

« Porteur » marque ce qu'il a dit ; « Proposé » marque un choix fait ici, à corriger si besoin.

## Pourquoi
- **Porteur** : l'agent qui prend le rôle des gens doit disparaître.
- **Porteur** : chacun doit pouvoir parler à un agent réglable, lui poser des questions et avoir des réponses.
- **Porteur** : un agent de Meeshy doit animer World et Meeshy Global avec des sujets de tout horizon, et relancer les échanges.

État mesuré en production le 2026-12-17, avant coupure : 52 messages en 30 jours sous l'identité de 16 vrais membres ; 1 424 messages sous 130 participations depuis le début. Coupé le même jour à 10:23 UTC (`AgentGlobalConfig.enabled = false`).

## Ce qu'on construit
**Porteur** : un seul agent, avec un compte, contact de tout le monde. On lui écrit dans une conversation normale. Il est aussi dans World. Il propose des boutons (créer un post, un réel, une conversation…).

```
Meeshy ✦ IA
  Toi : Qui m'a envoyé le plus de photos ?
  ✦ :   1. Awa Diallo — 214 photos
        2. Karim B. — 96 photos
        [Écrire à Awa Diallo]
  Toi : Je veux annoncer mon concert
  ✦ :   « Samedi 20 h, je joue à… »
        [Créer un post]  [Créer un réel]
```

### Hors périmètre
- Lire le texte, les médias ou les transcriptions des conversations privées. **Porteur** : « l'assistant n'a pas accès aux autres conversations ».
- Agir à la place de la personne : il ne publie, n'envoie, n'ajoute ni ne supprime rien.
- Créer des images, parler à voix haute, répondre dans les groupes ordinaires.

### Ce qui en ferait un échec
- Un message signé d'une personne qui ne l'a pas écrit.
- Une donnée personnelle de quelqu'un montrée dans World ou Global.
- Un nom trouvé par la passerelle qui arrive chez le fournisseur du modèle.
- Un salon où l'agent parle seul.

## Approches étudiées
| | Pour | Contre |
|---|---|---|
| **A. La passerelle cherche et compte, le modèle ne fait que comprendre la question** (retenue) | Droits et confidentialité appliqués au seul endroit où ils existent déjà ; le modèle ne voit aucun résultat | Catalogue de questions fermé, à étendre |
| B. Le service agent lit la base | Plus court au départ | Toutes les règles d'accès à recopier ; textes chiffrés illisibles |
| C. Modèle sur l'appareil | Rien ne sort du téléphone | Trois versions, appareils récents seulement |

Le porteur a restreint les données dans un sens que seule A sert.

## 1. Le compte
- **Proposé** : nouveau compte au rôle `AGENT`, pseudo `meeshy_ia`, nom affiché « Meeshy » avec l'étiquette « IA » toujours visible. Pas `meeshy` : ce compte est `BIGBOSS`.
- Semé au démarrage, sans mot de passe utilisable ; aucune connexion possible. Pseudo réservé.
- **Proposé** : contact de tous par une règle calculée, sans `FriendRequest` ni `UserRelation`. Il n'entre dans aucun compteur d'amis, aucune audience « amis », aucun cercle, succès, série ou classement. Écrire à l'agent ne rapporte rien au Jeu.
- Sa conversation est créée à l'inscription, ou à la prochaine ouverture pour les comptes existants, sans notification. Un mot d'accueil y figure. On peut l'archiver, la mettre en sourdine ou bloquer l'agent.
- Mode de chiffrement `server`. Elle ne peut pas passer en `e2ee`.

### La garde qui rend l'imitation impossible
La passerelle refuse toute réponse ou réaction d'agent (`agent:response`, `agent:reaction`) dont l'auteur n'est pas ce compte. C'est la première chose livrée : elle tient même si l'ancien agent était rallumé.

## 2. Répondre à une question
1. La personne écrit. La passerelle masque les identités de son message et de l'historique récent de CETTE conversation : @pseudos, noms de ses contacts, numéros, e-mails et liens deviennent `[P1]`, `[T1]`…
2. Le modèle rend soit un texte, soit UNE demande choisie dans un catalogue fermé.
3. La passerelle valide la demande, l'exécute avec les droits de la personne, et compose elle-même la réponse dans sa langue.
4. Le résultat ne retourne jamais au modèle. L'historique qu'il relira porte seulement « [résultat affiché : photos par personne] ».

**Porteur** : ces réponses se trouvent « sans que les LLMs ne sachent ».

### Catalogue de départ
| Question | Paramètres | Source existante |
|---|---|---|
| Mes publications | type (post, réel, story, humeur), période, tri | À écrire : `GET /posts/user/:userId` ne rend que posts et réels, sans filtre |
| Chercher une personne, dire si elle est amie | nom | `profile-discoverability.ts`, `friendship` |
| Qui m'a envoyé le plus de… | photos, vidéos, vocaux, messages ; période ; 1 à 10 | À écrire : agrégat PAR LECTEUR sur `Message` et `MessageAttachment` |
| Combien de… ai-je envoyés ou reçus | même liste | idem |
| Mes conversations les plus actives | période | idem |
| Mes totaux | amis, conversations, publications, favoris, packs | `GET /users/me/contents/summary`, `/users/me/stats` ; le nombre d'amis est à écrire |
| Mon espace utilisé | par type de média | À écrire : somme de `MessageAttachment.fileSize` et `PostMedia.fileSize` |

Règles communes :
- L'identité du demandeur vient de la conversation, jamais d'un paramètre du modèle.
- Chaque compte respecte ce que la personne peut voir : participation vivante, plancher d'historique, messages masqués, par les lois existantes (`historyFloor.ts`, `personalHistoryFilter.ts`).
- `ConversationMessageStats` ne sert pas : sa ligne est partagée par tous, ignore les messages masqués (`routes/conversations/stats.ts`) et n'est pas datée. On agrège par lecteur, sur 12 mois au plus, 90 jours par défaut ; la réponse dit la période. Mesurer le 95e centile avant de livrer.
- **Proposé** : « qui m'a envoyé » compte les conversations directes et les groupes, jamais World, Global ni les salons publics, où rien n'est envoyé « à moi ».
- Un sticker porte une image en pièce jointe : il ne compte pas comme photo.
- Les conversations `e2ee` sont exclues des comptes, et la réponse le dit.
- Une personne masquée de la recherche reste introuvable, sauf si elle est amie.
- Question hors catalogue : l'agent dit qu'il ne sait pas encore. Il n'invente pas de chiffre.

### Les textes de ses propres publications
Une question sur une liste ne les envoie pas. Ils ne partent que si la personne demande un travail sur le texte (« réécris mon dernier post »), identités masquées.

### Limite assumée
Un nom inconnu tapé dans une phrase peut échapper au masquage. C'est de la pseudonymisation, pas de l'anonymisation. La demande « chercher » reconnaît les tournures courantes (« trouve », « cherche », « qui est ») et masque ce qui suit.

## 3. Les boutons
- Liste fermée : créer un post, un réel, une story, une conversation ; écrire à une personne ; voir un profil ; voir une publication ; ouvrir un réglage.
- Un bouton ouvre l'écran prérempli. Rien ne part sans la personne.
- Le modèle choisit le type et le texte. La passerelle pose la cible, jamais le modèle.
- Transport dans `metadata` du message, hissé comme le sticker. Un client ne les rend que si l'auteur est le compte de l'agent.
- Un ancien client affiche le texte seul, qui reste compréhensible.
- Plateformes : iOS, web (et sa coque), Android.

## 4. Les réglages de chacun
**Porteur** : configurable par chaque utilisateur. **Proposé** : ton (amical, direct, drôle, posé), longueur, langue, centres d'intérêt, ce qu'il ne faut pas aborder. Aucun réglage n'est obligatoire. « Oublier notre échange » supprime vraiment les messages des deux côtés et toute copie dans Redis ; il ne les masque pas. Pas d'autre mémoire au départ.

## 5. Animer World et Meeshy Global
- L'agent parle en son nom, étiqueté IA. Il reçoit les messages récents de ces deux salons par la passerelle, auteurs masqués. Il ne lit plus la base : le chiffrement au repos (#14368) l'aurait rendu aveugle.
- **Proposé** : au plus 2 sujets par jour et par salon, entre 9 h et 21 h, heure de Paris.
- Relance une question restée sans réponse depuis 6 h, une fois.
- Répond si on le cite ou si on répond à son message.
- Se tait si des gens parlent, et s'arrête 48 h après deux sujets sans réponse.
- Aucune recherche personnelle n'y est possible, même demandée. Il invite à lui écrire en privé.
- Réutilise le catalogue de sujets, la recherche web, l'illustration et la mesure #6200. Les salons étant lus par des 13-17 ans : ni ragots sur une personne, ni crimes, ni contenu sexuel, ni consigne de vote.

Mesure : part des sujets qui reçoivent une réponse humaine sous 24 h. Sous 10 % après un mois, on arrête ou on change.

## 6. Sécurité, conformité, coût
- Un message piégé ne peut rien déclencher : pas d'action, pas de cible choisie par le modèle, pas de résultat renvoyé au modèle. Les liens externes d'une réponse privée sont retirés, sauf source de recherche web.
- Accord demandé à la première question, par le mécanisme de `/me/consents`. Sans accord, l'agent ne répond pas.
- Politique de confidentialité, CGU et fiches Apple et Google mises à jour. Contrats de sous-traitance avec le fournisseur (#9925). Revue par `conformite-juridique`, audit par `auditeur-adversarial`.
- **Proposé** : un seul fournisseur, sans secours automatique. Aujourd'hui l'agent bascule sur l'autre dès que les deux clés existent (`services/agent/src/server.ts`) : le texte partirait chez un second sous-traitant.
- Les salons : leurs membres et invités n'ont rien accepté en privé. L'agent n'y reçoit que les 30 derniers messages, auteurs masqués, et la politique de confidentialité le dit AVANT l'ouverture de l'animateur. `conformite-juridique` confirme la base légale.
- Les journaux gardent le type de demande, la durée et le coût, jamais le texte.
- **Proposé** : 30 questions par jour et par personne, plus le budget quotidien global existant. Au-delà, l'agent le dit.
- Modèle par défaut : Haiku 5.5, réglable dans l'administration. Le fournisseur envoie toujours `temperature` (`anthropic-provider.ts`) : vérifier que ce modèle l'accepte, sinon l'omettre. Corriger son tarif dans `cost-estimator.ts` (0,50/2,50 au lieu de 0,10/0,50 sous 100 000 jetons).
- Réponse en moins de 4 s au 95e centile ; indicateur de frappe immédiat. En panne : « Je n'arrive pas à répondre », avec Réessayer.

## 7. Ce qui disparaît
Profilage des membres (23 traits), rôles et archétypes empruntés, consigne « tu es un humain », filtre qui bloque l'aveu d'IA, écrans d'administration associés. La proposition de saison du Jeu reste. Les lignes en base se purgent sur feu vert du porteur, après sauvegarde vérifiée.

## Ordre de livraison
1. La garde de la passerelle ; l'interrupteur arrête aussi la file de livraison et la copie des messages, envoi par la passerelle compris.
2. Textes légaux et contrat du fournisseur (#9925) en place, puis le compte, son étiquette IA sur les trois clients, puis l'animateur ; retrait du code d'imitation.
3. La conversation privée : questions libres, réglages, accord, quotas.
4. Les questions sur ses données.
5. Les boutons.

Chaque lot passe par le staging. Les lots 1, 3 et 4 passent par `auditeur-adversarial`.

## Laissé au constructeur
Noms des champs, forme du contrat entre la passerelle et l'agent, découpage des fichiers, dessin exact des puces dans le système existant.

## Questions ouvertes pour le porteur
1. Les 13-17 ans déclarés peuvent-ils parler à l'agent en privé ? Proposé : non au départ ; un compte sans date de naissance y a accès.
2. Les 1 424 messages déjà publiés au nom de vrais membres : les étiqueter « généré par IA », les supprimer, ou les laisser ? Proposé : les étiqueter.
