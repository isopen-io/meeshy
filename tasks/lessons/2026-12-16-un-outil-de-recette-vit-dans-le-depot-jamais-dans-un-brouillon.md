## Un outil de recette vit dans le dépôt, jamais dans le brouillon d'une session

**Constat (2026-12-16, #24166).** Les recettes d'appel de groupe en vidéo de #9084 et #9085 (2026-10-03), puis la recette multi-appareils de #11468, ont été faites avec un Chromium headless : caméra simulée, quatre contextes, comptes staging. Le script vivait dans le brouillon de sa session, et le brouillon s'efface au redémarrage. Deux mois plus tard, une session a commencé à écrire une NOUVELLE caméra synthétique dans l'app, et le porteur l'a arrêtée : « l'outil existe déjà, il faut documenter et ne plus recréer ».

**Règle.**
- Un outil qui a servi à une recette se VERSIONNE avant que la recette soit déclarée faite : `apps/web/scripts/recette/`, `apps/ios/scripts/…`. Son usage s'écrit dans le `CLAUDE.md` de l'application qu'il recette.
- Avant d'écrire un outil de test, chercher dans les commentaires des issues de recette (`gh issue view <n> --comments | grep -i chromium`). Le dépôt ne garde que ce qui a été versionné.
- Un outil de test n'entre jamais dans une livraison : il est hors de l'app (Chromium), ou compilé seulement en DEBUG (`-MeeshyCaptureFixture`).

**Outils en place** : `apps/ios/CLAUDE.md`, § « Recette d'appel avec de vrais flux vidéo, seul ou en groupe ».
