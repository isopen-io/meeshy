## 2026-12-27 : Le retour d'un appareil coupé laisse l'appel à l'appareil choisi (#26712)

**Décision.** Une jointure avec `takeOver`, le compte ayant décroché (ou étant l'appelant), inscrit dans la tenue l'appareil CHOISI et l'heure du geste (`chosen`). Ensuite, un `call:join` sans `takeOver` ni `onRing` est écarté (`call:already-answered` marqué `takenOver`, socket ajoutée aux dépossédées) quand TOUT ceci est vrai :

1. la socket est née après le geste (`handshake.issued`) : elle s'est reconnectée depuis, la tenue s'est déplacée depuis sa coupure ;
2. sa signature d'appareil (`user-agent`, `x-meeshy-platform`) n'est pas celle de l'appareil choisi ;
3. une socket du compte portant la signature choisie est prouvée présente dans la salle.

`mediaConnectionKept` continue donc de reprendre la tenue à l'ANCIENNE socket du même appareil (même signature), jamais à un autre appareil choisi depuis.

**Pourquoi la signature.** Le protocole ne porte aucune identité d'appareil. Sans elle, l'appareil choisi qui se reconnecte pendant que la passerelle tient encore son ancienne socket serait pris pour le revenant et perdrait son appel. La durée de silence d'une socket ne tranche pas : une bascule de réseau se répare en moins d'un battement.

**Dépendance.** La règle ne reconnaît que les gestes marqués `takeOver`, posés par le web et l'Android (#26715). iOS ne la pose pas : une reprise faite depuis un iPhone n'est pas protégée du retour d'un autre appareil.

**Rétrocompatibilité (#9223).** Aucun événement ni champ ajouté. Un client d'avant garde son comportement tant que sa socket n'est pas née après la reprise. S'il a été relancé ou reconnecté depuis, sa jointure sans marque est tenue pour un retour.

**Limites.** Deux appareils à signature identique (deux navigateurs identiques, deux téléphones du même modèle logiciel) gardent le comportement d'avant : la lever demande une identité d'appareil déclarée par le client. Sur plusieurs nœuds, la comparaison suppose les horloges synchronisées, comme #26106.
