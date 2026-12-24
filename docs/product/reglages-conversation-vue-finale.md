# Réglages d'une conversation : la vue finale

> **La cible que iOS, le web et Android doivent atteindre** pour les réglages d'une conversation, la durée de vie de ses messages et les traces dans le fil. Issue : #26338, chapeau #26333. **Validée par le porteur le 2026-12-24 avec trois changements, faits ici** : 24 h, 3 mois et 9 mois parmi les puces, 5 ans en durée libre, et un fond pour soi ou pour tous, image ou petite vidéo (#26356). Une directive postérieure la supplante, et c'est alors l'issue fermée qui fait foi. L'état des tâches vit dans les issues.

- Planche : [`reglages-conversation-vue-finale/planche.html`](reglages-conversation-vue-finale/planche.html), avec ses fonds `fonds.css`, peints par le peintre de l'application : `bun docs/product/reglages-conversation-vue-finale/fonds.mjs`.
- Captures : [`reglages-conversation-vue-finale/vues/`](reglages-conversation-vue-finale/vues/), régénérées par `node docs/product/reglages-conversation-vue-finale/capture.mjs`, jamais posées à la main.
- Témoins : `node --test docs/product/reglages-conversation-vue-finale/planche.test.mjs`

**Conformité = disposition, hiérarchie, états, gestes et textes.** Polices, rayons et teintes viennent du design system de chaque plateforme.

## Les lois

