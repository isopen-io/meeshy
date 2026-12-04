/**
 * « JE NE ME SENS PAS BIEN » (#18749, SAN-02) — la source des clés `unwell.*` : la section de « Moi » (l'accord : ce qui
 * part, à qui, combien de temps, ce que Meeshy voit, l'urgence, comment l'arrêter ; puis le geste et « Ça va mieux »),
 * « Ne se sent pas bien depuis 14:10 » de l'en-tête d'un direct, de la fiche et du profil, l'annonce de la pastille, le
 * réglage par personne et les refus. Aucune formulation genrée. Chargée à la demande (`lib/i18n-unwell-catalog.ts`).
 */
const fr = {
  'unwell.title': 'Prévenir mes Sangs si je ne me sens pas bien',
  'unwell.consent.what': 'Ce qui part : une alerte « a besoin de toi », puis, dans Meeshy, « ne se sent pas bien depuis 14:10 ». Jamais un texte libre, jamais une mesure.',
  'unwell.consent.who': 'À qui : à tous vos Sangs, présents et à venir. Chacun peut être exclu depuis sa fiche.',
  'unwell.consent.duration': 'Combien de temps : 12 heures au plus, ou jusqu’à « Ça va mieux ». Rien n’est gardé ensuite.',
  'unwell.consent.server': 'Meeshy voit ce signal pour le transmettre : il n’est pas chiffré de bout en bout.',
  'unwell.consent.emergency': 'En cas d’urgence, appelez le 112.',
  'unwell.consent.withdraw': 'Pour arrêter, coupez ici : l’état s’efface aussitôt chez vos Sangs.',
  'unwell.consent.toggle': 'J’accepte de prévenir mes Sangs',
  'unwell.declare': 'Je ne me sens pas bien',
  'unwell.declare.needsConsent': 'Activez d’abord l’accord ci-dessus.',
  'unwell.better': 'Ça va mieux',
  'unwell.sent': 'Vos Sangs sont prévenus depuis {time}',
  'unwell.sentCount': 'Sangs prévenus : {count}',
  'unwell.betterSent': 'C’est noté : l’alerte est levée.',
  'unwell.detail.title': 'Ne se sent pas bien',
  'unwell.detail.since': 'Ne se sent pas bien depuis {time}',
  'unwell.announce.declared': '{name} ne se sent pas bien',
  'unwell.announce.declaredSomeone': 'Un Sang ne se sent pas bien',
  'unwell.share.title': 'Prévenir si je ne me sens pas bien',
  'unwell.share.explain': '{name} reçoit une alerte quand vous dites « Je ne me sens pas bien ».',
  'unwell.share.needsConsent': 'Donnez d’abord votre accord dans votre profil, sous « Prévenir mes Sangs si je ne me sens pas bien ».',
  'unwell.problem.minor': 'Cette alerte est réservée aux 15 ans et plus. Pour demander de l’aide, écrivez à un proche dans une conversation.',
  'unwell.problem.stale': 'Le texte de l’accord a changé : relisez-le, puis réactivez l’alerte.',
  'unwell.problem.consentRequired': 'Votre accord est nécessaire : activez-le ci-dessus.',
  'unwell.problem.busy': 'Réessayez dans un instant.',
  'unwell.problem.offline': 'Hors ligne : rien n’a été envoyé.',
  'unwell.problem.failed': 'Ça n’a pas pu être enregistré.',
} as const;

export default fr;
