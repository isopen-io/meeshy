## 2026-12-27 : Le retour d'un appareil coupé laisse l'appel à l'appareil choisi (#26712)

**Décision.** La socket qui TIENT l'appel et coupe y laisse, au `disconnecting`, la signature de son appareil (`cut`). Une jointure avec `takeOver`, le compte ayant décroché (ou étant l'appelant), inscrit dans la tenue l'appareil CHOISI, l'heure du geste et, s'il est encore absent du compte, l'appareil coupé à qui le geste a pris l'appel (`chosen.over`). Ensuite, un `call:join` sans `takeOver` ni `onRing` est écarté (`call:already-answered` marqué `takenOver`, socket ajoutée aux dépossédées) quand TOUT ceci est vrai :

1. le retour est DÉCLARÉ (`mediaConnectionKept`, que seul le retour d'une socket pose) ou RECONNU (sa signature est celle de `chosen.over`) ;
2. la socket est née après le geste (`handshake.issued`) ;
3. sa signature d'appareil (`user-agent`, `x-meeshy-platform`) n'est pas celle de l'appareil choisi ;
4. une socket du compte portant la signature choisie est prouvée présente dans la salle.

Le geste se retient AVANT l'éviction qu'il déclenche, et un geste suivant garde le revenant tant qu'il est absent.

**Pourquoi « reconnu » ne vaut que pour l'appareil COUPÉ.** iOS et les clients d'avant ne marquent pas leurs gestes : leur « Reprendre l'appel » et leur rejointe de reconnexion sont la même jointure sans marque. Un appareil écarté par un geste alors qu'il était connecté (puis passé en arrière-plan) n'a pas coupé en tenant l'appel : sa jointure sans marque peut être un geste, et garde le comportement d'avant (#9223). L'appareil qui a coupé en tenant l'appel et n'était pas revenu au moment du geste n'est reconnu qu'à la PREMIÈRE jointure de chaque socket, qui est sa rejointe de reconnexion : le « Rejoindre » d'iOS ne marque rien et part sur une socket déjà revenue, donc la jointure sans marque suivante de cette socket est admise comme avant et la socket signale de nouveau. Une socket neuve de cet appareil (seconde coupure) est de nouveau écartée.

**Pourquoi la signature.** Le protocole ne porte aucune identité d'appareil. Sans elle, l'appareil choisi qui se reconnecte pendant que la passerelle tient encore son ancienne socket serait pris pour le revenant et perdrait son appel. La durée de silence d'une socket ne tranche pas : une bascule de réseau se répare en moins d'un battement.

**Rétrocompatibilité (#9223).** Aucun événement ni champ ajouté. Un client d'avant n'est écarté que s'il revient après avoir coupé en tenant l'appel, ou s'il déclare lui-même son retour (`mediaConnectionKept`).

**Limites (#26733).** La règle ne reconnaît que les gestes marqués `takeOver` (web, Android, #26715) : une reprise faite depuis un iPhone n'est pas protégée. Quand la passerelle tient encore la socket coupée au moment du geste (coupure pas encore vue), seul un retour DÉCLARÉ est écarté : le web et iOS ne déclarent pas le leur. Deux appareils à signature identique gardent le comportement d'avant : la lever demande une identité d'appareil déclarée par le client. Sur plusieurs nœuds, la comparaison suppose les horloges synchronisées, comme #26106.
