# Fonds signature des conversations — sources de design

Onze fonds d'écran pour le fil de conversation, chacun en `clair/` et `sombre/`, du plus dense au plus épuré.

| densité | fonds |
|---|---|
| dense | `alphabets`, `facettes`, `prisme` |
| moyen | `bulles`, `voix`, `diffusion`, `trame`, `constellation` |
| léger | `plume`, `routes`, `aurore` |

Ces fonds sont livrés dans le pack Essentiels (#24350), installé d'office et non supprimable. `generateur/catalogue.py` les convertit au contrat `AppearanceDesign` (un fichier par fond, `packages/shared/design/appearance/wallpapers/signature/<clé>.json` ; le fil web ne charge que celui de son type), puis `packages/shared/scripts/compose-signature-wallpapers.ts` les pose dans le catalogue.

Fond par défaut de chaque type de conversation (`CONVERSATION_DEFAULT_WALLPAPERS`) : privée → Prisme, groupe → Bulles, publique → Constellation, globale → Routes, diffusion → Diffusion.

## Les calques

Chaque fond est fait de calques qui défilent à des vitesses différentes. C'est ce qui donne l'effet de profondeur sous les messages.

- `base.svg` : le dégradé, fixe, en 430 × 932, à étirer sur tout l'écran.
- `pres.svg` : une tuile transparente répétée. Elle défile à environ ×0,2 à ×0,28 de la vitesse des messages.
- `loin.svg` (Constellation seulement) : une seconde tuile, plus lente (×0,07).

Règles de dessin :
- l'encre est l'indigo de la marque, à 8 % d'opacité au plus sous le texte (Prisme clair est à 10 %) ;
- les lettres des alphabets sont converties en tracés vectoriels : le rendu ne dépend d'aucune police de l'appareil.

## Régénérer

Les scripts sont dans `generateur/` et demandent Python avec `fonttools`.

1. `glyphs.py` vectorise les lettres dans `glyphs.json`. Cette étape demande les polices DejaVu, FreeSerif et WenQuanYi.
2. Les fonds se régénèrent depuis ce dossier :

```bash
cd generateur && python3 make2.py ..
```

3. Les aperçus plein écran (1290 × 2796, `apercu.png` dans chaque variante) ne sont pas versionnés à cause de leur poids. Ils demandent Playwright :

```bash
node generateur/apercus.js docs/product/fonds-signature
```

La planche des dix écrans en mode Script et le prototype en profondeur sont sur le canevas de design : https://claude.ai/artifact/SQTyWKwTi8254fAr2FymFR
