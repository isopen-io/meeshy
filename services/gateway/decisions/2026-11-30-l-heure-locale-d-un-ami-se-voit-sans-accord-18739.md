## 2026-11-30 : l'heure locale se voit dès Ami, sans accord, et ne part jamais en push

**Statut** : Accepté le 2026-11-30 (#18739, TEL-03 du catalogue `docs/specs/cercles/etat-du-telephone.md`). Suit la forme des états d'appareil (#14147, #18753), sans en reprendre le consentement.

**Contexte** : « Il est 3 h 10 chez Awa » dans l'en-tête, seulement quand le fuseau de l'autre diffère du mien. Trois questions : d'où vient le fuseau, qui le voit, et comment on le retire.

**Décision** :

1. **Le fuseau vient de l'APPAREIL**, `PUT /me/device/time-zone { timeZone }`, un identifiant IANA reconnu sous sa forme canonique (`canonicalTimeZone`), jamais un décalage brut ni une position. Il vit dans une colonne à part, `User.deviceTimeZone` : `User.timezone` est déduit de l'IP à l'inscription, il reste ce qu'il était (fiche gardée par la présence détaillée) et ne sert pas l'heure locale.
2. **Dès Ami, sans consentement stocké** : `device.localTime` est une ligne `FRIEND` de la matrice, hors `RELATION_CONSENT_FEATURES`. Un fuseau ne dit ni où l'on est ni ce qu'on fait ; l'heure qu'il est chez quelqu'un est ce que tout Ami peut déjà demander. Une coupure globale (`User.localTimeSharingDisabledAt`) le retire pour tous. L'équipe (ANALYST et au-dessus) se voit comme des Sangs (#16623).
3. **Aucun push** : un fuseau n'est pas une alerte. Le rattrapage (`GET /relations/local-times`), le direct (`local-time:updated` / `local-time:cleared` dans `user:<lecteur>`), et l'annonce d'un CHANGEMENT de fuseau — la SyncPill — seulement quand le lecteur est en conversation avec l'émetteur. Le premier rapport n'annonce rien.
4. **Le registre « servi à » est un ensemble Redis** (`ltime:served:<émetteur>`), et le lecteur y est rangé AVANT que la loi soit jugée pour lui : un retrait écrit après ce jugement le trouve inscrit et lui envoie l'effacement. L'effacement ne part que vers un lecteur inscrit : qui n'a jamais vu l'heure n'apprend rien d'un lien qui change.
5. **C'est le client qui compare** les décalages À L'INSTANT (`timeZonesDiffer`) : Paris et Lagos diffèrent l'été, pas l'hiver, et le serveur ne connaît pas le fuseau courant du lecteur.

**Risque résiduel, dit ici** : le registre n'a pas de verrou ; un rattrapage et un retrait parfaitement simultanés sur deux passerelles peuvent laisser l'heure affichée jusqu'à la prochaine reconnexion du lecteur, qui relit le rattrapage. La donnée est un fuseau, pas une position : le coût d'un verrou par émetteur à chaque rattrapage n'est pas justifié.

**Conséquences** : les crochets de la batterie (paire, sortie de compte, fin d'un rôle d'équipe) rejouent l'heure locale ; aucune migration (deux colonnes optionnelles).
