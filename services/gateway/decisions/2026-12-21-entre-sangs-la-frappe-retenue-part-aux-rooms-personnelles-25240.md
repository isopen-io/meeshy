## Entre Sangs, une frappe retenue part aux rooms personnelles des Sangs

**Date** : 2026-12-21 · **Issue** : #25240 (suite de #25217) · **Dimensions** : 1 (Sécurité), 13 (Complétude)

### Contexte

Le porteur a décidé que le mode fantôme ne s'applique pas au cercle de Sang (#25217).
La porte serveur de la frappe (`StatusHandler`) le contredisait : quand
`shouldShowTypingIndicator` rendait faux, le `typing:start` ne partait vers personne,
Sangs compris. La garde de source `trace-gate-blood-bond-guard` classait le site
`hors-sujet`, parce qu'il passait par le service de préférences.

### Décision

Une frappe a une **portée**, `room` ou `blood` (`socketio/typingBloodAudience.ts`) :

- **montrée** : la room de la conversation, sous la loi des cercles, comme avant ; aucune
  lecture de plus ;
- **retenue** : `ROOMS.user(id)` des seuls lecteurs que la loi des cercles et le blocage
  ADMETTENT, qui sont liés au sujet par le Sang (`bloodBondedAmong`, site unique, fermé :
  lien illisible ⇒ rien ne part) ET participants vivants de la conversation
  (`PARTICIPATION_VIVANTE`, lecture bornée, fermée elle aussi).

Le `typing:stop` suit la portée la plus large de la rafale, qu'elle soit explicite, due au
départ de la conversation ou à la déconnexion : quiconque a reçu un `start` reçoit le
`stop`. Les Sangs sont relus au moment du `stop`. La garde de source reconnaît désormais
`shouldShowTypingIndicator(` comme une entrée brute et `bloodTypingRooms` comme une entrée
du Sang. Une entrée composée du Sang n'est reconnue que si le module qui la définit lit
`bloodBondedAmong`.

### Alternatives rejetées

- **Émettre dans la room avec `except` de tous les non-Sangs.** Il faudrait connaître
  chaque occupant non-Sang, et la liste vaudrait par défaut « tout le monde reçoit » : un
  occupant manqué verrait une frappe retenue. Les rooms personnelles nomment ceux qui
  reçoivent, donc une omission tait au lieu de révéler.
- **Émettre par `socket.id`.** C'est faux sur plusieurs nœuds : un `socket.id` distant n'est
  pas adressable.
- **Mémoriser au `start` les Sangs atteints, pour le `stop`.** Cela ajoute un état par
  rafale, et la pastille reste bornée à 15 s de toute façon (voir ii).

### Conséquences

- (i) La portée la plus large se cumule **par socket**, pas entre les appareils d'un compte.
  Si le réglage change en cours de rafale sur deux appareils, la room peut garder une
  pastille jusqu'à 15 s. Aucune frappe ne fuit.
- (ii) Un Sang qui redescend sous le Sang, bloque le sujet ou est banni entre le `start` et
  le `stop` ne reçoit pas le `stop`. Sa pastille dure jusqu'à 15 s, comme dans la room.
- (iii) Une frappe retenue lit deux fois les niveaux et les comptes : `pairAccessAmong`
  puis `bloodBondedAmong`. Ces lectures sont à réemployer plus tard.
- (iv) Le sac de frappe d'une socket (`noteTypingIn`) porte maintenant aussi les frappes
  retenues. C'est interne à l'infrastructure : rien n'est servi aux clients.
- (v) Les conversations chiffrées de bout en bout ne sont pas couvertes par ce lot : la
  frappe y reste soumise à la loi d'avant.