1. **Une seule page « Réglages »**, la même en privé et en groupe, ouverte à tout membre. Elle remplace l'onglet « Options » de la fiche.
2. **L'aperçu reste épinglé en haut** et suit chaque choix sans attendre : affichage, fond, accent, durée.
3. **Deux faces.** « Pour moi » ne change que mon écran. « Awa et moi » en privé, « Le groupe » en groupe, change la conversation. Une action se range dans la face de ceux qu'elle touche : « Supprimer pour moi » dans la première, « Bloquer », « Rendre obsolète » et « Supprimer pour tous » dans la seconde.
4. **Un choix s'applique dès qu'il est touché.** Pas de bouton « Enregistrer ». Seul un texte tapé se valide : titre, description, nom personnalisé, durée libre.
5. **Affichage** : Automatique, Bulles, Script, Focal, Résumé, puis Rivière en groupe. Une vignette dessinée par affichage, toutes visibles sans défiler.
6. **Le fond se choisit dans les deux faces.** « Fond », dans « Pour moi », ne change que mon écran. « Fond commun », dans « Awa et moi » ou « Le groupe », change celui de tous, et le mien avec. Mon choix personnel gagne toujours ; sa première vignette, « Commun », suit le fond de la conversation et n'est là que s'il y en a un. Puis Signature, deux modèles, Couleur, « Photo, vidéo ». « Tout voir » ouvre l'écran complet ; l'accent n'y est que pour moi. Il commence par « Automatique », puis les seize couleurs de la gamme.
7. **Une image ou une vidéo** vient du téléphone, de la caméra ou de la conversation. La vidéo dure 30 secondes au plus, tourne en boucle, sans le son. « Réduire les animations » et l'économie d'énergie montrent son image fixe. L'aperçu montre le fichier dès qu'il est choisi ; les autres le voient quand l'envoi est fini. En privé, une photo ou une vidéo commune demande d'être Amis ; dans une conversation chiffrée de bout en bout, le fond commun se limite aux modèles et aux couleurs. Ce qui n'est pas ouvert est absent.
8. **La traduction est un choix de chacun** : « Comme le réglage général », « Toujours traduire », « Toujours l'original » (`UserConversationPreferences.translationDisplay`, #26314). L'interrupteur « Traduction automatique » quitte les réglages du groupe ; le champ `autoTranslateEnabled` reste servi aux versions déjà installées.
9. **Le lien entre deux personnes se lit dans « Notre cercle »** : le cercle commun et sa date, ce que chacun accorde, ce que ce cercle ouvre, ce que le suivant ajouterait. « Tout voir » ouvre la feuille « Notre cercle » existante.
10. **« Je partage » et « Je reçois » ne montrent que ce que le cercle ouvre** (`RELATION_FEATURE_MIN_LEVEL`). Le reste est absent, jamais grisé. Les libellés sont positifs : un interrupteur allumé laisse passer.
11. **La durée de vie** : Désactivée, 30 min, 1 h, 12 h, 24 h, 7 j, 1 mois, 3 mois, 9 mois, 1 an, et une zone libre en minutes, de 1 minute à 5 ans. La valeur en clair suit la frappe, sur deux unités au plus (an de 365 jours, mois de 30 jours, jour, heure, minute), avec « ≈ » quand le compte ne tombe pas juste. Le bouton rond n'apparaît que si la valeur tapée est valable et différente de celle en vigueur.
12. **Qui peut changer quoi.** En privé, les deux personnes. En groupe, la durée, le fond commun et les permissions reviennent aux admins et au créateur ; les modérateurs gardent titre, description et images. Les autres voient les mêmes lignes à la même place, sans chevron ni interrupteur.
13. **L'écran n'explique ni l'envoi, ni la conservation** (règle générale, `CLAUDE.md` racine, #26346). Ce texte est dans les conditions d'utilisation (#26347), relu sur la planche. L'écran n'écrit pas non plus qu'un message est effacé.
14. **Une trace a l'allure d'une arrivée** : l'heure, puis une capsule grise. Une ligne par personne et par geste, avec son compte à partir de deux. Elle suit la durée de la conversation ; sans durée, elle reste.
15. **L'en-tête du fil rappelle la durée** par un sablier et sa valeur, repli compris. Le toucher ouvre la durée. Désactivée : rien. Le sablier dit la conversation, la flamme reste au message éphémère.
16. **Un échec se voit.** Hors ligne, la puce revient sur la durée réelle, une note le dit et propose « Réessayer ». Le choix n'est pas mis en file.
17. **Accessibilité.** Texte agrandi : les puces passent à la ligne, la valeur descend sous son nom, l'interrupteur reste au bord. Arabe : tout se retourne, cercle compris.

## Où va ce qui existe déjà

La référence est iOS. Rien ne se perd ; chaque plateforme part de sa propre liste dans son issue.

| Aujourd'hui | Demain |
|---|---|
| Onglet « Options » : Nom personnalisé, Favori, Épingler, Catégorie, Étiquettes, Archiver, Quitter le groupe, Supprimer pour moi | Pour moi |
| Onglet « Options » : Fond de la conversation ; feuille « Fond et accent » (Affichage, Modèles, Couleur unie, Photo, Mon accent) | Pour moi, sous l'aperçu ; la feuille reste derrière « Tout voir ». « Fond commun » est nouveau |
| Onglet « Options » : Muet, Mentions seulement | Pour moi, une seule ligne « Notifications » : Toutes, Mentions, Aucune |
| Onglet « Options » : Sa batterie | Awa et moi, « Je reçois » |
| Onglet « Options » : Rendre obsolète | Awa et moi, ou Le groupe |
| Profil et feuille « Notre cercle » : niveaux, partages, blocages Bring, talkie et « ensemble » | Awa et moi ; le profil garde ses accès |
| Réglages du groupe : bannière, avatar, titre, description, qui peut écrire, mode annonce, mode lent, membres, bannis, Supprimer pour tous | Le groupe |
| Réglages du groupe : Traduction automatique | Retiré, voir la loi 8 |
| Écran « Chiffrement » | Une ligne « Chiffrement » dans les deux cas, qui ouvre cet écran |

## Les textes

| Cas | Texte |
|---|---|
| Durée hors limites | 5 ans maximum — 1 min minimum |
| Vidéo trop longue, là où l'appareil ne sait pas la couper | 30 s maximum |
| Fond en cours d'envoi | Envoi du fond, 62 % — Annuler |
| Fond, hors ligne | Pas de connexion. Le fond n'a pas changé. — Réessayer |
| Hors ligne | Pas de connexion. La durée reste sur 1 h. — Réessayer |
| Avis du fil | Awa a réglé la durée de vie sur 1 h — Awa a changé le fond — Awa a rétabli le fond d'origine |
| Traces | Awa a épié la conversation · 3 fois — Kofi a fait une capture d'écran — Kofi a enregistré l'écran |

Les phrases du lien restent à la première personne (« J'accorde », « Je partage avec Awa ») : elles évitent de mêler le « tu » des cercles et le « vous » des réglages.

## Composants du kit

Faces et notifications `MeeshySegmented` (K03), puces `MeeshyChipRow` (K04), curseurs `MeeshyLabeledSlider` (K05), lignes `MeeshyToggleRow` (K06), pastilles `MeeshyColorDots` (K07), zone libre `MeeshyField` (K08), vignettes `MeeshyTileStrip` (K19), cercle `MeeshyCircleScale` (K33), cartes `MeeshyGroupCard` (K43), titres `MeeshySectionHeader` (K44), échec `MeeshyNote` (K46).

## Les vues

### En privé

| Vue | Ce qu'elle montre |
|---|---|
| ![R1](reglages-conversation-vue-finale/vues/R1.png) | **R1 · « Pour moi ».** Ces choix ne changent que mon écran. La vignette « Commun » suit le fond choisi à deux ; elle n'est là que s'il y en a un. |
| ![R2](reglages-conversation-vue-finale/vues/R2.png) | **R2 · « Awa et moi ».** Notre cercle d'abord, puis la durée des messages, le fond pour nous deux, ce que je partage et ce que je reçois. Un partage que notre cercle n'ouvre pas n'apparaît pas. |

### En groupe

| Vue | Ce qu'elle montre |
|---|---|
| ![R3](reglages-conversation-vue-finale/vues/R3.png) | **R3 · « Le groupe », vu par un admin.** Tout ce qui existe déjà est là, plus la durée, le fond du groupe et le chiffrement. Ici, une vidéo de 12 secondes, muette et en boucle. Le créateur a en plus « Supprimer pour tous ». |
| ![R4](reglages-conversation-vue-finale/vues/R4.png) | **R4 · « Le groupe », vu par un simple membre.** Les mêmes lignes à la même place, à lire seulement. « Pour moi » lui reste entièrement ouvert. |
| ![R5](reglages-conversation-vue-finale/vues/R5.png) | **R5 · « Pour moi », en groupe et en sombre.** Rivière et « Mentions » n'existent qu'en groupe. Ici, un accent Corail et une photo : mes bulles et l'aperçu suivent. |

### Chaque affichage, avec le même échange

| Vue | Ce qu'elle montre |
|---|---|
| ![A1](reglages-conversation-vue-finale/vues/A1.png) | **A1 · Bulles.** Mes messages à droite, les autres à gauche. |
| ![A2](reglages-conversation-vue-finale/vues/A2.png) | **A2 · Script.** Sans bulle : un nom, puis le texte. |
| ![A3](reglages-conversation-vue-finale/vues/A3.png) | **A3 · Focal.** Le message lu grandit, ses voisins reculent. |
| ![A4](reglages-conversation-vue-finale/vues/A4.png) | **A4 · Résumé.** L'essentiel, puis « Reprendre le fil ». |
| ![A5](reglages-conversation-vue-finale/vues/A5.png) | **A5 · Rivière, en groupe seulement.** Un couloir par personne. |
| ![A6](reglages-conversation-vue-finale/vues/A6.png) | **A6 · Bulles, photo et accent Lagon.** Le fond, l'accent et l'affichage se combinent. |

### Le fond en grand

| Vue | Ce qu'elle montre |
|---|---|
| ![B1](reglages-conversation-vue-finale/vues/B1.png) | **B1 · Pour moi : « Fond et accent ».** Une image ou une vidéo vient du téléphone, de la caméra ou de la conversation. Deux curseurs la voilent et la floutent, et l'aperçu reste en haut. |
| ![B2](reglages-conversation-vue-finale/vues/B2.png) | **B2 · Pour nous deux : « Fond commun ».** Le même écran, sans l'accent, qui reste à chacun. Ici, une vidéo de 12 secondes. |
| ![B3](reglages-conversation-vue-finale/vues/B3.png) | **B3 · Pendant l'envoi.** L'aperçu montre déjà le fichier choisi. On peut annuler. |
| ![B4](reglages-conversation-vue-finale/vues/B4.png) | **B4 · Sans connexion.** Le fond n'a pas changé pour les autres, et l'écran le dit. |

### Le lien entre nous

| Vue | Ce qu'elle montre |
|---|---|
| ![L1](reglages-conversation-vue-finale/vues/L1.png) | **L1 · Simple connaissance.** Le cercle n'ouvre presque rien. « Je partage » et « Je reçois » ne s'affichent pas encore. |
| ![L2](reglages-conversation-vue-finale/vues/L2.png) | **L2 · Sang, des deux côtés.** Tout est ouvert. La liste « Je partage » s'allonge d'elle-même. |

### La durée de vie des messages

| Vue | Ce qu'elle montre |
|---|---|
| ![D1](reglages-conversation-vue-finale/vues/D1.png) | **D1 · On tape une durée.** La valeur en clair suit la frappe. Le bouton rond l'applique ; d'ici là, « 1 h » reste en vigueur. |
| ![D2](reglages-conversation-vue-finale/vues/D2.png) | **D2 · Elle est appliquée.** Aucune puce ne correspond, aucune n'est choisie. Quand le compte ne tombe pas juste, « ≈ » le dit. |
| ![D3](reglages-conversation-vue-finale/vues/D3.png) | **D3 · Trop long.** La limite prend la place de la valeur, et rien ne s'applique. |
| ![D4](reglages-conversation-vue-finale/vues/D4.png) | **D4 · Sans connexion.** Le choix n'est pas passé : l'ancienne durée reste cochée et l'écran le dit. |

### Dans la conversation

| Vue | Ce qu'elle montre |
|---|---|
| ![F1](reglages-conversation-vue-finale/vues/F1.png) | **F1 · Un groupe : le réglage et les traces.** Une seule ligne par personne et par geste, avec son nombre, à la même place qu'une arrivée. Toucher le sablier du haut ouvre la durée. |
| ![F2](reglages-conversation-vue-finale/vues/F2.png) | **F2 · En privé, en-tête ouvert, en sombre.** Quand l'en-tête montre le nom, la durée passe dessous. |

### Les cas difficiles

| Vue | Ce qu'elle montre |
|---|---|
| ![E1](reglages-conversation-vue-finale/vues/E1.png) | **E1 · Texte agrandi.** Rien n'est coupé : les puces passent à la ligne et les valeurs descendent sous leur nom. |
| ![E2](reglages-conversation-vue-finale/vues/E2.png) | **E2 · En arabe.** Tout se lit de droite à gauche, cercle et puces compris. À faire relire par une personne arabophone. |
