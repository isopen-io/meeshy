/**
 * `GET /links/:identifier/og` — la page que lisent les robots d'aperçu quand on
 * colle `https://meeshy.me/chat/<lien>` dans WhatsApp, iMessage, Telegram,
 * Messenger, Slack ou X (#9712).
 *
 * Traefik y envoie les robots (routeur `*-unfurl`, `docker-compose.{staging,prod}.yml`) ;
 * les humains reçoivent l'application. La page est TOUJOURS un 200 en HTML : un
 * lien mort, inconnu ou illisible rend l'aperçu générique de Meeshy, le même
 * pour tous, qui ne dit pas si le lien a existé.
 *
 * `GET /tracking-links/:token/og` est sa jumelle pour un lien SUIVI
 * `/l/<jeton>` (#10192) : l'aperçu de la cible publique, sinon le même
 * générique. Les deux partagent la ligne de lien de partage lue, le plafond et
 * les en-têtes.
 *
 * `GET /posts/:postId/og` (#3673) déplie un CONTENU — post, réel, story,
 * humeur — par son adresse directe (`/post|reel|story|mood|feeds/post/<id>`) ;
 * le lien suivi d'un contenu en compose le même aperçu, à son adresse suivie.
 * `GET /posts/:postId/og.png` (#21169) sert l'IMAGE que cette page annonce,
 * composée par la passerelle et gardée (`services/linkUnfurl/ogImage/`).
 *
 * `GET /posts/:postId/og` est aussi la page que lisent les MOTEURS de recherche
 * (#22422) : un contenu lisible sans compte s'y INDEXE, sur un déploiement
 * indexable. Toute autre page — et toute page servie à `/l/<jeton>` — garde
 * `noindex`. La balise et l'en-tête suivent la même décision (`pageHeaders`).
 *
 * Pas de `sendSuccess` ici, et c'est le seul écart à la règle de réponse : un
 * robot d'aperçu lit du HTML, pas une enveloppe JSON.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { ifNoneMatchMatches } from '../../utils/etag';
import { sendNotFound } from '../../utils/response';
import { BoundedTtlCache } from '../../utils/bounded-cache';
import { logWarn } from '../../utils/logger';
import {
  composeLinkUnfurl,
  isUnfurlableIdentifier,
  LINK_UNFURL_OPEN_QUERY,
  loadLinkUnfurlSource,
  renderLinkUnfurlPage,
  unfurlRobotsDirective,
  UNFURL_ROBOTS_NOINDEX,
  type LinkUnfurl,
  type LinkUnfurlSource
} from '../../services/linkUnfurl/page';
import {
  composeAffiliateUnfurl,
  isAffiliateToken,
  loadAffiliateUnfurlSource,
  type AffiliateUnfurlSource
} from '../../services/linkUnfurl/affiliate';
import {
  decideTrackingLinkUnfurl,
  isTrackingToken,
  loadTrackingLinkUnfurlSource,
  type TrackingLinkUnfurlSource
} from '../../services/linkUnfurl/trackingLink';
import { addressLinkOpensTo } from '../../services/profile-addresses/address-link-gate';
import {
  composePersonUnfurl,
  isPersonHandle,
  loadPersonUnfurlSource,
  personOgCard,
  personOgVersion,
  type PersonOgCard,
  type PersonUnfurlSource
} from '../../services/linkUnfurl/person';
import {
  composeContentUnfurl,
  contentOgAudio,
  contentOgCard,
  isContentUnfurlId,
  OG_AUDIO_BYTES_MAX,
  ogAudioVersion,
  loadContentUnfurlSource,
  type ContentUnfurlSource
} from '../../services/linkUnfurl/content';
import { unfurlLanguageOf } from '../../services/linkUnfurl/catalog';
import { isStagingEnvironment } from '../../services/email/staging-marker';
import { LINK_UNFURL_IMAGE } from '../../services/linkUnfurl/page';
import { profileIdentityVerdict } from '../users/profile-identity-budget';
import { composeOgImage } from '../../services/linkUnfurl/ogImage/compose';
import { createKeyedPngCache, createOgImageCache, ogCardVersion, type KeyedPngCache, type OgImageCache } from '../../services/linkUnfurl/ogImage/cache';
import { composePersonOgImage } from '../../services/linkUnfurl/ogImage/composePerson';
import { storedMediaImageLoader, storedMediaStreamReader, type StoredMediaStreamReader } from '../../services/linkUnfurl/ogImage/storedImage';
import type { OgFormat } from '../../services/linkUnfurl/ogImage/faces';
import { processMediaObjectStores } from '../../services/storage/objects/mediaObjectStoreFactory';

export const LINK_UNFURL_RATE_LIMIT_MAX = 60;
export const LINK_UNFURL_CACHE_TTL_MS = 5 * 60_000;
const LINK_UNFURL_CACHE_MAX = 2_000;
/**
 * Un contenu passé en privé, supprimé ou retiré cesse de se déplier À LA
 * REQUÊTE suivante : sa ligne n'est jamais gardée en mémoire, et les caches
 * partagés ne gardent la page qu'une minute (#20211).
 */
