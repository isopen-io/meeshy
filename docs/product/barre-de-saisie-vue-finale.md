# Barre de saisie : la vue cible

> **Proposition du 2026-12-05, révisée par le porteur le 2026-12-06** (lois 9 à 13, loi 4 remplacée). Elle porte sur la barre de saisie des messages (`UniversalComposerBar` sur iOS, ses miroirs Android et web). L'ÉTAT des tâches vit dans les issues du jalon [#312](https://github.com/isopen-io/meeshy/milestone/312), jamais ici. La référence est iOS.

- Sources des planches (une par écran) : [`barre-de-saisie-vue-finale/src/`](barre-de-saisie-vue-finale/src/)
- Captures : [`barre-de-saisie-vue-finale/vues/`](barre-de-saisie-vue-finale/vues/). Elles se régénèrent, aucune n'est posée à la main : `python3 docs/product/barre-de-saisie-vue-finale/build.py` puis `node docs/product/barre-de-saisie-vue-finale/capture.js`.
- Cadrage du canevas : [`barre-de-saisie-vue-finale/canvas.json`](barre-de-saisie-vue-finale/canvas.json)
- Un rendu en artifact a existé (`https://claude.ai/artifact/SbcFQQprW7Fmzcd7ZNfcSV`) : il est éphémère et privé, ce fichier fait foi.

**Conformité = disposition, hiérarchie, états et gestes.** Polices, rayons, verre et teintes viennent du design system de chaque plateforme ; les captures sont des schémas, pas une charte.

## Le constat (lu dans le code iOS le 2026-12-05)

