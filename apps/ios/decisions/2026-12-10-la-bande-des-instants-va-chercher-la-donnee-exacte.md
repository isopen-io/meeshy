## 2026-12-10 : la bande des Instants va chercher la donnée exacte, et le message suit la zone de saisie (#23188)

**Contexte.** Retour du porteur sur la vue Instant d'iOS : les stickers ne prennent pas en compte ce qu'il saisit, le champ Message doit se préremplir et suivre la zone de saisie, et les icônes des champs doivent récupérer la donnée exacte (le lieu sur la carte déplaçable, la batterie et sa charge, la température, la distance jusqu'à un point de destination posé sur la carte). Mesuré : les icônes étaient décoratives, le Message venait de la seule famille Texte, les gabarits heure et date lisaient l'ouverture de la feuille, la batterie ne disait pas la charge, la saison ignorait l'hémisphère.

**Décision** (prise par la session, à infirmer par le porteur).
1. **Le champ Message montre le brouillon de la zone de saisie et le suit à chaque frappe** tant que l'auteur ne l'a pas réécrit dans la bande ou dans la famille Texte. Effacé, il revient au brouillon ; toucher son icône le resynchronise. Les gabarits de texte et les Instants de Mee écrivent ce même message. Le brouillon voyage par `StickerFlatHost.draft`, posé par la feuille et par le panneau d'ajout.
2. **L'icône d'un champ est un bouton quand on sait remplir le champ** (`StickerInstantFetch`), sinon un repère que VoiceOver tait. L'heure, la date, la saison, la batterie et le modèle se relisent sur l'appareil à l'instant du toucher.
3. **La batterie dit son niveau et, sur le secteur, un éclair** (« 42 % ⚡ ») : le symbole se lit dans toutes les langues et tient dans un sticker.
4. **La saison suit l'hémisphère du fuseau**, la même règle que le sticker du moment (#23125).
5. **Le lieu et la destination de « Distance de » se posent sur la carte du compositeur** (`LocationPickerView`, déjà injectée dans la feuille). Le lieu choisi devient le lieu de la feuille (gabarits de lieu compris) et remplace la saisie. La distance se mesure à vol d'oiseau depuis le lieu, sinon depuis le lieu le plus proche que l'appareil trouve, et s'écrit dans les unités de l'auteur. Sans point de départ connu, rien ne s'écrit.
6. **Un lieu TAPÉ au clavier n'entre pas dans les gabarits de lieu** : ils posent un objet de lieu qui porte des coordonnées, qu'un mot ne donne pas. Il entre dans la bande et dans les Instants de Mee.
7. **L'heure et la date saisies s'écrivent dans les gabarits** ; une heure lisible (« 15:30 », « 9 h 05 », « 3:30 PM ») déplace aussi les aiguilles du cadran, une heure illisible s'écrit sans les bouger.
8. **La température et la météo se lisent au toucher de leur icône chez Open-Meteo** : service ouvert, sans compte ni clé ; la position part arrondie au dixième de degré (une dizaine de kilomètres), sans identifier l'appareil. Le choix de la source est posé au porteur (carte de décision du fil) ; Open-Meteo est la recommandation parce qu'elle marche sans réglage, et que son usage gratuit suit la même règle que NLLB (#9227) : à remplacer avant toute monétisation. WeatherKit demanderait d'activer la capacité dans le portail Apple Developer.

**Conséquences.**
- La position n'est lue qu'au geste (distance, météo), jamais à l'ouverture. La localisation approximative est déjà déclarée pour le fonctionnement de l'app (`PrivacyInfo.xcprivacy`).
- Les Instants du CATALOGUE restent des films au texte dessiné : ils n'écrivent pas encore la bande. C'est #22816, le lot suivant.
- La loi du moment peut désormais recevoir une météo connue (#23180).
- Témoins : `StickerInstantBandTests` (MeeshyUI), `StickerWeatherReadingTests` (SDK), `StickerFlatShelfTests` (préremplissage), `ComposerStickerShelfCatalogueTests` et `StickerSheetHasOneMountSiteTests` (app).
