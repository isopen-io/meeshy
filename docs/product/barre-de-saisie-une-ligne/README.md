# Barre de saisie sur une ligne — la vue arrêtée le 2026-12-17

> Planche du porteur, arrêtée le 2026-12-17. Elle **supersède** les lois 2, 3 et 5 de [`../barre-de-saisie-vue-finale.md`](../barre-de-saisie-vue-finale.md) et amende ses décisions 15 et 18. Ce qu'elle ne dit pas reste régi par ce document et par [`../panneau-d-ajout-vue-finale.md`](../panneau-d-ajout-vue-finale.md). L'ÉTAT des tâches vit dans les issues du jalon [#312](https://github.com/isopen-io/meeshy/milestone/312), jamais ici. La référence est iOS ; Android et web la reproduisent (#21965).

- Planche jouable (design canvas) : [`planche/`](planche/) — `Main.dc.html` (vue d'ensemble), `Ecran.dc.html` (le téléphone, un état par écran), `E*.dc.html` (un écran chacun), `canvas.json` (disposition). Un rendu en artifact existe (`https://claude.ai/artifact/C3UoRQ5o26wQEs7ZT6TZtP`) : éphémère et privé, ce dossier fait foi.
- **Contrainte du porteur : aucune fonction nouvelle, aucune fonction perdue.** Tout ce qui existe se range ; rien ne disparaît sans un autre chemin.
- **Conformité = disposition, hiérarchie, états et gestes.** Polices, rayons, verre et teintes viennent du design system de la plateforme.

## Les critères d'acceptation

Chaque ligne est un comportement vérifiable. Un lot ne ferme son issue que si chacune de ses lignes est tenue par un test (loi pure) ou une recette (simulateur, appareil), citée dans le commentaire de clôture.

### A. La ligne au repos (écrans 01, 02)

- A1. Au repos, la barre tient sur **une seule ligne** : `(+)` · champ [ micro · baguette · placeholder · emoji · @ · photo ]. Aucune rangée d'outils, aucun ⌄.
- A2. **Sans focus**, la place de la langue porte l'**icône photo** : toucher ouvre la caméra, l'appui long la photothèque.
- A3. **Avec le focus**, la pastille de langue (`FR`) remplace l'icône photo.
  - *Amendé le 2026-12-22 (#25933)* : le focus seul ne change aucun contrôle (@, effets, photo et micro restent) ; le champ gagne 20 % de hauteur. La pastille de langue arrive et les icônes du champ partent à la **première frappe** ; vider le champ les ramène.
- A4. La pastille de langue disparaît au-delà de **10 mots** (voir H).
- A5. **Retour** envoie quand le clavier alphabétique est là ; **Envoyer** paraît à droite du champ sans clavier ou avec le clavier/panneau d'emojis (décision 16 gardée, loi 11 et décision 19).
  - *Amendé le 2026-12-22 (#25938)* : au clavier, Retour va à la ligne s'il reste du texte non blanc après le curseur ; sinon il envoie.

### B. La ligne se libère quand le texte grandit (écrans 02 à 04)

Trois paliers, comptés sur le texte du champ :

- B1. **Court** (une ligne, ≤ 12 caractères dans la planche) : micro, baguette, emoji, @ et langue/photo sont dans le champ.
- B2. **Plus long** (> 12, tant que le champ n'est pas « très long ») : le **micro part**, la **baguette monte au-dessus de (+)**, l'**emoji devient le sticker à droite du champ**. @ et la langue restent dans le champ.
- B3. **Très long** (> 60 dans la planche) : **@ monte à son tour** au-dessus de (+), au-dessus de la baguette ; le champ ne contient **plus aucune icône**, seulement du texte. La langue est déjà partie (> 10 mots).
- B4. Le **compteur** de caractères (à 50 caractères de la limite, #22490) se pose au-dessus du bouton de droite (sticker ou Envoyer), hors du champ.
- B5. Les seuils sont des constantes nommées d'une loi pure ; le palier ne redescend pas pendant qu'on supprime un seul caractère au seuil (hystérésis d'un mot au moins, à fixer dans la loi et son test).

### C. Le bouton de droite : sticker ou Envoyer (décision 15 et 19)

- C1. Le **sticker** paraît à droite du champ selon le contenu : quand un mot appelle un emoji (sticker suggéré), ou quand le texte atteint le palier B2.
- C2. Il **cède sa place à Envoyer** sans clavier, ou quand le clavier/panneau d'emojis est ouvert.
- C3. Toucher le sticker ouvre la rangée d'emojis ; l'appui long ouvre le panneau d'emojis en grand.

### D. Réduire la barre (décision 15 amendée, écrans 06, 07)

- D1. Le glissé vers le bas réduit la barre en **icône de conversation**, mais **seulement** depuis `(+)`, Envoyer (quand il paraît) et le sticker — **jamais** depuis le texte.
- D2. Le glissé suit le doigt et s'annule si l'on relâche avant la fin (75–90 % de la course, directive des glissements de `apps/ios/CLAUDE.md`).
- D3. L'icône réduite porte un **point violet** dès qu'un contenu attend : réponse, texte, vocal, pièce jointe.
- D4. VoiceOver garde l'action nommée « Réduire ».

### E. La baguette (écrans 08 à 13)

- E1. **Toucher** ouvre un menu flottant (verre) : section **Protection** (Éphémère, Flou, Vue unique) à cocher directement ; **Apparition ›** et **En continu ›** ouvrent un sous-menu avec un retour ; un dernier item **« Tout effacer »** quand un effet est coché, et **« Récemment ici › »** qui ouvre les **3 dernières combinaisons** de la conversation : en toucher une l'applique aussitôt.
- E2. **Chaque item porte son icône**, dans le menu comme dans les sous-menus et les combinaisons récentes (icône du premier effet).
- E3. Seul un effet **à options** a une barre d'options : **Éphémère** (sa durée), posée dans la bande au-dessus du champ tant que le menu est ouvert et qu'il est coché.
- E4. **Appui long** : réapplique la **dernière combinaison** utilisée dans cette conversation, avec ses options, sans ouvrir le menu.
- E5. Une fois armé, le **détail paraît puis disparaît**, sans annoncer de délai (pas de « s'efface dans 3 s »). La baguette garde la couleur (orange si éphémère) et le **compte** des effets.
- E6. Les combinaisons récentes sont gardées **sur l'appareil, par conversation**.

### F. Emojis, stickers et mentions (écrans 14 à 17)

- F1. La **rangée d'emojis** paraît quand un mot appelle un emoji, ou au toucher de l'icône emoji (décision 18 amendée). Elle a un **(+) fixe à sa droite** qui ouvre le panneau d'emojis.
- F2. **Appui long sur l'emoji** : le panneau d'emojis en grand.
- F3. **Toucher @** : la rangée des personnes, chargée en défilant, filtrée par ce qui suit `@` ; ordre **membres, puis amis, puis les autres utilisateurs** si le contexte est public. **Sans** libellé « membres d'abord ».
- F4. **Contexte public** = conversation publique, post, réel, story publique, **communauté non privée**.
- F5. **Appui long sur @** : un menu (Liquid Glass sur iOS 26, matériau translucide d'iOS 16 à 25) des **10 membres les plus actifs** de la conversation, calculés sur l'appareil depuis les messages en cache ; le choix **insère le pseudo au curseur**. Dans une conversation à deux, ce menu n'a pas lieu d'être.

### G. Ajouter : (+), caméra, galerie (écrans 18 à 24, lois 2 et 3 remplacées)

- G1. **Toucher (+)** : le panneau d'ajout sous le champ (sa disposition reste celle de `panneau-d-ajout-vue-finale.md` et de #23181), avec une **poignée**.
- G2. **Glisser la poignée vers le haut** fait grandir le panneau en suivant le doigt ; la grille de la galerie s'allonge.
- G3. **Une fois le panneau au plus haut, continuer de glisser** laisse paraître **toute la galerie**, de façon continue et discrète (ni onglets ni bandeau, seulement la poignée et « Galerie »).
- G4. **Redescendre** ramène la galerie du panneau sous le champ.
- G5. **Appui long sur (+)** : la caméra, directement. La caméra garde trois chemins : appui long sur (+), icône photo (sans focus), tuile du panneau.
- G6. **À la première ouverture d'une conversation**, une **astuce** (une fois, gardée sur l'appareil) dit les appuis longs : (+) → caméra, micro → dicter puis relâcher, baguette → derniers effets, emoji → panneau en grand, @ → les plus actifs, glisser (+) vers le bas → réduire. Elle se pose **au-dessus** de la barre, sans la couvrir, « Compris » en tête. Elle part **seule au bout de 12 s** (sauf sous VoiceOver, où elle attend). Un toucher sur elle, « Compris » ou un glissé vers le bas la ferme avant (retour porteur du 2026-12-18 : elle ne partait pas seule, et « Compris » sortait de l'écran).

### H. La langue d'envoi (décision du 2026-12-17)

- H1. Huit mots suffisent à détecter la langue. À **10 mots**, la langue détectée — ou celle choisie par l'utilisateur — est **figée**, et la pastille de langue disparaît.
- H2. La langue se change ensuite **en modifiant le message**.

### I. Le vocal (écrans 25 à 29)

- I1. **Maintenir le micro** : la **rangée entière** ((+), champ, bouton de droite) devient **une longue capsule translucide** qui scintille sous le doigt, avec le point rouge, le compteur et l'onde ; **relâcher envoie aussitôt** ; **glisser jusqu'au bord droit annule** (indice « Glisser pour annuler » au bord, une haptique au franchissement) ; glisser vers le haut verrouille en mains libres, et la rangée revient. *(Retour porteur, #24624 : remplace « la bande devient une onde en miroir, glisser hors du micro annule » pour la phase de MAINTIEN seulement ; la prise mains libres garde la bande d'I2.)*
- I2. **Toucher le micro** : la **même vue** dans la bande, sans tenir. Le micro **quitte le champ** ; le **point rouge du compteur devient ■**.
  - *Amendé le 2026-12-28 (#26781)* : le temps qui reste avant le plafond se lit sur un **anneau autour du ■**, plus sur une barre ; pendant le maintien (I1), c'est un **cercle plus grand autour du point rouge** qui clignote. Orange et « encore N s » sur les dix dernières secondes.
- I3. *(Retirée le 2026-12-19, #24927.)* Pendant l'enregistrement, **(+) reste (+)** : le ■ du spectre arrête déjà la prise, un × à gauche du champ le doublait.
- I4. Le champ reste **libre** : on y écrit pendant l'enregistrement (placeholder « Écrire… »).
- I5. L'icône photo (ou l'appui long sur (+)) ajoute une **photo ou une image** de la photothèque, qui se pose au-dessus de la bande.
- I6. **Envoyer** paraît à droite **pendant toute la prise mains libres, clavier présent ou non** (directive du 2026-12-19, #24927) : il arrête l'enregistrement et fait partir le message.
- I7. **Toucher ■** arrête et fait de l'audio une **pièce jointe** du message, posée au-dessus du champ avec les images ; le texte reste dans le champ.
- I8. **Envoyer** fait partir l'audio, les images et le texte **ensemble**.
- I9. **Après l'arrêt, le micro ne revient pas tant qu'il y a du texte** : un message porte un seul vocal.
- I10. L'ancien bloc « Garder · corbeille » disparaît.
- I11. Sous la durée minimale, rien ne part. Sous « Réduire les animations », l'onde est fixe.
- I12. Avec un texte long (palier B2), le micro est absent ; aucun autre chemin n'est ajouté : le panneau d'ajout garde l'enregistrement audio.

### J. Transverse

- J1. **Chaque appui long a son action VoiceOver nommée** : un geste caché n'est jamais le seul chemin (loi 1).
- J2. Cibles de 44 pt, Dynamic Type, RTL (l'arabe dans la liste des langues).
- J3. Les décisions de placement sont des **lois pures** testées ; les vues ne font que les lire.
