## 2026-12-28 : Rouvrir une publication ne la relit pas pendant cinq minutes, si la connexion a tenu (#26655)

**Contexte.** La fiche d'une publication ne se relisait pas tant que sa copie gardée avait moins de cinq minutes. Cette date ne prouvait rien : elle survivait à une coupure et à un lancement, avançait à chaque j'aime posé sur la publication, et ni une modification reçue ni un changement de langues ne l'annulait.

**Décision.** `PublicationReads` note la lecture elle-même. La fiche rouverte ne se relit pas si cette lecture a moins de cinq minutes, si le temps réel est resté connecté sans coupure depuis son départ, pour le même compte et les mêmes langues, et si aucun changement ni retrait n'est arrivé, même pendant l'aller-retour. Sinon la copie se peint tout de suite et une lecture part derrière. C'est la même règle que le web (D-286) et Android.
- Une publication servie par référence, copiée d'une source éphémère ou qui s'éteint se relit à chaque ouverture.
- **La salle du fil n'est plus quittée quand le fil quitte l'écran.** iOS était le seul client à la quitter. Le retrait ou la modification d'un ami n'atteignait alors plus l'appareil, et la copie gardée ne pouvait pas le savoir. Les écoutes de l'écran se coupent toujours. Les événements du fil continuent donc d'arriver pendant qu'il est fermé, comme pour la persistance.

**Coût assumé.** Le retrait ou l'audience resserrée d'un auteur qu'on ne suit pas n'est poussé qu'à la salle ouverte de la publication : le lecteur qui vient de la fermer peut la revoir cinq minutes au plus. La fiche relit après un lancement et après un passage en arrière-plan, qui coupe la connexion.
