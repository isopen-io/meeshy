## 2026-12-15 : la carte dit où l'on est et ne montre que ce qui sert à l'instant ; le talkie se voit sur tout le bloc ; le Bring ne compte plus (#24074, #24075, #24076)

**Contexte.** Demande porteur du 2026-12-15 : une carte fluide, des informations au bon endroit et jamais répétées, des dessins plus petits à la bonne densité, « montrer ce qu'il faut à chaque instant », et un titre de lieu imprimé sur la carte selon le zoom. Le talkie du profil perd son gros bloc et son spectre s'agrandit quand on parle ; sur la fiche de carte, le spectre occupe tout le bloc. Le compte « n/M » du Bring disparaît : une pastille « 1 » quand il n'en reste qu'un. iOS est la référence : Android et le web reproduisent les valeurs ci-dessous.

**Décision.**

1. **Titre de lieu** (`UnifiedMapPlaceTitle`, `UnifiedMapPlaceTitler`, `UnifiedMapPlaceTitleView`). Le grain se lit au RAYON du cadre (la moitié de la plus grande étendue visible, en km) : il ne dépend ni de l'écran ni de la latitude.

   | rayon | grain | champ du géocodage | zoom indicatif (téléphone) |
   |---|---|---|---|
   | ≥ 2 000 km | continent (en mer : l'océan) | `isoCountryCode` → `Locale.Region.continent` (UN M.49 ; les Amériques en Nord « 003 » et Sud « 005 »), nommé dans la langue de l'app | ≤ 3 |
   | 400 à 2 000 km | pays | `country` | 4 à 7 |
   | 60 à 400 km | région | `administrativeArea`, sinon `subAdministrativeArea` | 8 à 10 |
   | 6 à 60 km | ville | `locality`, sinon `subAdministrativeArea` | 10 à 13 |
   | 0,8 à 6 km | quartier ou arrondissement | `subLocality` | 13 à 16 |
   | < 0,8 km | rue, avec son numéro (#24117) | `subThoroughfare` + `thoroughfare`, le numéro avant la rue là où le pays l'écrit ainsi (FR, US, GB…), après ailleurs ; sans rue, le lieu d'intérêt (`areasOfInterest[0]`) | ≥ 16 |

   Repli quand un grain n'a pas de nom : le grain plus LARGE le plus proche (quartier absent : la ville ; rue absente : le lieu d'intérêt, rangé juste au-dessus d'elle), puis, sans rien de plus large, le plus fin le plus proche ; en mer, l'étendue d'eau. Géocodage inverse du CENTRE, 400 ms après que le cadre s'est posé ; un cadre plus récent annule l'attente du précédent et une réponse en retard ne se publie pas. Mémoire par maille (10°, 1°, 0,25°, 0,05°, 0,01°, 0,002°, 0,0005° selon le grain), bornée à 120 mailles. Hors ligne ou en échec, le dernier titre reste : ni vide, ni attente affichée. Le titre est posé dans la rangée de tête, centré, à même la carte : 20 pt gras (`heavy`), une ligne, réduit jusqu'à 70 %, un contour de 1 pt et une ombre de 4 pt de la teinte opposée ; clair sur le satellite et en sombre, foncé sur le plan clair ; il ne prend pas le doigt, VoiceOver le lit comme en-tête. Un changement de nom est un fondu de 200 ms (aucun sous « Réduire les animations »).

2. **Loi du chrome** (`UnifiedMapChrome`). Le titre, la sortie et les bannières d'état sont toujours là. Pendant que le DOIGT déplace ou zoome la carte (un cadrage posé par l'app ne compte pas), le reste s'estompe à sa place — fondu de 120 ms à l'aller, 220 ms au retour, sans remise en page — et ne prend plus ni le doigt ni la voix.

   | pièce | repos | geste | fiche personne | ma fiche | zone | recherche |
   |---|---|---|---|---|---|---|
   | titre, sortie, bannières | oui | oui | oui | oui | oui | oui |
   | « qui me voit » | oui | estompé | oui | non | oui | non |
   | puces de type | oui | estompé | non | oui | oui | non |
   | rail d'avatars | oui | estompé | oui (#24115) | oui | non | non |
   | mode d'affichage | oui | estompé | non | oui | non | non |
   | fond de carte, ma position, outil d'équipe | oui | estompé | oui | oui | oui | non |
   | ma poignée repliée | oui | estompé | non | non | non | non |

   Priorité des situations : recherche, fiche d'une personne, zone, ma fiche, repos. La fiche ouverte (personne, moi) et la liste des zones restent pendant le geste : c'est le contenu demandé. iOS n'a pas de recherche de lieu sur la carte : la colonne vaut pour les clients qui en ont une.

3. **Rien de répété.** « Qui me voit » s'écrit « (œil) N » partout (capsule, ma fiche), « (œil barré) Personne » sinon ; VoiceOver garde « Visible par N personne(s) ». La capsule se retire quand ma fiche est ouverte ; ma poignée repliée ne redit pas le compte (elle ne dit que « Personne » ou pourquoi ma position manque). Ma fiche n'écrit plus la précision sous son titre (« Ce que je montre » la porte) ; les rangées « Qui me voit » et les personnes d'une zone n'écrivent plus le cercle à côté de l'avatar qui le porte (VoiceOver le dit) ; le trait de moi à la personne ne redit plus la distance, que la fiche porte en bouton d'itinéraire.

4. **Densité** (`UnifiedMapDensity`) : le dessin rapetisse, la cible reste à 44 pt.

   | élément | avant | après |
   |---|---|---|
   | boutons ronds du chrome (sortie, mode, fond, ma position, outil d'équipe, replier, fermer) | 44 pt, glyphe 20 | 36 pt, glyphe 18 |
   | action d'une fiche (Appeler, Écrire, Talkie, Bring ; Partager, Tout arrêter, Réglages) | disque 56 à 60 pt, colonne ≥ 88 pt, mot 12 pt | disque 36 pt, colonne 56 pt, mot 11 pt |
   | avatar d'une fiche | 48 pt | 40 pt |
   | pastilles d'une fiche | 28 pt | 22 pt |
   | rangée de personne (qui me voit, zone) | 64 pt, avatar 44 dans la zone | 52 pt, avatar 36 |
   | espace entre blocs et marge d'une fiche | 12 et 16 pt | 8 et 12 pt |
   | glyphe ⋯ | corps | sous-titre, cible 44 pt |

   Une rangée de signaux sans rien à dire ne se monte plus.

5. **Talkie** (`TalkieSpectrumField`). Sur le profil, le bloc n'a plus ni verre ni enveloppe. Tant que JE parle, le spectre de ma voix (les 120 bandes du registre, nourries par le micro) naît à 30 % depuis le bouton et s'agrandit jusqu'à tout le bloc, sous un voile à l'accent de 6 % (silence) à 22 % (pleine voix) ; l'orbe du bouton reste. Sur la fiche de carte, le même champ occupe toute la fiche, derrière son contenu. Sous « Réduire les animations » : niveau fixe (0,5), dessiné une fois, entrée en fondu. Le dessin vit dans son propre `Canvas` : la fiche ne se redessine pas.

6. **Bring** (`BringRemainingBadge`). Le compte ne s'écrit plus : 2 restants ou plus, ou sans limite, rien ; exactement 1, une pastille « 1 » sur l'icône (action du profil, fiche de carte, bouton de l'en-tête de conversation) ; 0, l'état d'avant (action grisée, son compteur discret et sa raison ; absente sur la fiche de carte). VoiceOver dit toujours le compte complet.

**Conséquences.**
- Aucune clé de catalogue ajoutée ni retirée.
- `MeeshyLabeledAction` (K32) ne descend pas sous 56 pt : la carte compose son action dense (`UnifiedMapCompactAction`) avec le disque du kit. Porter une taille dense dans le kit est un suivi côté SDK.
- Les sections de la feuille « Réglages de ma position » sont celles du profil et ne changent pas ici.
- Témoins : `UnifiedMapPlaceTitleTests`, `UnifiedMapChromeTests`, `BringRemainingBadgeTests`, `TalkieSpectrumFieldTests`, photos `MapChromePhotoTests`.
