import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import { PAGE_PRIVACY } from './privacy';
import { pageText, sectionText } from './text';

/**
 * LA POLITIQUE DIT CE QUE DEVIENT LE CARNET D'ADRESSES (#8130).
 *
 * Le serveur conserve le carnet (`UserContact`) pour rapprocher les amis déjà
 * inscrits et annoncer ceux qui arrivent (`contact_joined`). Une politique qui
 * le tait promet moins qu'elle ne fait : le témoin lit la section entière et
 * exige chacune des cinq réponses — quoi, pourquoi, combien de temps, comment
 * l'effacer, et ce que Meeshy ne fait PAS à la place de l'utilisateur.
 */
const addressBook = PAGE_PRIVACY.sections.find((section) => /carnet d'adresses/i.test(section.title));

describe("Politique de confidentialité — le carnet d'adresses (#8130)", () => {
  test('une section dédiée existe', () => {
    expect(addressBook).toBeDefined();
  });

  const text = addressBook ? sectionText(addressBook) : '';

  test('elle dit ce qui est envoyé : numéros, e-mails et noms tels que enregistrés', () => {
    expect(text).toMatch(/numéros/i);
    expect(text).toMatch(/e-mails/i);
    expect(text).toMatch(/noms tels que vous les avez enregistrés/i);
  });

  test('elle dit pourquoi : retrouver ses amis et être prévenu de leur arrivée', () => {
    expect(text).toMatch(/retrouver/i);
    expect(text).toMatch(/rejoint Meeshy/i);
  });

  test('elle dit que personne n’est contacté à la place de l’utilisateur', () => {
    expect(text).toMatch(/personne n'est contacté à votre place/i);
  });

  test('elle dit la conservation et l’effacement à la suppression du compte', () => {
    expect(text).toMatch(/conserv/i);
    expect(text).toMatch(/effac/i);
    expect(text).toMatch(/suppression de votre compte/i);
  });

  test('elle nomme le réglage « Ne pas me proposer » tel que l’app l’affiche', () => {
    expect(text).toContain('Ne pas me proposer à ceux qui ont mon numéro ou mon e-mail');
  });

  /* #8284 — décision porteur : le carnet s'efface à la suppression du compte,
     jamais par un geste à part. La carte le dit, avec ce qui part avec lui,
     et ne promet plus aucun chemin manuel qui n'existe pas. */
  test('la carte « Effacement » dit que supprimer son compte efface le carnet synchronisé', () => {
    expect(text).toMatch(/supprimer votre compte efface aussi votre carnet synchronisé/i);
  });

  test('elle dit que les annonces d’arrivée et les notifications partent avec lui', () => {
    expect(text).toMatch(/annonc/i);
    expect(text).toMatch(/notifications/i);
  });

  test('elle ne promet plus d’effacement manuel', () => {
    expect(text).not.toContain("Effacer mon carnet d'adresses");
    expect(text).not.toMatch(/au bas du Répertoire/);
  });

  test('la date de mise à jour suit la modification', () => {
    expect(PAGE_PRIVACY.mention).toBe('Dernière mise à jour : 31 décembre 2026');

  });
});

/**
 * LA POLITIQUE NOMME SES SOUS-TRAITANTS ET SES TRANSFERTS HORS UE (#9922).
 *
 * Google rejette une déclaration « Sécurité des données » que la politique
 * contredit, et le RGPD (art. 13) exige de nommer les destinataires et les
 * transferts hors UE. Le témoin exige chaque prestataire que le code BRANCHE —
 * et, dans l'autre sens, confronte chaque nom à la source qui l'appelle : une
 * politique qui citerait un prestataire que rien n'appelle mentirait aussi.
 */
const ROOT = new URL('../../../../', import.meta.url);
const source = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8');

const subprocessors = PAGE_PRIVACY.sections.find((section) => /sous-traitants/i.test(section.title));
const transfers = PAGE_PRIVACY.sections.find((section) => /transferts/i.test(section.title));

describe('Politique de confidentialité — les sous-traitants (#9922)', () => {
  test('une section dédiée existe', () => {
    expect(subprocessors).toBeDefined();
  });

  const text = subprocessors ? sectionText(subprocessors) : '';

  const wiredProviders = [
    ['Brevo', 'services/gateway/src/services/email/providers.ts', /api\.brevo\.com/],
    ['SendGrid', 'services/gateway/src/services/email/providers.ts', /api\.sendgrid\.com/],
    ['Mailgun', 'services/gateway/src/services/email/providers.ts', /mailgun/i],
    ['Twilio', 'services/gateway/src/services/SmsService.ts', /TWILIO_ACCOUNT_SID/],
    ['Vonage', 'services/gateway/src/services/SmsService.ts', /VONAGE_API_KEY/],
    ['Firebase Cloud Messaging', 'services/gateway/src/services/web-push-config.ts', /firebase-admin\/messaging/],
    ['Apple Push Notification service', 'infrastructure/docker/compose/docker-compose.prod.yml', /ENABLE_APNS_PUSH=true/],
    ['OpenAI', 'infrastructure/docker/compose/docker-compose.prod.yml', /OPENAI_API_KEY/],
    ['Anthropic', 'infrastructure/docker/compose/docker-compose.prod.yml', /ANTHROPIC_API_KEY/],
  ] as const;
  for (const [name, path, wired] of wiredProviders) {
    test(`${name} est nommé, et le code le branche bien`, () => {
      expect(text).toContain(name);
      expect(source(path)).toMatch(wired);
    });
  }

  test('les prestataires optionnels sont dits « selon la configuration »', () => {
    expect(text).toMatch(/selon la configuration/i);
  });

  test('chaque catégorie dit quelles données part chez le prestataire', () => {
    for (const data of [/adresse e-mail/i, /numéro de téléphone/i, /jeton/i, /texte des messages/i]) {
      expect(text).toMatch(data);
    }
  });

  test('la reconnaissance vocale du système (sous-titres d’appel sur Android) est dite', () => {
    expect(text).toMatch(/reconnaissance vocale/i);
    expect(source('apps/web/android/app/src/main/java/me/meeshy/app/MeeshySpeechPlugin.java')).toMatch(/SpeechRecognizer/);
  });

  test('la géolocalisation par IP reste locale, sans service tiers', () => {
    expect(text).toMatch(/base locale/i);
    expect(source('services/gateway/src/services/geoip/local-geoip-database.ts').length).toBeGreaterThan(0);
  });

  test('la traduction reste interne : aucun prestataire n’est cité pour elle', () => {
    expect(text).toMatch(/traduction[^.]*sans (aucun )?service tiers|sans service tiers[^.]*traduction/i);
  });
});

describe('Politique de confidentialité — les transferts hors UE (#9922)', () => {
  const text = transfers ? sectionText(transfers) : '';

  test('la section des transferts nomme les États-Unis et les garanties du RGPD', () => {
    expect(text).toMatch(/États-Unis/);
    expect(text).toMatch(/clauses contractuelles types/i);
    expect(text).toMatch(/privacy@meeshy\.me/);
  });

  test('elle ne prétend plus que les données restent dans l’UE sans exception', () => {
    expect(text).toMatch(/sous-traitants/i);
  });

  test('le partage renvoie aux sous-traitants au lieu du seul hébergement', () => {
    const sharing = PAGE_PRIVACY.sections.find((section) => /partage de vos données/i.test(section.title));
    expect(sharing ? sectionText(sharing) : '').toMatch(/sous-traitants/i);
  });

  test('la politique mène aux normes de sécurité des enfants', () => {
    expect(PAGE_PRIVACY.run.links.map((l) => l.href)).toContain('/child-safety');
  });
});

/**
 * LA POLITIQUE DÉCRIT LES CERCLES, LEURS BASES LÉGALES ET LEURS DURÉES (#14410).
 *
 * Écart E13 de #13942 : § 7 muet sur les cercles, aucune base légale par
 * traitement (art. 13(1)(c)), une « Vérification de l'âge » qui n'existe pas,
 * et un Ne pas déranger qui promettait une exception générale aux « alertes de
 * sécurité critiques ». Les témoins lisent la page comme un lecteur : sections
 * et cartes, jamais le texte du code source de la page.
 */
const findSection = (pattern: RegExp) => PAGE_PRIVACY.sections.find((section) => pattern.test(section.title));

const cardTextOf = (section: ReturnType<typeof findSection>, pattern: RegExp): string => {
  if (!section) return '';
  for (const block of section.blocks) {
    if (block.kind !== 'cartes') continue;
    const card = block.cards.find((candidate) => pattern.test(candidate.title));
    if (card) return [card.title, card.body ?? '', ...(card.items ?? [])].join(' ');
  }
  return '';
};

const circles = findSection(/vos cercles/i);
const liveShares = findSection(/partages en direct/i);
const legalBases = findSection(/bases légales/i);
const collected = findSection(/informations collectées/i);
const sharing = findSection(/partage de vos données/i);
const rights = findSection(/vos droits/i);
const notifications = findSection(/notifications/i);

describe('Politique de confidentialité — vos cercles (#14410)', () => {
  test('une section Vos cercles existe', () => {
    expect(circles).toBeDefined();
  });

  const text = circles ? sectionText(circles) : '';

  test('les niveaux sont nommés, de Public à Sang, dans l’ordre croissant', () => {
    const levels = ['Public', 'Communauté', 'Connaissance', 'Ami', 'Proche', 'Sang'];
    const positions = levels.map((level) => text.indexOf(level));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  test('le plus bas des deux accords compte', () => {
    expect(text).toMatch(/plus bas des deux/i);
  });

  test('les compteurs sont par paire et par jour, sans contenu, gardés 120 jours', () => {
    expect(text).toMatch(/par paire/i);
    expect(text).toMatch(/par jour/i);
    expect(text).toMatch(/sans.*contenu|jamais.*contenu|aucun contenu/i);
    expect(text).toMatch(/120 jours/);
    expect(source('services/gateway/src/services/relations/pairInteractionRecorder.ts')).toMatch(
      /PAIR_INTERACTION_RETENTION_DAYS = 120/,
    );
  });

  test('les compteurs reposent sur l’intérêt légitime', () => {
    expect(text).toMatch(/intérêt légitime|6\(1\)\(f\)/i);
  });

  test('la Connaissance automatique est refusable et désactivée par défaut pour un mineur déclaré', () => {
    expect(text).toMatch(/Connaissance automatique/i);
    expect(text).toMatch(/refus/i);
    expect(text).toMatch(/par défaut/i);
    expect(text).toMatch(/désactivé[^.]*mineur|désactivé[^.]*moins de 18 ans|mineur[^.]*désactivé/i);
    expect(source('packages/shared/utils/auto-acquaintance-preference.ts')).toMatch(/DÉSACTIVÉE\s*\n?\s*for un mineur déclaré|mineur déclaré/i);
  });

  test('une baisse, une sortie ou un refus ne sont jamais notifiés à l’autre', () => {
    expect(text).toMatch(/baisse/i);
    expect(text).toMatch(/sortie/i);
    expect(text).toMatch(/refus/i);
    expect(text).toMatch(/jamais notif|aucune notification/i);
  });
});

describe('Politique de confidentialité — les partages en direct (#14410)', () => {
  test('une section Partages en direct existe', () => {
    expect(liveShares).toBeDefined();
  });

  test('l’écoute : catégorie au Proche, titre au Sang, consentement et retrait', () => {
    const card = cardTextOf(liveShares, /écoute/i);
    expect(card).toMatch(/Proche/i);
    expect(card).toMatch(/catégorie/i);
    expect(card).toMatch(/Sang/i);
    expect(card).toMatch(/titre/i);
    expect(card).toMatch(/consentement/i);
    expect(card).toMatch(/retir/i);
    expect(card).toMatch(/état du moment/i);
    expect(card).toMatch(/rien n'est gardé|pas conserv/i);
  });

  test('le talkie : entre Proches, non chiffré de bout en bout, copie en message vocal', () => {
    const card = cardTextOf(liveShares, /talkie/i);
    expect(card).toMatch(/Proche/i);
    expect(card).toMatch(/(pas|non) chiffré de bout en bout/i);
    expect(card).toMatch(/copie/i);
    expect(card).toMatch(/message vocal/i);
    expect(card).toMatch(/sans[^.]*stock|ne stock|aucun[^.]*stock/i);
    expect(card).toMatch(/bloqu|coup/i);
    expect(card).toMatch(/6\(1\)\(b\)|exécution du service|service que vous demandez/i);
  });

  test('le Bring : quota par jour et par niveau, bloquable, pas un service d’urgence', () => {
    const card = cardTextOf(liveShares, /bring/i);
    expect(card).toMatch(/Ami/i);
    expect(card).toMatch(/quota/i);
    expect(card).toMatch(/par jour/i);
    expect(card).toMatch(/(par|selon) (le )?niveau/i);
    expect(card).toMatch(/bloqu/i);
    expect(card).toMatch(/pas un service d.urgence/i);
    expect(card).toMatch(/6\(1\)\(b\)|exécution du service|service que vous demandez/i);
  });

  test('la position : 1 h ou 8 h à des Amis choisis, continue et historique de 30 jours entre Sangs', () => {
    const card = cardTextOf(liveShares, /position/i);
    expect(card).toMatch(/1 h|1 heure/i);
    expect(card).toMatch(/8 h|8 heures/i);
    expect(card).toMatch(/Ami/i);
    expect(card).toMatch(/Sang/i);
    expect(card).toMatch(/continue/i);
    expect(card).toMatch(/historique/i);
    expect(card).toMatch(/30 jours/);
    expect(card).toMatch(/consentement/i);
    expect(card).toMatch(/retir/i);
    expect(card).toMatch(/rien n'est gardé|pas conserv/i);
    expect(source('packages/shared/types/blood-location.ts')).toMatch(/BLOOD_LOCATION_HISTORY_DAYS = 30/);
  });
});

describe('Politique de confidentialité — les bases légales (#14410)', () => {
  test('une section Bases légales existe', () => {
    expect(legalBases).toBeDefined();
  });

  const text = legalBases ? sectionText(legalBases) : '';

  test('l’exécution du service est citée, art. 6(1)(b)', () => {
    expect(text).toMatch(/6\(1\)\(b\)/);
    expect(text).toMatch(/exécution du service/i);
  });

  test('le consentement est cité, art. 6(1)(a)', () => {
    expect(text).toMatch(/6\(1\)\(a\)/);
    expect(text).toMatch(/consentement/i);
  });

  test('l’intérêt légitime est cité pour les compteurs et la sécurité, art. 6(1)(f)', () => {
    expect(text).toMatch(/6\(1\)\(f\)/);
    expect(text).toMatch(/intérêt légitime/i);
    expect(text).toMatch(/compteurs|comptage/i);
    expect(text).toMatch(/sécurité/i);
  });

  test('l’obligation légale, art. 6(1)(c), ne couvre que la facturation déjà conservée', () => {
    expect(text).toMatch(/6\(1\)\(c\)/);
    expect(text).toMatch(/obligation légale/i);
    expect(text).toMatch(/facturation/i);
  });

  test('aucun crochet de brouillon ne subsiste dans la page', () => {
    expect(text).not.toMatch(/\[[^\]]*\]/);
    expect(pageText(PAGE_PRIVACY)).not.toMatch(/\[[^\]]*\]/);
  });
});

describe('Politique de confidentialité — collecte, partage et droits complétés (#14410)', () => {
  test('la collecte nomme les cercles, la position précise partagée et l’écoute', () => {
    const text = collected ? sectionText(collected) : '';
    expect(text).toMatch(/cercles/i);
    expect(text).toMatch(/position précise/i);
    expect(text).toMatch(/écoute/i);
  });

  test('les données vocales remplacent la vérification de l’âge par les messages vocaux et la copie du talkie', () => {
    const text = collected ? sectionText(collected) : '';
    expect(text).toMatch(/messages vocaux/i);
    expect(text).toMatch(/copie[^.]*prises de parole en talkie|prises de parole en talkie/i);
    expect(pageText(PAGE_PRIVACY)).not.toContain("Vérification de l'âge");
  });

  test('un partage n’est reçu que par les destinataires de ce partage', () => {
    const text = sharing ? sectionText(sharing) : '';
    expect(text).toMatch(/écoute/i);
    expect(text).toMatch(/position/i);
    expect(text).toMatch(/personne d'autre|que ce partage|seulement ce partage|ni nos équipes/i);
  });

  test('les sous-traitants de notification acheminent aussi talkie, Bring et position, sans coordonnées ni audio', () => {
    const text = subprocessors ? sectionText(subprocessors) : '';
    expect(text).toMatch(/talkie/i);
    expect(text).toMatch(/Bring/);
    expect(text).toMatch(/position/i);
    expect(text).toMatch(/sans coordonnées/i);
    expect(text).toMatch(/sans audio/i);
  });

  test('l’export comprend les cercles, les compteurs et les consentements', () => {
    const text = rights ? sectionText(rights) : '';
    expect(text).toMatch(/export/i);
    expect(text).toMatch(/cercles/i);
    expect(text).toMatch(/compteurs/i);
    expect(text).toMatch(/consentements/i);
  });
});

describe('Politique de confidentialité — Ne pas déranger dit vrai (#14410)', () => {
  const text = notifications ? sectionText(notifications) : '';

  test('la fenêtre ne coupe que le push, la liste s’écrit quand même', () => {
    expect(text).toMatch(/Ne Pas Déranger/i);
    expect(text).toMatch(/ne coupe que le push|fenêtre[^.]*que le push|coupe.*seulement le push/i);
    expect(text).toMatch(/liste/i);
    expect(text).toMatch(/s'écriv|est écrit|écrites quand même/i);
  });

  test('seuls les appels, le Bring et le SOS contournent le push', () => {
    expect(text).toMatch(/appels/i);
    expect(text).toMatch(/Bring/);
    expect(text).toMatch(/SOS/);
    expect(text).toMatch(/contourn|passent outre/i);
  });

  test('les e-mails de sécurité et « Tout va bien ? » partent quand même', () => {
    expect(text).toMatch(/e-mails? de sécurité/i);
    expect(text).toMatch(/Tout va bien \?/);
    expect(text).toMatch(/partent/i);
  });

  test('plus d’« alertes de sécurité critiques » comme exception générale', () => {
    expect(text).not.toMatch(/alertes de sécurité critiques/i);
    expect(pageText(PAGE_PRIVACY)).not.toMatch(/alertes de sécurité critiques/i);
  });
});
