## 2026-12-20 — Une valeur d'enum persisté inconnue se REPLIE à la lecture, elle ne purge pas (#25049)

**Contexte**

`MessageRecord.state: MessageState` est le seul enum persisté **non optionnel**
de la table `messages`, et `MessagePersistenceActor.messages(for:before:after:limit:)`
la relit par `fetchAll`. Une ligne gravée avec une valeur que ce build ne
connaît pas — un retour à une version antérieure, une restauration d'appareil,
un build de test désinstallé — faisait **lever la lecture**, et ce n'est pas la
bulle fautive qui disparaissait : c'est **le fil entier de la conversation**.

Aucun cas n'a jamais été retiré de `MessageState`, donc il n'y avait pas de
défaut en production. Ce qui manquait était la PROPRIÉTÉ : rien n'empêchait le
prochain retrait de geler la lecture du fil, et le défaut ne se serait vu qu'à
l'exécution, sur les seuls appareils portant la valeur partie.

**Ce qui a été décidé**

**La lecture se replie ; elle ne purge pas, et elle ne réécrit pas.**

C'est le choix INVERSE de celui d'`OutboxKind` (#24931), et la raison tient en
une phrase : **une ligne d'outbox dont le genre est inconnu ne peut être
dépêchée par personne, donc elle ne vaut rien — un message, lui, porte le texte
de l'utilisateur.** Son état de remise n'est qu'une décoration de sa bulle, et
jeter la ligne pour une décoration illisible coûterait le contenu. La même forme
de risque appelle donc deux remèdes opposés, et c'est la VALEUR de la ligne qui
tranche, pas la forme du risque.

Trois conséquences, chacune écrite à côté de la déclaration
(`Persistence/MessageState+Database.swift`) :

- **`.sent` est le repli, parce que c'est le seul état neutre.** `.draft`,
  `.queued` et `.sending` sont les `optimisticStates` de la liste
  (`MessageListViewController`, aujourd'hui `MessageSendLanding.inFlightStates`,
  #25133) : la bulle y tournerait indéfiniment pour un
  envoi que personne ne reprendra. `.failed` afficherait une erreur sur un
  message probablement remis, et inviterait à le RENVOYER — un doublon payé
  pour une décoration. `.sent` sous-déclare au pire (une coche au lieu de deux)
  et ne ment sur aucune action à reprendre.
- **La valeur inconnue reste sur le disque.** `fromDatabaseValue` ne réécrit
  rien : réinstaller le build qui la connaît la retrouve intacte. Un repli de
  LECTURE n'est pas une migration, et c'est ce qui le rend réversible là où une
  purge ne l'est jamais.
- **Les DEUX chemins de décodage sont fermés.** `MessageRecord` est un record
  GRDB *et* `Codable` : selon la colonne et la version de GRDB, une ligne se
  décode par `DatabaseValueConvertible` ou par `Decodable`. La propriété ne doit
  dépendre d'aucun de ces deux choix — sinon elle tiendrait par la cuisine
  interne d'une dépendance, que rien dans le dépôt ne garde.

**Alternatives rejetées**

- *Généraliser la purge d'`outbox` à toute table portant un enum* — la demande
  initiale de l'issue. Rejetée sur le fond : la purge est juste pour l'outbox
  parce que la ligne n'y vaut rien, et un site unique qui JETTE appliquerait à
  `messages` le remède d'un autre problème. Le site unique à chercher est celui
  du REPLI, pas celui de la purge.
- *Un cas `unknown(String)` qui porte la valeur* — il préserverait tout, mais
  rendrait non exhaustifs les 28 sites qui commutent sur `MessageState`, pour un
  gain que le repli obtient déjà : la valeur survit, sur le disque.
- *Laisser lever et attraper chez l'appelant* — l'appelant n'a aucun moyen de
  distinguer « cette ligne est illisible » de « la base est en panne », et le
  seul geste qui lui reste est de retomber sur le réseau pour un contenu qu'il a
  déjà en cache.

**Comment retirer un cas de `MessageState`, désormais**

C'est une MIGRATION, jamais un `sed` : les appareils qui ont gravé le cas
partant le relisent par ce repli, donc leur bulle change d'apparence en silence.
Un retrait reprend les lignes concernées (`UPDATE messages SET state = …`) dans
une migration qui le dit. Le doc-comment de la déclaration y renvoie.

**Preuve**

`MessageStateUnknownValueTests` — la valeur gravée (`teleported`) n'a **jamais
été livrée par aucune version** : c'est ce qui distingue une propriété d'une
liste récitée. Cinq témoins : le fil reste lisible, une ligne inconnue ne cache
pas ses voisines, le repli est `.sent`, la valeur brute survit à la lecture, et
tous les cas connus traversent le disque inchangés (non-vacuité, dérivée
d'`allCases`).
