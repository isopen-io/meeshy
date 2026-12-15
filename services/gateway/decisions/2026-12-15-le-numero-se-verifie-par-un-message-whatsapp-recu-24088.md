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

1. `POST /api/v1/auth/phone/whatsapp-challenge` rend un lien
   `https://wa.me/<numéro Meeshy>?text=MEESHY-XXXXXXXX ✅`.
2. L'utilisateur l'envoie depuis WhatsApp ; Meta le remet à
   `POST /api/v1/webhooks/whatsapp`, signé `X-Hub-Signature-256`.
3. **La preuve est l'EXPÉDITEUR, pas le code.** Meta authentifie `from` ; le
   défi ne se valide que si ces chiffres sont EXACTEMENT ceux du numéro du
   compte. Le code relie seulement le message au défi : envoyé d'un autre
   numéro, il est ignoré et le défi reste ouvert au titulaire.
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
- Limites assumées : certains pays donnent un `wa_id` différent du numéro
  saisi (préfixes mobiles historiques) — l'égalité stricte refuse, le client
  retombe sur le SMS. La création du défi révèle si un numéro porte un compte,
  exactement comme `send-phone-code` le fait déjà.
