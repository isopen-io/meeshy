## 2026-12-12 — Un EXEMPLE demandé ne se livre pas en FAMILLE, et un nombre se lit comme une borne avant d'être lu comme un compte (#23432)

Le porteur demandait des Instants vraiment dessinés et « les premiers stickers
live », avec l'horloge, en précisant « jusqu'à 3 données ». La livraison
(615550cf3) a inventé DOUZE dessins, dont quatre horloges, faute d'avoir pu lire
les maquettes, et a lu « 3 » comme « trois données seedées pour certains ».

Retour porteur : **un sticker vivant EST un sticker Instant dont UNE donnée se
met à jour par ÉVÉNEMENT** ; on commence par UN, l'horloge, pour en voir le
fonctionnement et l'efficacité. Et « 3 » est le PLAFOND de données de tout
sticker Instant.

> **Quand la demande dit « pour voir », le livrable est un exemple qui se
> mesure, pas un catalogue.** Une famille inventée sans maquette ajoute de la
> surface à relire et retarde la seule question posée : « est-ce que ça
> marche, et à quel coût ? ».

Règles :
- Une référence visuelle introuvable (artifact non lisible) RÉDUIT le
  périmètre au cas nommé ; elle ne s'étend pas par invention.
- Un nombre adossé à « jusqu'à » est une BORNE : il devient une constante du
  contrat, gardée par un test, avant d'être un nombre d'exemplaires.
- Un concept nouveau (« vivant ») se définit par rapport au concept existant
  (« Instant ») dans le contrat, avant d'avoir son propre dessin.
