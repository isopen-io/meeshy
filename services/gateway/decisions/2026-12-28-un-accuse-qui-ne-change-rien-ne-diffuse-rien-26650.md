## 2026-12-28 : un accusé qui ne change rien ne diffuse rien (#26650)

**Contexte.** Les versions installées d'iOS et d'Android postent un accusé à chaque message reçu et à chaque ouverture de fil, alors que la remise automatique l'a déjà gravé. Chaque appel rediffusait `read-status:updated` à toute la conversation, avec les coches que chacun avait déjà. Les versions récentes n'envoient plus ces accusés ; les anciennes ne changeront pas : seule la passerelle peut les soulager.

**Décision.**
- Un accusé qui n'a rien gravé et n'a pas avancé le curseur ne part plus vers les autres. Les deux conditions sont nécessaires : relire après « marquer non lu » avance le curseur sans rien graver, et cette lecture se diffuse.
- L'avance se lit sur la date que le curseur porte (`lastDeliveredAt`, `lastReadAt`), comparée à l'horloge prise juste avant l'écriture. Une lecture de plus, et seulement quand rien n'a été gravé. Illisible, l'accusé se diffuse comme avant.
- **Le lecteur garde le recalage de sa pastille** (`conversation:unread-updated`) à chaque lecture, même redondante : une lecture peut avoir été écrite par sa propre réponse sans lui être dite.
- **Qui écrit annonce.** Deux écritures comptaient sur l'accusé redondant pour être connues : la page `GET …/messages`, qui grave la remise, et la réponse à un Bring depuis l'écran de sonnerie, qui grave la lecture. Elles se disent désormais elles-mêmes.
- **Exception, le Sang d'un fantôme.** La remise automatique ne nomme qu'un destinataire qui partage ses accusés : le Sang d'un fantôme n'apprend la remise que par l'accusé redondant. Il continue de la recevoir, lui seul.
- **Reste muet, et c'est admis.** Une lecture faite sans partager ses accusés n'était redite que par l'accusé redondant, une fois le partage rouvert : l'auteur en voit désormais la coche à sa prochaine lecture du fil. De même pour l'envoi hérité par `POST /translate`, qui lit l'arriéré sans le dire et qu'aucun client livré n'emprunte plus.

**Écarté.** Juger sur le seul compte gravé : zéro veut dire « rien de gravé », pas « rien de changé ». Faire rendre au service un résultat plus riche que ce compte : cinq portes et leurs clients le lisent.

**Compatibilité.** Aucune route, aucun champ, aucun statut ne change : l'accusé redondant répond toujours 200, avec `markedCount: 0`.
