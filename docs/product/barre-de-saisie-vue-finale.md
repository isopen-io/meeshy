# Barre de saisie : la vue cible

> **Proposition du 2026-12-05.** Elle porte sur la barre de saisie des messages (`UniversalComposerBar` sur iOS, ses miroirs Android et web). L'ÉTAT des tâches vit dans les issues du jalon [#312](https://github.com/isopen-io/meeshy/milestone/312), jamais ici. La référence est iOS.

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
4. *(Remplacée le 2026-12-06 par [`panneau-d-ajout-vue-finale.md`](panneau-d-ajout-vue-finale.md), #22411 : neuf onglets en bas — Récents · Galerie · Fichiers · Stickers · Sondage · Position · Contact · Emoji · Meeshy —, des filtres en haut ; le reste de la loi tient. Texte d'origine conservé :)* **(+) est le tiroir de tout ce qu'on ajoute.** Il se déforme en panneau à la place du clavier ; onglets balayables Récents · Stickers · Emoji · Plus (fichier, contact, position) ; pas d'onglet Caméra. Ce qu'on choisit rejoint la zone d'attachement au-dessus du champ, le tiroir reste ouvert, (+) porte le compte.
5. **Pendant une prise vocale, toute la plaque est l'enregistreur** : grand minuteur, onde pleine largeur, puis annuler · garder (vers les pièces jointes) · envoyer.
6. **Les glissements suivent le doigt et restent annulables.** Bas sur la barre : ferme le clavier ou le tiroir. Poignée du tiroir : haut il grandit, bas il se ferme. Horizontal dans le tiroir : change d'onglet. Micro maintenu : enregistre ; relâcher envoie, glisser à gauche annule, vers le haut verrouille.
7. **« Réduire les animations » garde l'intention** : onde fixe et minuteur, aucun morphing.
8. **Un hôte qui ne câble pas une porte ne la voit pas** (conversation, commentaires, story, aperçu de notification, réponse à un média).

## Les écrans

| # | Écran | Capture | Ce qu'il fixe |
|---|---|---|---|
| 1 | Repos | [`vues/Main.png`](barre-de-saisie-vue-finale/vues/Main.png) | deux rangées ; caméra en haut à droite ; micro dans le champ, langue à droite du champ, emojis rapides |
| 2 | Écriture | [`vues/Ecriture.png`](barre-de-saisie-vue-finale/vues/Ecriture.png) | compteur, protection armée rappelée en puce, bouton d'envoi |
| 3 | Tiroir d'ajout | [`vues/Tiroir.png`](barre-de-saisie-vue-finale/vues/Tiroir.png) | onglets, sélection multiple numérotée, zone d'attachement, compte sur (+) |
| 4 | Enregistrement | [`vues/Enregistrement.png`](barre-de-saisie-vue-finale/vues/Enregistrement.png) | plaque entière, trois issues |

## Les issues

| Issue | Sujet |
|---|---|
| #21961 | iOS : l'enregistrement vocal prend toute la plaque |
| #21962 | iOS : (+) se déforme en tiroir à onglets |
| #21963 | iOS : les glissements suivent le doigt et restent annulables |
| #21964 | Décision : rangée d'outils au repos, place de la caméra |
| #21965 | Android et web reproduisent la vue cible |

## Ce qui reste ouvert

- La pastille de langue dans le champ (écrans 1 à 3) n'a pas été tranchée par le porteur : aujourd'hui elle ferme la rangée d'outils (#9254).
- La décision de #21964 a été relayée en session ; elle attend la confirmation du porteur si ce n'est pas lui qui l'a donnée.
