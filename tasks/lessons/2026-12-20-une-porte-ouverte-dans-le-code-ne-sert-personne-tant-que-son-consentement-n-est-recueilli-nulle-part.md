## 2026-12-20 — Une porte ouverte dans le code ne sert personne tant que le consentement dont elle dépend n'est recueilli nulle part

**Date** : 2026-12-20 · **Lots** : #25213, #25222 (position masquée sauf Sang)
· **Mesuré** : production en lecture seule, 0 paire de Sang, 0 demande de Sang,
**0 accord au pacte** ; `BLOOD_LOCATION_ENABLED` absent.

### Ce qui s'est passé

Le porteur a tranché : le masquage de position coupe l'émission pour tous, sauf
pour le cercle de Sang. J'ai répondu que « le serveur sert déjà la position
continue à un Sang en fantôme ». La phrase décrivait le CODE : le verrou du Sang
(`services/relations/bloodLock.ts`) ouvre bien cette porte.

Elle était fausse pour un utilisateur. Le verrou exige
`bloodBundleAccepted && level === 'BLOOD' && !blocked`, et l'accord au pacte
(`RelationFeatureSetting.bloodBundleAcceptedAt`) n'est écrit par AUCUN client :
aucun écran ne le montre, aucun geste ne le recueille. La porte est ouverte et
personne ne peut la franchir. La mesure de production le confirme, zéro accord.

### La leçon

> **« Le serveur le fait déjà » se vérifie jusqu'au geste qui rend la condition
> vraie.** Une garde à trois conditions a trois producteurs. Lire la garde ne
> dit pas lequel existe. La question qui tranche est celle de l'AMONT : *qui
> écrit ce champ, depuis quel écran ?*

C'est la règle « qui AFFICHE ce qu'il élit ? » (Prisme, cycle 122) vue par
l'autre bout : là-bas une valeur calculée n'atteignait aucun lecteur, ici une
autorisation calculée n'a aucun demandeur.

### Comment l'appliquer

- Avant d'affirmer qu'un comportement est en place, chercher l'ÉCRIVAIN de
  chaque champ que sa garde lit (`grep` du nom du champ en écriture, sur la
  passerelle ET sur les trois clients), puis mesurer la population en base
  quand c'est possible.
- Dire « le code l'autorise, aucun parcours ne le déclenche » quand c'est le
  cas. Les deux moitiés sont des faits distincts.
- Rectifier dans le compte rendu suivant, en nommant la phrase fausse.