export const CONTENT_UNFURL_MAX_AGE_SECONDS = 60;

const RESPONSE_HEADERS = {
  'cache-control': `public, max-age=${LINK_UNFURL_CACHE_TTL_MS / 1000}`,
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src https:",
  'x-robots-tag': UNFURL_ROBOTS_NOINDEX,
  'referrer-policy': 'no-referrer',
  vary: 'Accept-Language, User-Agent'
} as const;

/**
 * Les en-têtes d'une page d'aperçu : `X-Robots-Tag` dit ce que la balise `robots` de CETTE
 * page dit, lu au même endroit (`unfurlRobotsDirective`) — jamais deux décisions (#22422).
 */
const pageHeaders = (base: Readonly<Record<string, string>>, unfurl: LinkUnfurl): Readonly<Record<string, string>> => ({
  ...base,
  'x-robots-tag': unfurlRobotsDirective(unfurl)
});

const LOCAL_HOST = /^(?:localhost|\[[0-9a-f:]+\]|\d{1,3}(?:\.\d{1,3}){3})$/i;

/**
 * Les contenus publics de CE déploiement s'indexent-ils (#22422, directive #21168) ? Oui pour
 * une origine publique en `https` hors staging — `MEESHY_ENV=staging` ou un hôte `staging.…`,
 * dont nginx ferme déjà tout aux moteurs (#10123). Tout le reste (local, adresse nue, origine
 * illisible) reste `noindex`.
 */
export function contentIndexingEnabled(params: {
  readonly origin: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}): boolean {
  if (isStagingEnvironment((params.env ?? process.env).MEESHY_ENV)) return false;
  try {
    const url = new URL(params.origin);
    return url.protocol === 'https:' && !LOCAL_HOST.test(url.hostname) && !/^staging\./i.test(url.hostname);
  } catch {
    return false;
  }
}

const CONTENT_RESPONSE_HEADERS = {
  ...RESPONSE_HEADERS,
  'cache-control': `public, max-age=${CONTENT_UNFURL_MAX_AGE_SECONDS}`
} as const;

/** 60 dépliages par minute et par adresse, comptés à `onRequest`, en échec OUVERT (#9712). */
const unfurlRateLimit = (bucket: string) => ({
  max: LINK_UNFURL_RATE_LIMIT_MAX,
  timeWindow: '1 minute',
  hook: 'onRequest' as const,
  skipOnError: true,
  keyGenerator: (request: FastifyRequest) => `${bucket}:ip:${request.ip}`,
  errorResponseBuilder: () => ({
    success: false,
    statusCode: 429,
    error: 'RATE_LIMIT_EXCEEDED',
    code: 'RATE_LIMIT_EXCEEDED',
    message: 'Too many link previews. Please try again later.'
  })
});

/**
 * L'origine publique de l'application web — celle des adresses que les liens
 * de partage portent (`FRONTEND_URL`, même repli que `conversations/sharing.ts`).
 */
export function publicAppOrigin(raw: string | undefined = process.env.FRONTEND_URL): string {
  try {
    const url = new URL(raw ?? '');
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : 'http://localhost:3100';
  } catch {
    return 'http://localhost:3100';
  }
}

/**
 * L'image composée ne dit rien de plus que la page, sous la même loi, relue à chaque requête :
 * même minute de cache partagé que la page (#20211), et une empreinte (`ETag`) qui nomme ce
 * qu'elle montre.
 */
const OG_IMAGE_HEADERS = {
  'cache-control': `public, max-age=${CONTENT_UNFURL_MAX_AGE_SECONDS}`,
  'x-content-type-options': 'nosniff'
} as const;

/** L'image suit la page (#22422) : indexable avec elle — un `noindex` la retirerait de `max-image-preview` —, fermée sinon. */
const ogImageHeaders = (indexable: boolean): Readonly<Record<string, string>> =>
  indexable ? OG_IMAGE_HEADERS : { ...OG_IMAGE_HEADERS, 'x-robots-tag': UNFURL_ROBOTS_NOINDEX };

