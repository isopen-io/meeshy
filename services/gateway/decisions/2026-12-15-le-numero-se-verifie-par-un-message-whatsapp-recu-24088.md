## Le numéro se vérifie par un message WhatsApp REÇU, le SMS en repli (#24088)

Date : 2026-12-15 · Décision du porteur, même jour.

### Contexte

Le code de vérification par SMS coûte de 0,045 à 0,08 € l'envoi
(`services/SmsService.ts`, Brevo → Twilio → Vonage). La WhatsApp Business
Platform facture les messages qu'une entreprise ENVOIE (modèles
« authentication »), pas ceux qu'elle REÇOIT. Meeshy étant gratuit (#9227),
un coût par inscription n'a pas de contrepartie.

### Décision

La vérification se fait **à l'envers** : la passerelle n'envoie rien.

1. `POST /api/v1/auth/phone/whatsapp-challenge`, **sous session**, rend un
   lien `https://wa.me/<numéro Meeshy>?text=MEESHY-XXXXXXXX ✅` pour le
   numéro DU COMPTE — jamais un numéro passé dans le corps.
2. L'utilisateur l'envoie depuis WhatsApp ; Meta le remet à
   `POST /api/v1/webhooks/whatsapp`, signé `X-Hub-Signature-256`.
3. **La preuve est l'EXPÉDITEUR, pas le code.** Meta authentifie `from` ; le
   défi ne se valide que si `+<from>` est EXACTEMENT le numéro du compte, et
   seulement si ce numéro est stocké en E.164. Le code relie seulement le
   message au défi : envoyé d'un autre numéro, il est ignoré et le défi reste
   ouvert au titulaire.
4. Le client interroge `GET …/whatsapp-challenge/:challengeId`
   (`pending | verified | expired`).

Le SMS reste le repli, inchangé : `whatsapp: null` (non configuré, magasin
partagé indisponible) dit au client de l'employer.

### Conséquences

- **Coût nul** par vérification réussie ; aucun jeton d'accès Meta n'est
  détenu (on n'envoie rien), seulement le secret qui SIGNE le webhook.
- Le webhook exige le corps BRUT : le parseur JSON est remplacé dans le seul
  plugin `routes/whatsapp-verification.ts`, encapsulé.
- Le code se consomme par `advanceStrict` (une relivraison de Meta ne valide
  pas deux fois) et se REND si la base refuse l'écriture, la route répondant
  500 pour que Meta relivre.
- Rétrocompatible : un client qui ne connaît pas la route garde le SMS ; un
  serveur qui ne la sert pas rend 404, que le client lit comme `null`.
- L'écriture est CONDITIONNELLE (même numéro, actif, non vérifié) : un numéro
  changé pendant le défi ne se vérifie pas, et un seul de deux défis
  concurrents crédite et annonce. Un numéro déjà vérifié par un AUTRE compte
  actif est refusé, à la création comme à la confirmation.
- Un magasin partagé muet fait répondre 500 au webhook : Meta relivre au lieu
  de voir un message perdu acquitté.

### Ce que la relecture adversariale a retourné

La première version comparait des CHIFFRES et prenait le numéro dans le corps,
sans session. Trois conséquences mesurées : un numéro national stocké sans
indicatif (création par un admin, compte migré) se faisait vérifier par le
titulaire d'un numéro étranger aux mêmes chiffres ; la route était un oracle
d'appartenance SILENCIEUX (rien ne part, contrairement au SMS) ; et n'importe
qui pouvait rattacher un défi au compte d'autrui puis faire envoyer le message
au titulaire. **Une preuve d'identité ne se compare jamais sur une projection
de l'identifiant** : on ne retire rien d'un `from` authentifié, et l'identifiant
stocké doit avoir la même forme.

La contre-relecture a trouvé pire, dans le correctif lui-même : l'écriture
conditionnelle portait `phoneVerifiedAt: null`, qui sur MongoDB ne trouve pas
un compte où la clé est ABSENTE — précisément les comptes créés par un admin.
Le code était consommé, rien n'était écrit, et le client attendait dix minutes
un « expiré ». Les témoins ne pouvaient pas tomber : leur double de base
confondait absent et `null`. Ils tournent désormais sur `helpers/mongo-where`,
avec un compte SANS la clé, et l'écriture emploie `unsetOrNull`. **Un double de
base qui n'a pas la sémantique de Prisma atteste un `where` que la production
n'exécute pas.**

Elle a aussi fermé trois trous plus étroits : un défi dont la confirmation
échoue se dit `failed` au lieu de rester `pending` ; un verrou par numéro
sérialise « vérifié ailleurs ? » et l'écriture ; un compte ouvre au plus cinq
défis par fenêtre de dix minutes (`429 RATE_LIMITED`).

### Limites assumées

- Un `wa_id` peut différer du numéro saisi (préfixes mobiles historiques de
  certains pays) : l'égalité stricte refuse, le client garde le SMS.
- Hameçonnage résiduel : le titulaire d'un compte qui porte un numéro non
  prouvé peut tenter de faire envoyer le message par le vrai titulaire. Le
  remède — répondre sur WhatsApp en nommant le compte rattaché, gratuit dans
  la fenêtre de service — est un lot de suite.
- Ce lot ne remplace pas une revue de sécurité tierce avant de présenter ce
  canal comme facteur d'authentification.
