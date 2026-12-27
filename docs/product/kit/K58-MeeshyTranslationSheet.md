# K58 · MeeshyTranslationSheet

**À quoi ça sert.** Choisir la langue d'un contenu, voir où en est une demande et la relancer. C'est la seule feuille de traduction de Meeshy : la même pour un message, un vocal, un post, un réel, un commentaire et une story (#26313).

**Où.** Appui long sur K51 `MeeshyTranslationMark`, ou « Traduire » dans le menu du contenu.

## Ce qu'elle montre, dans cet ordre

| Bloc | Quand | Geste |
|---|---|---|
| Original | toujours, si la langue est connue | montre l'original |
| « Transcrire » | une voix sans texte, si le moteur le permet | demande la transcription, puis la traduction |
| « Corriger la langue parlée » | l'hôte sait le faire | ouvre le choix de langue |
| Disponibles | une version est déjà là | la montre, sans nouvelle demande |
| En cours | une demande tourne | aucun ; l'étape et l'avancement, réel ou indéterminé |
| Traduire en | les échecs, puis la langue de l'interface, puis celles du profil | demande, ou « Réessayer » sur la rangée |
| Une phrase de refus | hors ligne, chiffré, protégé, supprimé | aucun |
| Une phrase de confidentialité | une demande est possible | aucun |
| « Traduction incorrecte » | une traduction est affichée | signale sans envoyer le contenu |
| Toutes les langues | le moteur sait en servir d'autres | recherche sans accent ni casse |

Un bloc vide n'existe pas. Rien n'est grisé.

## La règle

Une seule loi dit les rangées : `resolveTranslationSheet` (`packages/shared/utils/translation-sheet.ts`), vecteurs `packages/shared/fixtures/reading-modes/translation-sheet.vectors.json`. Les trois plateformes lisent ces vecteurs. Le composant ne décide rien : l'hôte lui donne les noms de langues et les phrases.

## Forme

- Fenêtre : K15 `MeeshyAnchoredSheet`, hauteur au contenu, surface `theme` (ou `dark` sur un média). Largeur maximale 560.
- Rangée : 44 au moins, nom de la langue en taille corps, détail en légende. La version affichée est cochée ET en gras, jamais signalée par la seule couleur.
- Avancement : K09 `MeeshyProgressRing`, 24. Phrases : K46 `MeeshyNote` compacte. Recherche : K08 `MeeshyField`. Chargement : trois K38 `MeeshySkeleton`.

## Accessibilité

- Chaque bloc porte un titre et une liste. La version affichée est annoncée « actuelle ».
- « Réessayer » dit la langue : « Réessayer en français ».
- Texte agrandi : les noms passent à la ligne, rien n'est tronqué. Arabe : miroir complet.

## États du catalogue

`offre`, `prete`, `en-cours`, `echec`, `partielle`, `voix`, `appareil`, `hors-ligne`, `chiffre`, `chargement`, `sur-media`.

Captures : `captures/web/MeeshyTranslationSheet/` (tuiles claires et sombres, feuille ouverte sur téléphone, arabe, texte agrandi, écran large).