- La barre affiche deux rangées et jusqu'à 12 contrôles en conversation.
- Trois features ont plusieurs portes : le vocal (micro du champ, tuile « Vocal » du panneau, bouton replié), les photos (porte de la rangée d'outils, grille des récents, sa tuile « + », poignée), l'emoji (bande rapide, tuile « Emoji », appui long).
- Les glissements décident à la levée du doigt (seuil de 80 pt sur la barre, loi `ComposerPanelHandleLaw` sur la poignée).
- Le panneau des pièces prend déjà la place du clavier, mais ses tuiles le referment pour ouvrir une feuille.
- L'onde d'une prise vocale faisait 28 pt de haut dans une capsule.

## Les lois

1. **Une feature, un chemin.** Un raccourci (appui long) peut doubler un chemin visible ; il n'est jamais le seul, et VoiceOver a toujours une action nommée.
2. **La rangée d'outils reste affichée, au repos comme en écriture** (décision relayée le 2026-12-05, #21964). Elle porte ce qui QUALIFIE l'envoi : éphémère, flou, vue unique, effets, compteur, repli.
3. **La caméra reste en haut à droite de la plaque, et l'appui long dessus ouvre la photothèque** (même décision). La porte « photothèque » de la rangée disparaît à son profit.
4. **(+) déplie le panneau d'ajout sous la barre, à la place du clavier** (remplacée le 2026-12-06 par [`panneau-d-ajout-vue-finale.md`](panneau-d-ajout-vue-finale.md), #22411, qui fait foi sur sa disposition) : neuf onglets EN BAS — Récents · Galerie · Fichiers · Stickers · Sondage · Position · Contact · Emoji · Meeshy —, des filtres EN HAUT propres à chaque onglet, une poignée de défilement rapide à droite qui annonce où l'on est. Ce qu'on choisit rejoint la zone d'attachement au-dessus du champ, le panneau reste ouvert, (+) porte le compte. *(Texte d'origine : « (+) est le tiroir de tout ce qu'on ajoute … onglets balayables Récents · Stickers · Emoji · Plus ; pas d'onglet Caméra. »)*
5. **Pendant une prise vocale, toute la plaque est l'enregistreur** : grand minuteur, onde pleine largeur, puis annuler · garder (vers les pièces jointes) · envoyer.
6. **Les glissements suivent le doigt et restent annulables.** Bas sur la barre : ferme le clavier ou le tiroir. Poignée du tiroir : haut il grandit, bas il se ferme. Horizontal dans le tiroir : change d'onglet. Micro maintenu : enregistre ; relâcher envoie, glisser à gauche annule, vers le haut verrouille.
7. **« Réduire les animations » garde l'intention** : onde fixe et minuteur, aucun morphing.
8. **Un hôte qui ne câble pas une porte ne la voit pas** (conversation, commentaires, story, aperçu de notification, réponse à un média).
9. **Pendant la saisie, la bande au-dessus du champ propose une dizaine d'emojis tirés du texte** (#22483). Rangée défilable, nourrie par les mots tapés ou dictés, sinon par les emojis les plus récents ; toucher un emoji l'insère au curseur. Elle occupe la bande où s'affichait le détail de l'éphémère, entre avec le rebond Meeshy, et sans aucune animation en mode économie d'énergie ou « Réduire les animations ».
10. **(@) se place juste AVANT la pastille de langue (FR), dans le champ** (#22484). Quand le texte est assez long pour les atteindre, (@) et (FR) se posent PAR-DESSUS le texte, en verre, sans le repousser. Taper « @ » ou toucher (@) ouvre, dans la même bande, une rangée de chips à défilement horizontal : avatar avec sa décoration et son cercle, point de présence (rien si le serveur ne sert pas la présence, loi de visibilité), nom donné dans les contacts de l'utilisateur connecté, sinon nom affiché. Ce qu'on tape après « @ » filtre la rangée. VoiceOver et TalkBack : action nommée « Mentionner ».
11. **À droite du champ, un seul sticker suggéré remplace les emojis rapides** (#22485). Il est choisi d'après le message en cours, sinon c'est le plus récent. Le toucher ouvre le panneau d'ajout sur l'onglet Stickers.
12. **Le détail d'une protection armée s'affiche quelques secondes, puis disparaît** (#22489) — « Vue unique armée », durée de l'éphémère, flou. Ensuite seul le code couleur de l'outil, dans la rangée, dit que la protection est armée. Sous « Réduire les animations », il disparaît sans animation.
13. **Le compteur de caractères n'apparaît qu'à 50 caractères de la limite** (#22490) et compte ce qui reste. Dépasser la limite ne bloque jamais la frappe : rien n'est tronqué ni refusé, seul l'envoi se désactive, et le compteur passe en négatif, dans la couleur d'erreur, jusqu'à ce que le texte repasse sous la limite.

**Priorité de la bande au-dessus du champ** : les mentions ouvertes, puis les emojis du texte, puis le détail temporaire d'une protection. Une seule chose l'occupe à la fois.

## Les écrans

| # | Écran | Capture | Ce qu'il fixe |
|---|---|---|---|
| 1 | Repos | [`vues/Main.png`](barre-de-saisie-vue-finale/vues/Main.png) | deux rangées ; caméra en haut à droite ; micro dans le champ, (@) juste avant (FR) ; un sticker (le plus récent) à droite du champ |
| 2 | Écriture | [`vues/Ecriture.png`](barre-de-saisie-vue-finale/vues/Ecriture.png) | bande d'emojis tirés du texte (loi 9) ; protection armée rappelée par la seule couleur de l'outil ; sticker suggéré ; envoi |
| 3 | Mentions | [`vues/Mentions.png`](barre-de-saisie-vue-finale/vues/Mentions.png) | chips horizontales dans la bande : avatar décoré et cerclé, présence, nom des contacts ; « @Ma » filtre (loi 10) |
| 4 | Texte long | [`vues/TexteLong.png`](barre-de-saisie-vue-finale/vues/TexteLong.png) | (@) et (FR) posés en verre par-dessus le texte (loi 10) ; compteur encore caché |
| 5 | Protection armée, détail | [`vues/ProtectionDetail.png`](barre-de-saisie-vue-finale/vues/ProtectionDetail.png) | le détail de l'éphémère dans la bande, quelques secondes (loi 12) |
| 6 | Protection armée, après | [`vues/ProtectionApres.png`](barre-de-saisie-vue-finale/vues/ProtectionApres.png) | détail disparu ; seule la couleur de la flamme le rappelle |
| 7 | Compteur à 50 restants | [`vues/CompteurProche.png`](barre-de-saisie-vue-finale/vues/CompteurProche.png) | le compteur apparaît et compte ce qui reste, « 47 » (loi 13) |
| 8 | Limite dépassée | [`vues/CompteurDepasse.png`](barre-de-saisie-vue-finale/vues/CompteurDepasse.png) | la frappe continue ; « −12 » en couleur d'erreur ; envoi désactivé |
| 9 | Sticker suggéré | [`vues/Sticker.png`](barre-de-saisie-vue-finale/vues/Sticker.png) | un sticker tiré du message (« anniversaire » → gâteau) ; le toucher ouvre l'onglet Stickers (loi 11) |
| 10 | Panneau d'ajout | [`vues/Panneau.png`](barre-de-saisie-vue-finale/vues/Panneau.png) | filtres en haut, neuf onglets en bas, poignée de défilement rapide, sélection numérotée, zone d'attachement, compte sur (+) (loi 4) |
| 11 | Panneau sur Stickers | [`vues/PanneauStickers.png`](barre-de-saisie-vue-finale/vues/PanneauStickers.png) | l'onglet Stickers ouvert par le sticker suggéré, filtres et poignée par pack |
| 12 | Enregistrement | [`vues/Enregistrement.png`](barre-de-saisie-vue-finale/vues/Enregistrement.png) | plaque entière, trois issues |

## Les issues

| Issue | Sujet |
|---|---|
| #21961 | iOS : l'enregistrement vocal prend toute la plaque |
| #21962 | iOS : (+) se déforme en tiroir à onglets |
| #21963 | iOS : les glissements suivent le doigt et restent annulables |
| #21964 | Décision : rangée d'outils au repos, place de la caméra |
| #21965 | Android et web reproduisent la vue cible |
| #22411 | Panneau d'ajout : neuf onglets en bas, filtres en haut (remplace la loi 4) |
| #22483 | Une rangée d'emojis tirés du texte dans la bande au-dessus du champ |
| #22484 | (@) avant la langue ; mentions en chips dans la bande |
| #22485 | Un seul sticker suggéré à la place des emojis rapides |
| #22489 | Le détail d'une protection armée s'efface après quelques secondes |
| #22490 | Compteur à 50 caractères de la limite ; dépasser désactive l'envoi sans bloquer la frappe |

## Ce qui reste ouvert

- La pastille de langue dans le champ (tous les écrans) n'a pas été tranchée par le porteur : aujourd'hui elle ferme la rangée d'outils (#9254).
- La décision de #21964 a été relayée en session ; elle attend la confirmation du porteur si ce n'est pas lui qui l'a donnée.
