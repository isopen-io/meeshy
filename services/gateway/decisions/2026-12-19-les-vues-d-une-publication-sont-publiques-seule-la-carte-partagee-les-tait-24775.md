## 2026-12-19 : les vues d'une publication sont publiques ; seule la carte partagée en inbox les tait (#24775)

**Décision du porteur, 2026-12-19.** Le nombre de vues d'une story, d'un post ou d'un réel n'est pas un secret. Le masquer aux non-auteurs n'a jamais été le but. Le but est de **ne pas surcharger la carte d'un contenu envoyé dans une conversation** : sur cette carte, le compteur ne paraît que pour l'auteur.

**Conséquences :**
- La passerelle sert les compteurs de lecture à tout lecteur, comme avant #24842. Les PR #24842 et #24848 sont annulées par revert : la loi `viewStats.ts`, le filtrage des émissions socket, le filtrage de la fiche admin et la somme du son restreinte au lecteur disparaissent.
- La règle « la carte d'un contenu partagé ne montre les vues qu'à son auteur » vit dans les **clients** (iOS, Android, web : `viewerId == ownerId`), au rendu de la carte, et nulle part ailleurs.
- **Un son compte les écoutes, les vues et les utilisations de TOUTES les publications qui l'emploient**, et remonte ces totaux quand ils sont disponibles (`playCount` est la somme des `viewCount` de ses publications, `postCount` le nombre de ses utilisations).
- La liste nominative des spectateurs reste servie par sa route dédiée (auteur, ou admin avec trace d'audit) ; cette décision ne la touche pas.

Issues classées par cette décision : #24775, #24839, #24840, #24846, #24847, #24852.
