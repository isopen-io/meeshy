## Une constante importée charge tout son module, et défait un import paresseux

**Le fait.** `services/notifications/conversationUnreadBadge.ts` charge le service des non-lus par `await import(...)`, exprès : un producteur de push n'a pas à charger ce graphe. En y ajoutant une seule constante importée de `unreadCountsAcross.ts`, tout le graphe revenait par la porte d'à côté (#26466). Types verts, 177 tests du domaine verts ; une suite d'un autre domaine (`recipient-framing-language.notifications.test.ts`) ne se chargeait plus.

**La règle.** Avant d'importer une VALEUR dans un module, regarder s'il contient un `await import(` : c'est qu'il évite un graphe. La valeur partagée vit alors dans un module sans dépendance (`services/readerParticipation.ts`) ; `import type` ne coûte rien.

**Comment le voir.** Une suite rouge avec zéro test tombé est un échec de CHARGEMENT. La pile donne la chaîne d'imports ; le premier maillon neuf est le coupable. Les suites « du sujet » ne le montrent pas : il faut jouer celles qui citent les modules qui importent le module changé.
