# L'écran de l'agent Meeshy tient la dernière intention, et finit ses gestes même fermé (2026-12-26, #24284, #24282)

**Décision.**
- **Trois couches affichées dans cet ordre** : ce que le serveur a servi, les réglages en attente, l'interrupteur demandé. Une réponse tardive ne remplace que la première : elle ne rallume jamais un agent coupé.
- **Un geste s'achève même si l'écran se ferme** (`NonCancellable`) : couper puis revenir en arrière coupe. Il se tait si le compte a changé entre-temps.
- **`OPENING` avant `LOADING`** : tant que le cache se lit, l'écran ne montre rien ; le squelette n'apparaît que sans cache.
- **La rangée des Réglages n'a pas de sous-titre.** Comme sur iOS, sa phrase est dite par le lecteur d'écran (`onClickLabel`, `agent_a11y_row_hint`), pas affichée.
- **« Généré par IA » suit une seule règle** (`AgentGeneratedMark`), pour la bulle, la rangée plate, la Rivière et TalkBack. L'ancienne grammaire (`agentGrammar`) n'est pas montée.
- **Un refus « indisponible » sur un réglage dit que le changement n'a pas été enregistré**, comme le web : l'agent est déjà activé, le dire « pas activé » serait faux.

**Preuve.** `AgentSettingsViewModelTest`, `AgentSettingsComposeTest` (`:feature:settings`) ; `AgentGeneratedLabelTest` (`:sdk-ui`) ; `RiverBubbleContentTest` (`:feature:chat`).
