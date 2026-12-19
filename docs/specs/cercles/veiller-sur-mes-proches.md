# Veiller sur mes proches : quand je risque quelque chose, ils le savent et peuvent agir

Catalogue des features de sécurité du cercle proche qui suivent « l'état de mon téléphone » (`etat-du-telephone.md`, milestone #278). Rédigé le 2026-11-30 à la demande du porteur (#21113).

**Ce fichier est une SOURCE, pas un tableau de bord.** Chaque feature a son issue dans `isopen-io/meeshy`, dans le milestone #295, et l'état d'avancement se lit dans l'issue et dans le projet « Meeshy — pilotage », jamais ici. Les identifiants `VIE-` ne servent qu'à relier une issue à sa ligne ; c'est un préfixe neuf, pour ne collisionner ni avec le classeur (`SEC-`, `LOC-`, `PRE-`) ni avec le catalogue précédent (`TEL-`, `SAN-`, `PRX-`, `ACT-`).

## Ce qui était proposé, et ce qui existait déjà

Sept idées sont parties de la discussion du 2026-11-30. Quatre sont déjà couvertes, entièrement ou pour l'essentiel, par une issue existante, et ne sont pas respécifiées : seule leur extension réelle l'est.

| Idée | Déjà couvert par | Ce qui est neuf ici |
| --- | --- | --- |
| Arrivé à bon port | « Bien rentré·e » SEC-02 (#14149), arrivée et départ des lieux LOC-09 (#14161) | Rien. L'alerte quand le trajet tourne mal est VIE-03 |
| SOS silencieux | SOS par appui long SEC-01 (#14148), mot-code SEC-03 (#14162) | Déclencheurs discrets, son ambiant, état du téléphone (VIE-01) ; accusé et escalade (VIE-02) |
| Trajet suivi | Partage temporaire LOC-02 (#14109), heure d'arrivée TEL-05 (#18741) | Alerte d'écart et de retard, accompagnement au talkie (VIE-03) |
| Détection de chute ou d'accident | Chute détectée SAN-01 (#18748, livrée) | Accident de voiture probable (VIE-08) |
| Dernier signe de vie | Vérification d'inactivité TEL-02 (#18738, livrée), téléphone injoignable TEL-01 (#18737, livrée) | Rien. La dernière position avant extinction est VIE-05 |
| « Ne pas déranger » visible | PRE-07 (`doNotDisturbVisibility.ts`, #14479), concentration TEL-08 (#18744), au volant ACT-02 (#18754), sommeil TEL-04 (#18740), activité en cours PRE-02 (#14159) | Rien |
| Téléphone perdu | Le Bring fait sonner l'autre, même en silencieux (#13936, #17477) | Faire sonner MON téléphone, sa position, l'écran « appelez Awa » (VIE-06) |

S'ajoutent deux idées qui n'étaient ni au classeur ni dans la discussion : le minuteur de sécurité (VIE-04) et « Je vais bien » en un geste (VIE-07).

## Le modèle commun

Ces features reprennent la forme de la batterie (#14147, PR #18659) et les décisions du porteur qui s'appliquent à tout `etat-du-telephone.md` : accès par `resolveRelationAccess`, consentement de l'émetteur, relais par lecteur dans `user:<id>`, un signal qui n'est jamais un message de conversation, et le niveau Sang entre comptes de l'équipe (#16623). Trois règles leur sont propres.

1. **D'abord moi, ensuite eux.** Toute alerte déduite (écart de trajet, accident, échéance manquée) commence par une question à la personne, « Tout va bien ? », avec un délai court. Rien ne part vers les proches sur une simple inférence.
2. **Un code de contrainte.** La personne peut régler un second code. Saisi pour annuler un SOS ou confirmer un minuteur, il a l'air d'une annulation normale et laisse partir un SOS discret. Il vaut pour VIE-01, VIE-03 et VIE-04.
3. **Ce que la personne déclenche elle-même passe le mode fantôme.** Le fantôme coupe tout ce qui est déduit ou continu, jamais un SOS ni « Je vais bien ».

## Sang 🩸 : quand je suis en danger

| ID | Prio | Feature | Ce que l'autre voit | Note |
| --- | --- | --- | --- | --- |
| VIE-01 (#21114) | P1 | SOS discret, avec son ambiant et état du téléphone | Ma position en direct 1 h, ma batterie, mon réseau, mon mode de déplacement, et 5 min de son ambiant en direct | Déclencheurs : bouton Action, raccourci Siri, widget, montre, tuile Android, mot-code. Son chiffré de bout en bout, gardé 24 h. Revue `conformite-juridique` |
| VIE-02 (#21115) | P1 | SOS acquitté et escaladé | « Je l'ai vu », « J'arrive » ; sans accusé en 2 min, les Proches désignés reçoivent le SOS | Après 5 min, mon app propose le numéro d'urgence du pays. Le push sonne comme le Bring, hors quota |
| VIE-05 (#21118) | P2 | Dernière position avant extinction | « Éteint vers 18:42, près de Gare de Lyon » | Une seule position, à 5 % puis à l'arrêt, effacée au retour ou à 7 jours. Un Proche voit seulement « éteint » |
| VIE-06 (#21119) | P2 | Téléphone perdu | Le Sang désigné fait sonner mon téléphone, même en silencieux, et voit où il est | Écran verrouillé « Ce téléphone appartient à Jacques. Appelez Awa ». Chaque déclenchement m'est notifié et journalisé (LOC-10), 5 par heure au plus |
| VIE-08 (#21121) | P2 | Accident de voiture probable | Alerte avec position, après 60 s sans réponse à « Accident détecté. Tout va bien ? » | Seulement en voiture. Choc, puis arrêt brutal depuis plus de 30 km/h, puis immobilité. Faux positifs mesurés avant production, sinon derrière un drapeau |

## Proche 🔥 : quand je prends un risque, et que je le choisis

Ces trois features ne s'ouvrent à un Proche que parce que je le choisis pour ce trajet, ce minuteur ou cet événement, comme le partage temporaire (LOC-02). Un Sang y a accès dans les mêmes conditions.

| ID | Prio | Feature | Ce que l'autre voit | Note |
| --- | --- | --- | --- | --- |
| VIE-03 (#21116) | P1 | Trajet suivi, avec alerte d'écart ou de retard | Mon trajet jusqu'à l'arrivée, puis « bien arrivé·e » ; une alerte si je dévie de plus de 500 m pendant 3 min, reste immobile 10 min ou ai plus de 15 min de retard | « Tout va bien ? » d'abord, 3 min. Le talkie s'ouvre en un geste pendant le trajet. Itinéraire calculé sur l'appareil, rien de gardé après l'arrivée |
| VIE-04 (#21117) | P1 | Minuteur de sécurité | Rien avant l'échéance. Après une échéance manquée : l'alerte, ma batterie, ma dernière position si un partage la leur ouvre, et la note que j'ai laissée | Rappels à 15 et 5 min. L'échéance est tenue par le serveur, pour qu'un téléphone volé ou éteint ne l'empêche pas de partir |
| VIE-07 (#21120) | P2 | « Je vais bien » en un geste | « Jacques va bien », 24 h, avec l'heure ; une liste « Dans la zone » de qui a répondu | Proposé quand un événement grave touche ma zone. Source tranchée le 2026-11-30 (#21122) : flux publics gratuits (GDACS, USGS, alertes nationales au format CAP) pour les catastrophes naturelles, et publication par un ADMIN depuis l'admin pour le reste ; conditions d'usage des flux revues par `conformite-juridique` |

## Ce qu'on ne propose pas

- **Lire la détection d'accident ou d'urgence du système** (Apple, Pixel) : elle n'est pas exposée aux apps tierces. VIE-08 est une détection propre à Meeshy, et l'interface ne prétend pas la remplacer.
- **Appeler les secours à la place de la personne** : l'app propose le numéro d'urgence du pays, elle ne compose jamais seule.
- **Effacer ou verrouiller à distance un téléphone perdu** : cela reste au système (Localiser, Find My Device), vers lequel VIE-06 renvoie.
- **Écouter à distance sans SOS** : le son ambiant n'existe que dans un SOS déclenché par la personne elle-même.

## Ordre de développement recommandé

1. VIE-02 puis VIE-01, qui ont besoin du SOS de base (#14148) : sans accusé ni escalade, un SOS discret peut rester sans réponse.
2. VIE-04 et VIE-03, qui reposent sur la vérification d'inactivité (livrée) et le partage temporaire (#14109).
3. VIE-05, petit et réutilisant la batterie.
4. VIE-06 (attend Critical Alerts, #17477), VIE-08 (attend le mode de déplacement, #18742) et VIE-07 (le geste manuel d'abord, puis les flux publics et la publication par un ADMIN).