/** Le cache de l'image composée du processus : le stockage des médias, et le fichier désigné par sa clé. */
export function processOgImageCache(): OgImageCache {
  return createOgImageCache({
    store: () => processMediaObjectStores().store,
    compose: (card, format) => composeOgImage({ card, format, loadImage: storedMediaImageLoader() })
  });
}

/** Le cache de l'image composée d'une PERSONNE (#19396) : sous `og-images/people/<id>/<empreinte>.png`. */
export function processPersonOgImageCache(): KeyedPngCache<PersonOgCard> {
  return createKeyedPngCache<PersonOgCard>({
    store: () => processMediaObjectStores().store,
    compose: (card) => composePersonOgImage({ card, loadImage: storedMediaImageLoader() }),
    keyOf: (card, version) => `og-images/people/${card.userId}/${version}.png`
  });
}

export function registerLinkUnfurlRoute(
  fastify: FastifyInstance,
  deps: {
    readonly prisma: PrismaClient;
    readonly origin: string;
    readonly namedPersonCard?: boolean;
    readonly ogImages?: () => OgImageCache;
    readonly personOgImages?: () => KeyedPngCache<PersonOgCard>;
    /** Les contenus publics s'indexent à leur adresse (#22422). Absent : `noindex` partout. */
    readonly indexableContent?: boolean;
    /** Les octets du son qu'un aperçu embarque (#24427). Absent : le stockage des médias du processus. */
    readonly ogAudioStream?: StoredMediaStreamReader;
  }
): void {
  const { prisma, origin } = deps;
  const ogAudioStream = deps.ogAudioStream ?? storedMediaStreamReader({}, OG_AUDIO_BYTES_MAX);
  const indexableContent = deps.indexableContent === true;
  let ogImages: OgImageCache | undefined;
  const ogImageCache = (): OgImageCache => {
    ogImages ??= (deps.ogImages ?? processOgImageCache)();
    return ogImages;
  };
  let personImages: KeyedPngCache<PersonOgCard> | undefined;
  const personOgImageCache = (): KeyedPngCache<PersonOgCard> => {
    personImages ??= (deps.personOgImages ?? processPersonOgImageCache)();
    return personImages;
  };
  const namedPersonCard = deps.namedPersonCard === true;
  const rows = new BoundedTtlCache<string, LinkUnfurlSource | null>({
    maxSize: LINK_UNFURL_CACHE_MAX,
    ttlMs: LINK_UNFURL_CACHE_TTL_MS
  });

  const readSource = async (identifier: string): Promise<LinkUnfurlSource | null> => {
    if (!isUnfurlableIdentifier(identifier)) return null;
    const cached = rows.get(identifier);
    if (cached !== undefined) return cached;
    const row = await loadLinkUnfurlSource(prisma, identifier);
    rows.set(identifier, row);
    return row;
  };

  /** Un contenu lu pour un robot, À CHAQUE requête ; une lecture qui tombe vaut un contenu inconnu (le générique). */
  const readContent = async (postId: string): Promise<ContentUnfurlSource | null> => {
    if (!isContentUnfurlId(postId)) return null;
    return loadContentUnfurlSource(prisma, postId).catch((error: unknown) => {
      logWarn(fastify.log, 'Content unfurl read failed — serving the generic preview', error);
      return null;
    });
  };

  fastify.get<{ Params: { identifier: string } }>('/links/:identifier/og', {
    schema: {
      description: 'Page HTML d’aperçu (Open Graph, Twitter Card) d’un lien de partage, servie aux robots d’aperçu des messageries (#9712). Nomme l’hôte qui invite et le titre de la conversation, rien d’autre. Toujours 200 : un lien mort ou inconnu rend l’aperçu générique de Meeshy.',
      tags: ['links'],
      summary: 'Aperçu d’un lien de partage pour les robots',
      params: {
        type: 'object',
        required: ['identifier'],
        properties: { identifier: { type: 'string' } }
      },
      response: {
        200: { description: 'Document HTML portant les balises Open Graph et Twitter Card', type: 'string' },
        429: errorResponseSchema
      }
    },
    config: { rateLimit: unfurlRateLimit('link-unfurl') }
  }, async (request, reply: FastifyReply) => {
    const { identifier } = request.params;
    const source = await readSource(identifier).catch((error: unknown) => {
      logWarn(fastify.log, 'Link unfurl read failed — serving the generic preview', error);
      return null;
    });
    const unfurl = composeLinkUnfurl({
      source,
      identifier,
      acceptLanguage: request.headers['accept-language'],
      origin,
      now: new Date()
    });
    return reply
      .code(200)
      .headers(pageHeaders(RESPONSE_HEADERS, unfurl))
      .type('text/html; charset=utf-8')
      .send(renderLinkUnfurlPage(unfurl));
  });

  const trackingRows = new BoundedTtlCache<string, TrackingLinkUnfurlSource | null>({
    maxSize: LINK_UNFURL_CACHE_MAX,
    ttlMs: LINK_UNFURL_CACHE_TTL_MS
  });

  /**
   * Le lien d'une ADRESSE de fiche (#18863) ne se met jamais en cache, et passe la loi des autres
   * portes à chaque requête, un robot étant un lecteur SANS compte (#19196) : fermé, il est vu
   * comme un lien mort (aperçu générique, jamais l'invitation d'un jeton inconnu). Une lecture
   * de la garde qui échoue ferme.
   */
  const readTracking = async (token: string): Promise<TrackingLinkUnfurlSource | null | 'closed'> => {
    const cached = trackingRows.get(token);
    const row = cached !== undefined ? cached : await loadTrackingLinkUnfurlSource(prisma, token);
    if (!row?.addressId) {
      if (cached === undefined) trackingRows.set(token, row);
      return row;
    }
    const opens = await addressLinkOpensTo(prisma, { token, createdBy: row.createdBy, addressId: row.addressId, originalUrl: row.originalUrl }, undefined)
      .catch((error: unknown) => {
        logWarn(fastify.log, 'Address link gate read failed — serving the generic preview', error);
        return false;
      });
    return opens ? row : 'closed';
  };

  /**
   * `GET /tracking-links/:token/og` — la page que lisent les robots d'aperçu
   * quand on colle `https://meeshy.me/l/<jeton>` (#10192, D-199). L'aperçu de
   * la cible PUBLIQUE, sinon le générique (`services/linkUnfurl/trackingLink.ts`).
   */
  fastify.get<{ Params: { token: string } }>('/tracking-links/:token/og', {
    schema: {
      description: 'Aperçu d’un lien suivi pour les robots d’aperçu des messageries (#10192) : une cible web extérieure d’un lien actif renvoie le robot vers elle (302, aucun clic compté) ; une invitation Meeshy ouverte et publique rend son aperçu ; un contenu (post, réel, story, humeur) qu’un lecteur sans compte peut lire rend sa carte (#3673) ; tout le reste rend l’aperçu générique de Meeshy, en 200.',
      tags: ['tracking-links'],
      summary: 'Aperçu d’un lien suivi pour les robots',
      params: {
        type: 'object',
        required: ['token'],
        properties: { token: { type: 'string' } }
      },
      response: {
        200: { description: 'Document HTML portant les balises Open Graph et Twitter Card', type: 'string' },
        302: { description: 'Redirection du robot vers la cible web publique du lien' },
        429: errorResponseSchema
      }
    },
    config: { rateLimit: unfurlRateLimit('tracking-unfurl') }
  }, async (request, reply: FastifyReply) => {
    const { token } = request.params;
    const now = new Date();
    const tracking = isTrackingToken(token)
      ? await readTracking(token).catch((error: unknown) => {
          logWarn(fastify.log, 'Tracking link unfurl read failed — serving the generic preview', error);
          return undefined;
        })
      : null;
    const decision = tracking === undefined || tracking === 'closed'
      ? { kind: 'generic' as const }
      : decideTrackingLinkUnfurl({ token, tracking, origin, now });

    if (decision.kind === 'redirect') {
      const isAddressLink = typeof tracking === 'object' && tracking !== null && Boolean(tracking.addressId);
      return reply
        .headers({
          'cache-control': isAddressLink ? 'private, no-store' : RESPONSE_HEADERS['cache-control'],
          'x-robots-tag': RESPONSE_HEADERS['x-robots-tag'],
          'referrer-policy': RESPONSE_HEADERS['referrer-policy']
        })
        .redirect(decision.location, 302);
    }

    if (decision.kind === 'content') {
      const content = atTrackingAddress(composeContentUnfurl({
        source: await readContent(decision.postId),
        acceptLanguage: request.headers['accept-language'],
        origin,
        now,
        indexable: indexableContent
      }), { origin, token });
      return reply
        .code(200)
        .headers(pageHeaders(CONTENT_RESPONSE_HEADERS, content))
        .type('text/html; charset=utf-8')
        .send(renderLinkUnfurlPage(content));
    }

    const source = decision.kind === 'invitation'
      ? await readSource(decision.identifier).catch((error: unknown) => {
          logWarn(fastify.log, 'Tracking link unfurl invitation read failed — serving the generic preview', error);
          return null;
        })
      : null;
    const unfurl = atTrackingAddress(composeLinkUnfurl({
      source,
      identifier: decision.kind === 'invitation' ? decision.identifier : '',
      acceptLanguage: request.headers['accept-language'],
      origin,
      now
    }), { origin, token });
    return reply
      .code(200)
      .headers(pageHeaders(RESPONSE_HEADERS, unfurl))
      .type('text/html; charset=utf-8')
      .send(renderLinkUnfurlPage(unfurl));
  });

  const affiliateRows = new BoundedTtlCache<string, AffiliateUnfurlSource | null>({
    maxSize: LINK_UNFURL_CACHE_MAX,
    ttlMs: LINK_UNFURL_CACHE_TTL_MS
  });

  const readAffiliate = async (token: string): Promise<AffiliateUnfurlSource | null> => {
    if (!isAffiliateToken(token)) return null;
    const cached = affiliateRows.get(token);
    if (cached !== undefined) return cached;
    const row = await loadAffiliateUnfurlSource(prisma, token);
    affiliateRows.set(token, row);
    return row;
  };

  /**
   * `GET /affiliate/:token/og` — la page que lisent les robots d'aperçu quand on
   * colle `https://meeshy.me/signup/affiliate/<jeton>` (#10559) : qui invite, sa
   * bannière sinon son avatar (`services/linkUnfurl/affiliate.ts`). Aucun clic
   * n'est compté.
   */
  fastify.get<{ Params: { token: string } }>('/affiliate/:token/og', {
    schema: {
      description: 'Aperçu d’un lien d’affiliation pour les robots d’aperçu des messageries (#10559). Nomme celui qui invite et montre sa bannière, sinon son avatar — ce que la validation publique du jeton sert déjà. Toujours 200 : un jeton fermé ou inconnu, ou un compte désactivé, rend l’aperçu générique de Meeshy.',
      tags: ['affiliate'],
      summary: 'Aperçu d’un lien d’affiliation pour les robots',
      params: {
        type: 'object',
        required: ['token'],
        properties: { token: { type: 'string' } }
      },
      response: {
        200: { description: 'Document HTML portant les balises Open Graph et Twitter Card', type: 'string' },
        429: errorResponseSchema
      }
    },
    config: { rateLimit: unfurlRateLimit('affiliate-unfurl') }
  }, async (request, reply: FastifyReply) => {
    const { token } = request.params;
    const source = await readAffiliate(token).catch((error: unknown) => {
      logWarn(fastify.log, 'Affiliate link unfurl read failed — serving the generic preview', error);
      return null;
    });
    const unfurl = composeAffiliateUnfurl({
      source,
      token,
      acceptLanguage: request.headers['accept-language'],
      origin,
      now: new Date()
    });
    return reply
      .code(200)
      .headers(pageHeaders(RESPONSE_HEADERS, unfurl))
      .type('text/html; charset=utf-8')
      .send(renderLinkUnfurlPage(unfurl));
  });

  const personRows = new BoundedTtlCache<string, PersonUnfurlSource | null>({
    maxSize: LINK_UNFURL_CACHE_MAX,
    ttlMs: LINK_UNFURL_CACHE_TTL_MS
  });

  const readPerson = async (handle: string): Promise<PersonUnfurlSource | null> => {
    if (!isPersonHandle(handle)) return null;
    const key = handle.toLowerCase();
    const cached = personRows.get(key);
    if (cached !== undefined) return cached;
    const row = await loadPersonUnfurlSource(prisma, handle);
    personRows.set(key, row);
    return row;
  };

  /**
   * Une personne nommée à un robot d'aperçu paie le budget d'identités distinctes (#23298), par
   * le site des fiches : un robot sans compte puise dans le budget des lecteurs sans compte de
   * son adresse, et la page puis son image ne coûtent qu'une fois (même personne). Un pseudo
   * inconnu coûte aussi. Au refus, à la panne de Redis ou sur toute erreur, la porte ne refuse
   * pas : elle sert ce qu'elle sert drapeau éteint (le générique, l'image de marque).
   */
  const personNameable = (request: FastifyRequest, handle: string, source: PersonUnfurlSource | null): Promise<boolean> =>
    profileIdentityVerdict(fastify, request, { handle, targetId: source?.id })
      .then((verdict) => verdict.kind === 'served')
      .catch((error: unknown) => {
        logWarn(fastify.log, 'Person unfurl budget check failed — serving the generic preview', error);
        return false;
      });

  /**
   * `GET /people/:username/og` — la page que lisent les robots d'aperçu quand on colle
   * `https://meeshy.me/u/<pseudo>` ou `https://meeshy.me/@<pseudo>` (#18865). Par défaut
   * l'aperçu GÉNÉRIQUE, sans lire `User` (#10205) ; drapeau allumé, la carte de profil au
   * niveau PUBLIC, jamais plus (`services/linkUnfurl/person.ts`).
   */
  fastify.get<{ Params: { username: string } }>('/people/:username/og', {
    schema: {
      description: 'Aperçu d’une fiche pour les robots d’aperçu des messageries (#18865). Par défaut l’aperçu générique de Meeshy, quel que soit le pseudo : un profil ne se montre qu’à un membre connecté (#10205). Drapeau serveur PERSON_UNFURL_NAMED_CARD=true : carte de profil au niveau PUBLIC. Toujours 200.',
      tags: ['links'],
      summary: 'Aperçu d’une fiche pour les robots',
      params: {
        type: 'object',
        required: ['username'],
        properties: { username: { type: 'string' } }
      },
      response: {
        200: { description: 'Document HTML portant les balises Open Graph et Twitter Card', type: 'string' },
        429: errorResponseSchema
      }
    },
    config: { rateLimit: unfurlRateLimit('person-unfurl') }
  }, async (request, reply: FastifyReply) => {
    const { username } = request.params;
    const read = !namedPersonCard || !isPersonHandle(username) ? null : await readPerson(username).catch((error: unknown) => {
      logWarn(fastify.log, 'Person unfurl read failed — serving the generic preview', error);
      return null;
    });
    const withheld = namedPersonCard && isPersonHandle(username) && !(await personNameable(request, username, read));
    const source = withheld ? null : read;
    const unfurl = composePersonUnfurl({
      source,
      handle: username,
      acceptLanguage: request.headers['accept-language'],
      origin,
      now: new Date()
    });
    // La page générique servie AU REFUS ne se garde pas : la fenêtre finie, le robot relit la carte.
    const headers = withheld ? { ...pageHeaders(RESPONSE_HEADERS, unfurl), 'cache-control': 'no-store' } : pageHeaders(RESPONSE_HEADERS, unfurl);
    return reply
      .code(200)
      .headers(headers)
      .type('text/html; charset=utf-8')
      .send(renderLinkUnfurlPage(unfurl));
  });

  /**
   * `GET /people/:username/og.png` — l'image que la page d'aperçu d'une fiche annonce en `og:image`
   * (#19396) : composée par la passerelle, au niveau PUBLIC, puis gardée sous son empreinte.
   * Drapeau `PERSON_UNFURL_NAMED_CARD` éteint : l'image de marque, SANS lire `User`. Un pseudo
   * inconnu, un compte désactivé ou supprimé, une personne cachée de la recherche rendent le MÊME 404.
   * La fiche est relue à chaque requête : ce qui cesse d'être public cesse de se montrer aussitôt.
   */
  fastify.get<{ Params: { username: string }; Querystring: { theme?: string; v?: string } }>('/people/:username/og.png', {
    schema: {
      description: 'Image d’aperçu (PNG 1200 × 630) d’une fiche pour les robots d’aperçu des messageries (#19396) : avatar ou initiales, nom, pseudo, bio, adresse courte et QR du profil, à la couleur d’accent de la personne — le niveau PUBLIC seulement. `theme=dark` : la variante sombre. `v` : l’empreinte de ce que l’image montre, que la page pose pour renouveler les caches. Drapeau PERSON_UNFURL_NAMED_CARD éteint : redirection vers l’image de marque. 404 identique pour un pseudo inconnu, désactivé ou caché de la recherche.',
      tags: ['links'],
      summary: 'Image d’aperçu d’une fiche pour les robots',
      params: {
        type: 'object',
        required: ['username'],
        properties: { username: { type: 'string' } }
      },
      querystring: {
        type: 'object',
        properties: {
          theme: { type: 'string', maxLength: 16 },
          v: { type: 'string', maxLength: 64 }
        }
      },
      response: {
        200: { description: 'Les octets du PNG', type: 'string', format: 'binary' },
        404: errorResponseSchema,
        429: errorResponseSchema
      }
    },
    config: { rateLimit: unfurlRateLimit('person-og-image') }
  }, async (request, reply: FastifyReply) => {
    const brand = `${origin}${LINK_UNFURL_IMAGE.path}`;
    if (!namedPersonCard) return reply.header('cache-control', 'public, max-age=60').redirect(brand, 302);
    const source = isPersonHandle(request.params.username)
      ? await loadPersonUnfurlSource(prisma, request.params.username).catch((error: unknown) => {
          logWarn(fastify.log, 'Person preview image read failed — serving the brand image', error);
          return undefined;
        })
      : null;
    if (source === undefined) return reply.header('cache-control', 'no-store').redirect(brand, 302);
    if (isPersonHandle(request.params.username) && !(await personNameable(request, request.params.username, source))) {
      return reply.header('cache-control', 'no-store').redirect(brand, 302);
    }
    const card = personOgCard({ source, origin, theme: request.query.theme === 'dark' ? 'dark' : 'light' });
    if (card === null) return sendNotFound(reply, 'Preview image not found', { code: 'NOT_FOUND' });
    const version = personOgVersion(card);
    const etag = `"${version}"`;
    reply.headers(ogImageHeaders(false)).header('etag', etag);
    if (ifNoneMatchMatches(request.headers['if-none-match'], etag)) return reply.code(304).send();
    const png = await personOgImageCache().get({ card, version }).catch((error: unknown) => {
      logWarn(fastify.log, 'Person preview image composition failed — redirecting to the brand image', error);
      return null;
    });
    if (png === null) {
      reply.removeHeader('etag');
      return reply.header('cache-control', 'no-store').redirect(brand, 302);
    }
    return reply.code(200).type('image/png').send(png);
  });

  /**
   * `GET /posts/:postId/og` — la page que lisent les robots d'aperçu quand on colle
   * `https://meeshy.me/post/<id>` (et `/reel/`, `/story/`, `/mood/`, `/feeds/post/`, #3673) :
   * le type et l'auteur, le texte, le média — sous la loi de lecture anonyme
   * (`services/linkUnfurl/content.ts`). Aucune vue n'est comptée : un robot n'est pas un lecteur.
   */
  fastify.get<{ Params: { postId: string } }>('/posts/:postId/og', {
    schema: {
      description: 'Aperçu d’un contenu (post, réel, story, humeur) pour les robots d’aperçu des messageries (#3673). Nomme le type et l’auteur, sert le texte (dans la langue du robot quand une traduction existe) et le média, si un lecteur sans compte peut lire ce contenu ; sinon l’aperçu générique de Meeshy, le même pour tous. Toujours 200.',
      tags: ['posts'],
      summary: 'Aperçu d’un contenu pour les robots',
      params: {
        type: 'object',
        required: ['postId'],
        properties: { postId: { type: 'string' } }
      },
      response: {
        200: { description: 'Document HTML portant les balises Open Graph et Twitter Card', type: 'string' },
        429: errorResponseSchema
      }
    },
    config: { rateLimit: unfurlRateLimit('content-unfurl') }
  }, async (request, reply: FastifyReply) => {
    const unfurl = composeContentUnfurl({
      source: await readContent(request.params.postId),
      acceptLanguage: request.headers['accept-language'],
      origin,
      now: new Date(),
      indexable: indexableContent
    });
    return reply
      .code(200)
      .headers(pageHeaders(CONTENT_RESPONSE_HEADERS, unfurl))
      .type('text/html; charset=utf-8')
      .send(renderLinkUnfurlPage(unfurl));
  });

  /**
   * `GET /posts/:postId/og.png` — l'image que la page d'aperçu d'un contenu annonce en
   * `og:image` (#21169) : composée par la passerelle au premier robot, puis gardée. Même loi
   * que la page, relue à chaque requête : un contenu inconnu, privé, supprimé ou retiré rend
   * le MÊME 404, qui ne dit pas s'il a existé. Aucune vue n'est comptée.
   */
  fastify.get<{ Params: { postId: string }; Querystring: { l?: string; f?: OgFormat; v?: string } }>('/posts/:postId/og.png', {
    schema: {
      description: 'Image d’aperçu (PNG 1200 × 630, ou 1200 × 1200 avec `f=square`) d’un contenu qu’un lecteur sans compte peut lire, composée par la passerelle pour les robots d’aperçu des messageries (#21169) : la vignette d’une vidéo, l’image, le son ou le texte sur le visuel de sa graine, sous l’auteur et le type — jamais un compteur ni une date. `l` : la langue du texte servi. `v` : l’empreinte de ce que l’image montre, que la page pose pour renouveler les caches. 404 identique pour un contenu inconnu ou hors de portée.',
      tags: ['posts'],
      summary: 'Image d’aperçu d’un contenu pour les robots',
      params: {
        type: 'object',
        required: ['postId'],
        properties: { postId: { type: 'string' } }
      },
      querystring: {
        type: 'object',
        properties: {
          l: { type: 'string', maxLength: 16 },
          f: { type: 'string', enum: ['wide', 'square'] },
          v: { type: 'string', maxLength: 64 }
        }
      },
      response: {
        200: { description: 'Les octets du PNG', type: 'string', format: 'binary' },
        404: errorResponseSchema,
        429: errorResponseSchema
      }
    },
    config: { rateLimit: unfurlRateLimit('content-og-image') }
  }, async (request, reply: FastifyReply) => {
    const source = await readContent(request.params.postId);
    const language = unfurlLanguageOf(request.query.l) ?? unfurlLanguageOf(source?.originalLanguage) ?? 'fr';
    const card = contentOgCard({ source, language, now: new Date() });
    if (source === null || card === null) return sendNotFound(reply, 'Preview image not found', { code: 'NOT_FOUND' });
    const format: OgFormat = request.query.f === 'square' ? 'square' : 'wide';
    const etag = `"${ogCardVersion(card)}-${format}"`;
    reply.headers(ogImageHeaders(indexableContent)).header('etag', etag);
    if (ifNoneMatchMatches(request.headers['if-none-match'], etag)) return reply.code(304).send();
    const png = await ogImageCache().get({ postId: source.id, card, format }).catch((error: unknown) => {
      logWarn(fastify.log, 'Content preview image composition failed — redirecting to the brand image', error);
      return null;
    });
    if (png === null) {
      reply.removeHeader('etag');
      return reply.header('cache-control', 'no-store').redirect(`${origin}${LINK_UNFURL_IMAGE.path}`, 302);
    }
    return reply.code(200).type('image/png').send(png);
  });

  /**
   * `GET /posts/:postId/og.audio` — le son que la page d'aperçu d'un contenu annonce en
   * `og:audio` (#24427) : la porte de la passerelle, jamais l'adresse du fichier nu, sous la
   * MÊME loi que la page, relue à chaque requête. Un contenu inconnu, hors de portée, ou qui ne
   * s'annonce pas par un son rend le MÊME 404, sans rien lire du stockage. Aucune écoute n'est comptée.
   */
  fastify.get<{ Params: { postId: string }; Querystring: { v?: string } }>('/posts/:postId/og.audio', {
    schema: {
      description: 'Le son (tel que stocké, 15 Mo au plus) qu’embarque l’aperçu d’un contenu qu’un lecteur sans compte peut lire et qui se montre par un son, pour les robots d’aperçu des messageries (#24427). `v` : l’empreinte du fichier, que la page pose pour renouveler les caches. 404 identique pour un contenu inconnu, hors de portée ou sans son.',
      tags: ['posts'],
      summary: 'Son embarqué dans l’aperçu d’un contenu pour les robots',
      params: {
        type: 'object',
        required: ['postId'],
        properties: { postId: { type: 'string' } }
      },
      querystring: {
        type: 'object',
        properties: { v: { type: 'string', maxLength: 64 } }
      },
      response: {
        200: { description: 'Les octets du son', type: 'string', format: 'binary' },
        404: errorResponseSchema,
        429: errorResponseSchema
      }
    },
    config: { rateLimit: unfurlRateLimit('content-og-audio') }
  }, async (request, reply: FastifyReply) => {
    const source = await readContent(request.params.postId);
    const audio = contentOgAudio({ source, now: new Date() });
    if (audio === null) return sendNotFound(reply, 'Preview audio not found', { code: 'NOT_FOUND' });
    const etag = `"${ogAudioVersion(audio)}"`;
    if (ifNoneMatchMatches(request.headers['if-none-match'], etag)) {
      return reply.code(304).headers({ ...ogImageHeaders(false), etag }).send();
    }
    const served = await ogAudioStream(audio.key).catch((error: unknown) => {
      logWarn(fastify.log, 'Content preview audio read failed', error);
      return null;
    });
    if (served === null) return sendNotFound(reply, 'Preview audio not found', { code: 'NOT_FOUND' });
    served.stream.on('error', (error: Error) => logWarn(fastify.log, 'Content preview audio stream failed', error));
    return reply
      .code(200)
      .headers({ ...ogImageHeaders(false), etag, 'content-length': String(served.size) })
      .type(audio.type)
      .send(served.stream);
  });
}

/**
 * Une invitation dépliée par son lien SUIVI garde l'adresse suivie : la carte
 * d'une messagerie ouvre `og:url`, et c'est `/l/<jeton>` qui compte le clic.
 * Le générique, lui, ne nomme aucune adresse.
 *
 * Une page servie à `/l/<jeton>` ne s'indexe JAMAIS (#22422) : un lien suivi compte ses
 * ouvertures. Elle garde l'adresse canonique du contenu, que les moteurs indexent, elle.
 */
function atTrackingAddress(unfurl: LinkUnfurl, params: { readonly origin: string; readonly token: string }): LinkUnfurl {
  if (unfurl.url === `${params.origin}/`) return { ...unfurl, indexable: false };
  const url = `${params.origin}/l/${encodeURIComponent(params.token)}`;
  return { ...unfurl, url, openUrl: `${url}?${LINK_UNFURL_OPEN_QUERY}`, indexable: false };
}
