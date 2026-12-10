## La passerelle DISTRIBUE les clés des services tiers que le client appelle lui-même, une par plateforme ; elle ne les relaie pas (2026-12-08, #22989)

**Statut** : Accepté — décision du porteur du 2026-12-08.

**Contexte** : le porteur active les GIF et les stickers de KLIPY dans les trois clients. KLIPY lui a délivré trois clés (iOS, web, Android), posées le même jour dans les `.env` de staging et de production : `KLIPY_IOS_API_KEY`, `KLIPY_WEB_API_KEY`, `KLIPY_ANDROID_API_KEY` (sauvegardes `.env.bak-klipy*-20261208T21…Z`).

Le même soir, #22996 (PR #22999) a fusionné un RELAIS : `GET /api/v1/gifs/search` et `/gifs/trending`. La passerelle y appelle elle-même `api.klipy.com` avec une clé unique, `KLIPY_API_KEY`. Le (+) du web l'a branché aussitôt (#23004).

Or les conditions d'intégration de KLIPY (https://docs.klipy.com/integration-requirements) demandent que les requêtes d'API et le chargement des médias partent du CLIENT. Les faire passer par un serveur, un proxy ou un CDN du partenaire exige un accord écrit préalable. Elles interdisent aussi de stocker ou de réhéberger les médias et de modifier leurs URL. Elles rendent obligatoires l'invite « Search KLIPY » et le signalement de chaque envoi (`POST /gifs/share/{slug}`).

Le porteur a tranché : « La passerelle sert juste à fournir les clés pour pas les mettre sur toutes les livraisons et pouvoir changer si besoin pour tous les clients livrés ! » Il a ensuite demandé un chemin GÉNÉRAL, parce que d'autres services suivront le même schéma.

**Décision** :
1. **`GET /api/v1/integrations`** (`routes/integrations.ts`) rend, à une session authentifiée, la configuration de chaque service tiers que le client appelle lui-même, pour la plateforme déclarée par `X-Meeshy-Platform`, puis par `X-App-Platform`. Aujourd'hui, cela donne `{ klipy: { key } | null }`. Une rotation dans le `.env` atteint tous les clients déjà livrés à la requête suivante.
2. **`CLIENT_INTEGRATIONS` est la table UNIQUE.** Un service, c'est une ligne avec une variable par plateforme, plus son témoin. La réponse et son schéma s'en dérivent, donc chaque service de la table figure toujours dans la réponse, à `null` quand il n'est pas configuré pour la plateforme. Le client retire alors la fonction : il ne la grise pas.
3. **Une clé par plateforme, jamais celle d'une autre.** Une plateforme inconnue, ou une clé hors de la grammaire `^[A-Za-z0-9_-]{16,128}$`, donnent `null`. La réponse est servie en `private, no-store`, avec `Vary` sur les deux en-têtes de plateforme.
4. **Le relais `/gifs` est DÉPRÉCIÉ, pas retiré.** Le web l'appelle (#23004), et une route ne se retire qu'à usage nul (rétrocompatibilité, #9223). Son retrait est suivi par #23011. **Il n'existe aucune clé sans plateforme** (porteur, 2026-12-09) : la variable `KLIPY_API_KEY` du relais est supprimée, et le relais lit `KLIPY_WEB_API_KEY` dans `CLIENT_INTEGRATIONS`, le web étant son seul client. Les clients passent à KLIPY en direct par #22997 (web), #22998 (iOS) et #22993 (Android).
5. **Ce que le client doit au fournisseur** (pour KLIPY) : chercher et charger directement chez KLIPY avec la clé reçue ; afficher « Search KLIPY » ; passer un `customer_id` stable et non identifiant ; signaler chaque envoi ; ne réordonner ni filtrer les résultats ; ne pas réhéberger le fichier. Le message transporte la référence KLIPY, et l'issue #22990 (pièce jointe réhébergée) est caduque.

**Alternatives rejetées** :
- *Garder le relais comme voie cible et demander l'accord écrit de KLIPY* : c'est la seule voie qui cache aux serveurs de KLIPY l'adresse IP des lecteurs. Mais elle suspend la fonction à un accord commercial, et elle contredit l'intention du porteur. Elle reste ouverte si KLIPY l'accorde : `/integrations` ne l'empêche pas.
- *`/integrations/keys`* : c'était le premier nom. Le porteur l'a jugé trop étroit, puisqu'un service suivant pourra exiger autre chose qu'une clé (adresse de base, identifiant d'app, interrupteur).
- *Servir la clé web par le `config.json` de la webapp* : cela faisait deux sources pour trois clients.
- *Retirer le relais dans le même lot* : cela aurait cassé le (+) du web, fusionné une heure plus tôt.

**Conséquences** :
- Les serveurs de KLIPY voient l'adresse IP de la personne qui cherche et de chaque destinataire qui charge le GIF. Dans une conversation chiffrée de bout en bout, cela fait sortir une donnée vers un tiers. **Cette information est dite dans les conditions d'utilisation et la politique de confidentialité (§ « Services tiers intégrés »), jamais par un avertissement dans l'app** — ni à la recherche, ni à l'envoi, ni à l'affichage (décision porteur du 2026-12-10, #23190, qui remplace « les clients doivent le dire là où la fonction s'offre »). Suites juridiques et stores : #23191.
- La clé est lisible par tout client authentifié. C'est le statut que le fournisseur donne à une clé de client, et la rotation par le `.env` est la parade.
- Tout prochain service tiers appelé depuis l'appareil suit ce schéma (règle écrite dans `CLAUDE.md` racine et `services/gateway/CLAUDE.md`).
