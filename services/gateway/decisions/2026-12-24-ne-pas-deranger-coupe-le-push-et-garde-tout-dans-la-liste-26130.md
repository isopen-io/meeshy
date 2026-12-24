## « Ne pas déranger » coupe le push et garde tout dans la liste (#26130)

**Contexte** : pendant la fenêtre, `createNotification` n'écrivait pas la ligne. Un appel manqué, une demande d'ami ou une
mention reçus la nuit n'étaient pas seulement silencieux : ils n'apparaissaient jamais. Seules les alertes de sécurité et
d'inactivité y échappaient (#18910, #26126).

**Décision** (porteur, 2026-12-24) : la fenêtre ne coupe que le push. Toutes les notifications s'écrivent, l'événement
socket et le compteur suivent. La liste d'exceptions `survivesDoNotDisturb` disparaît : la règle vaut pour tous les types.

**Ce qui ne change pas** :
- le push reste retenu par `isPushAllowed`, avec ses contournements (appel, Bring, SOS) ;
- un type désactivé dans les réglages n'écrit toujours rien ;
- l'e-mail social immédiat (`high`, destinataire hors ligne) reste retenu pendant la fenêtre, pour qu'une mention de nuit
  n'arrive pas par un autre canal. L'e-mail d'une alerte de sécurité part toujours, comme celui de « Tout va bien ? »
  (`wellness_check`) : sans réponse dans la demi-heure, les Sangs sont prévenus (`emailsThroughDoNotDisturb`) ;
- `pushEnabled: false` coupait déjà le seul push : la ligne s'écrivait.

**Conséquences assumées** :
- le résumé quotidien par e-mail compte aussi les lignes écrites pendant la fenêtre. Il ne donne qu'un nombre de non-lus ;
- une notification du Jeu écrite pendant la fenêtre rend son créneau du jour : le plafond compte les interruptions ;
- « X a rejoint Meeshy » regroupe sur trente minutes : une arrivée fusionnée dans une ligne née pendant la fenêtre ne
  pousse pas, même si la fenêtre vient de finir.

**Rétrocompatibilité** : aucun client, aucun schéma, aucun réglage ne change. App ouverte, les trois clients montrent la
bannière in-app même pendant la fenêtre (iOS `allowsInAppBanner`, Android `NotificationToastPolicy`, web
`shouldShowBanner`) : la personne est présente.
