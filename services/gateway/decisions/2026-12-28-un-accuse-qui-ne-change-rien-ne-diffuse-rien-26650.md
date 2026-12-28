## 2026-12-28 : un accusé qui ne change rien ne diffuse rien (#26650)

**Contexte.** Les versions installées d'iOS et d'Android postent un accusé à chaque message reçu et à chaque ouverture de fil, alors que la remise automatique l'a déjà gravé. Chaque appel rediffusait `read-status:updated` à toute la conversation, avec les coches que chacun avait déjà. Les versions récentes n'envoient plus ces accusés ; les anciennes ne changeront pas : seule la passerelle peut les soulager.

**Décision.**
- Un accusé qui n'a rien gravé et n'a pas avancé le curseur ne part plus vers les autres. Les deux conditions sont nécessaires : relire après « marquer non lu » avance le curseur sans rien graver, et cette lecture se diffuse.
- L'avance se lit sur la date que le curseur porte (`lastDeliveredAt`, `lastReadAt`), comparée à l'horloge prise juste avant l'écriture. Une lecture de plus, et seulement quand rien n'a été gravé. Illisible, l'accusé se diffuse comme avant.
- **Le lecteur garde le recalage de sa pastille** (`conversation:unread-updated`) à chaque lecture, même redondante : une lecture peut avoir été écrite par sa propre réponse sans lui être dite.
- **Qui écrit annonce.** Deux écritures comptaient sur l'accusé redondant pour être connues : la page `GET …/messages`, qui grave la remise, et la réponse à un Bring depuis l'écran de sonnerie, qui grave la lecture. Elles se disent désormais elles-mêmes.
- **Exception, le Sang d'un fantôme.** La remise automatique ne nomme qu'un destinataire qui partage ses accusés : le Sang d'un fantôme n'apprend la remise que par l'accusé redondant. Il continue de la recevoir, lui seul.
- **Les accusés d'un lecteur sur un fil partent à leur tour**, chacun lisant ses comptes au sien. La remise dite par la page de messages partait sinon après la lecture qui la suit, avec des comptes lus avant elle : la coche redescendait. L'ordre se tient dans un processus, et pour un même lecteur.
- **Un accusé retenu ou perdu repart.** Se taire suppose que le premier accusé a parlé. La passerelle retient donc, par lecteur et par fil, ce que les autres n'ont pas appris (`socketio/owedReceipts.ts`) : un accusé écrit sans partager ses accusés, une diffusion tombée, une écriture interrompue après avoir gravé, les messages qu'une lecture par position n'a pas nommés (elle ne nomme que le dernier). Le prochain accusé de ce lecteur le dit, une fois. Rouvrir le fil suffit, sauf pour les messages non nommés : les versions récentes ne postent plus d'accusé redondant. Tant que le partage reste coupé, rien de plus ne part.
- **Un `304` ne rend pas une coche.** Sous `live-receipts`, le validateur du fil ne porte pas les comptes : l'auteur dont le fil n'a pas bougé reçoit `304` et garde sa coche d'avant. Une coche retenue lui revient par la diffusion ci-dessus, ou par une lecture entière du fil.
- **Ce que cette mémoire ne couvre pas.** Elle est celle d'un processus, bornée à dix mille entrées : un redémarrage ou un autre nœud l'oublie, et la coche attend alors une lecture entière du fil. De même pour l'envoi hérité par `POST /translate`, qui lit l'arriéré sans le dire et qu'aucun client livré n'emprunte plus.

**Écarté.** Juger sur le seul compte gravé : zéro veut dire « rien de gravé », pas « rien de changé ». Faire rendre au service un résultat plus riche que ce compte : cinq portes et leurs clients le lisent.

**Compatibilité.** Aucune route, aucun champ, aucun statut ne change : l'accusé redondant répond toujours 200, avec `markedCount: 0`.
