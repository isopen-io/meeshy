# Le (i) de l'assistant du Kernel n'éclaire que deux décisions (2026-12-25, #23876)

**Décision.** Sur Android, l'assistant de création n'offre son (i) que sur l'étape du code (`kernel_setup_info_code`) et sur celle du consentement (`kernel_setup_info_consent`). iOS l'offre sur toutes les étapes sauf la présentation.

**Pourquoi.** Le budget de verbosité de `android:feature/kernel` est de 7 explications et de 5 libellés de plus de 80 caractères ; il ne se relève pas (#17584). Les huit textes d'iOS le doublaient. Les deux gardés éclairent un choix : quel code prendre, et ce que coûte de l'oublier. Les autres répétaient l'écran ou décrivaient une attente.

**Ce qui change encore par rapport à iOS.**
- Le pavé du code propre d'un dossier n'a plus de sous-titre : un code trop court se dit au refus.
- « Prêt » montre comment ajouter avec la phrase de la présentation (`kernel_intro_adding_body`), pas avec `kernel.home.addHint`.
- Le libellé du bouton (i), lu par TalkBack seul, s'appelle `kernel_setup_a11y_info`.
- `kernel.setup.categories.body` est raccourci en français dans le catalogue partagé : iOS le reçoit aussi.

**Écarté.** Renommer les clés pour échapper au compte ; relever le budget.

**Preuve.** `KernelSetupJourneyTest` : le (i) est présent sur ces deux étapes et absent des autres. `node scripts/check-verbosity-native.mjs`.
