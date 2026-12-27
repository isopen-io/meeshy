## La première ouverture du Kernel après un lancement referme les anciennes (#22782)

**Contexte.** Quitter le Kernel révoque sa session. Une app tuée avant l'envoi laisse la session ouverte, et son jeton, gardé en mémoire seulement, est perdu : plus personne ne peut la nommer.

**Décision.**
- La session dure **15 minutes glissantes** (`KERNEL_SESSION_TTL_MS`) : c'est la borne d'une session dont la révocation n'est jamais partie.
- `KernelSession.accountSessionId` note la session de compte qui l'a ouverte, déjà connue du serveur : aucun identifiant d'appareil de plus.
- `POST /me/kernel/unlock/finish` et `/setup/finish` acceptent `firstSinceLaunch: true`. Les sessions de la même session de compte sont alors refermées, dans la transaction de l'ouverture.

**Écarté : refermer à chaque ouverture.** Une app ouvre plusieurs sessions à la fois (son Kernel, la feuille d'ajout, un ajout en arrière-plan) : ouvrir la feuille couperait l'ajout en cours.

**Compatibilité.** Champ absent ⇒ comportement d'avant. Une session ouverte avant ce champ (`accountSessionId` nul) n'est pas refermée et s'éteint en 15 minutes.
