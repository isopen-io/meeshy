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
 *
 * Pas de `sendSuccess` ici, et c'est le seul écart à la règle de réponse : un
 * robot d'aperçu lit du HTML, pas une enveloppe JSON.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { BoundedTtlCache } from '../../utils/bounded-cache';
import { logWarn } from '../../utils/logger';
import {
  composeLinkUnfurl,
  isUnfurlableIdentifier,
  LINK_UNFURL_OPEN_QUERY,
  loadLinkUnfurlSource,
  renderLinkUnfurlPage,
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
import { CONTENT_CARD_IMAGE, renderContentCardImage } from '../../services/linkUnfurl/contentCardImage';
import { LINK_UNFURL_IMAGE } from '../../services/linkUnfurl/page';
import { addressLinkOpensTo } from '../../services/profile-addresses/address-link-gate';
import {
  composePersonUnfurl,
  isPersonHandle,
  loadPersonUnfurlSource,
  type PersonUnfurlSource
} from '../../services/linkUnfurl/person';
import {
  composeContentCardImage,
  composeContentUnfurl,
  isContentUnfurlId,
  loadContentUnfurlSource,
  type ContentUnfurlSource
} from '../../services/linkUnfurl/content';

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
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  vary: 'Accept-Language, User-Agent'
} as const;

const CONTENT_RESPONSE_HEADERS = {
  ...RESPONSE_HEADERS,
  'cache-control': `public, max-age=${CONTENT_UNFURL_MAX_AGE_SECONDS}`
} as const;

const CONTENT_IMAGE_HEADERS = {
  'cache-control': `public, max-age=${CONTENT_UNFURL_MAX_AGE_SECONDS}`,
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  vary: 'Accept-Language'
} as const;

/** Une langue demandée par l'adresse de la carte : une étiquette courte, rien d'autre. */
const CARD_LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;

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

export function registerLinkUnfurlRoute(
  fastify: FastifyInstance,
  deps: { readonly prisma: PrismaClient; readonly origin: string; readonly namedPersonCard?: boolean }
): void {
  const { prisma, origin } = deps;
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
      .headers(RESPONSE_HEADERS)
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
      const content = composeContentUnfurl({
        source: await readContent(decision.postId),
        acceptLanguage: request.headers['accept-language'],
        origin,
        now
      });
      return reply
        .code(200)
        .headers(CONTENT_RESPONSE_HEADERS)
        .type('text/html; charset=utf-8')
        .send(renderLinkUnfurlPage(atTrackingAddress(content, { origin, token })));
    }

    const source = decision.kind === 'invitation'
      ? await readSource(decision.identifier).catch((error: unknown) => {
          logWarn(fastify.log, 'Tracking link unfurl invitation read failed — serving the generic preview', error);
          return null;
        })
      : null;
    const unfurl = composeLinkUnfurl({
      source,
      identifier: decision.kind === 'invitation' ? decision.identifier : '',
      acceptLanguage: request.headers['accept-language'],
      origin,
      now
    });
    return reply
      .code(200)
      .headers(RESPONSE_HEADERS)
      .type('text/html; charset=utf-8')
      .send(renderLinkUnfurlPage(atTrackingAddress(unfurl, { origin, token })));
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
      .headers(RESPONSE_HEADERS)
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
    const source = !namedPersonCard ? null : await readPerson(username).catch((error: unknown) => {
      logWarn(fastify.log, 'Person unfurl read failed — serving the generic preview', error);
      return null;
    });
    const unfurl = composePersonUnfurl({
      source,
      handle: username,
      acceptLanguage: request.headers['accept-language'],
      origin,
      now: new Date()
    });
    return reply
      .code(200)
      .headers(RESPONSE_HEADERS)
      .type('text/html; charset=utf-8')
      .send(renderLinkUnfurlPage(unfurl));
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
      now: new Date()
    });
    return reply
      .code(200)
      .headers(CONTENT_RESPONSE_HEADERS)
      .type('text/html; charset=utf-8')
      .send(renderLinkUnfurlPage(unfurl));
  });

  /**
   * `GET /posts/:postId/og-image` — la carte-image du TEXTE d'un contenu sans visuel
   * (#21063), que la page ci-dessus pose en `og:image`. Même loi de lecture anonyme :
   * tout ce qui n'a pas de carte — contenu réservé, expiré, inconnu, illustré, ou dont
   * la police ne sait pas écrire le texte — renvoie à l'image de marque, la même pour tous.
   */
  fastify.get<{ Params: { postId: string }; Querystring: { lang?: string } }>('/posts/:postId/og-image', {
    schema: {
      description: 'Carte-image PNG 1200×630 du texte d’un contenu sans visuel (post, humeur, story), pour les robots d’aperçu (#21063). Servie seulement si un lecteur sans compte peut lire ce contenu et si son texte se dessine ; sinon redirection vers l’image de marque, la même pour tous.',
      tags: ['posts'],
      summary: 'Carte-image du texte d’un contenu pour les robots',
      params: {
        type: 'object',
        required: ['postId'],
        properties: { postId: { type: 'string' } }
      },
      querystring: {
        type: 'object',
        properties: { lang: { type: 'string', maxLength: 12 } }
      },
      response: {
        200: { description: 'Image PNG 1200×630', type: 'string', format: 'binary' },
        429: errorResponseSchema
      }
    },
    config: { rateLimit: unfurlRateLimit('content-card-image') }
  }, async (request, reply: FastifyReply) => {
    const asked = request.query.lang;
    const card = composeContentCardImage({
      source: await readContent(request.params.postId),
      acceptLanguage: asked !== undefined && CARD_LANGUAGE.test(asked) ? asked : request.headers['accept-language'],
      now: new Date()
    });
    const image = card === null ? null : await renderContentCardImage(card).catch((error: unknown) => {
      logWarn(fastify.log, 'Content card image render failed — redirecting to the brand image', error);
      return null;
    });
    if (image === null) {
      return reply.headers(CONTENT_IMAGE_HEADERS).redirect(`${origin}${LINK_UNFURL_IMAGE.path}`, 302);
    }
    return reply.code(200).headers(CONTENT_IMAGE_HEADERS).type(CONTENT_CARD_IMAGE.type).send(image);
  });
}

/**
 * Une invitation dépliée par son lien SUIVI garde l'adresse suivie : la carte
 * d'une messagerie ouvre `og:url`, et c'est `/l/<jeton>` qui compte le clic.
 * Le générique, lui, ne nomme aucune adresse.
 */
function atTrackingAddress(unfurl: LinkUnfurl, params: { readonly origin: string; readonly token: string }): LinkUnfurl {
  if (unfurl.url === `${params.origin}/`) return unfurl;
  const url = `${params.origin}/l/${encodeURIComponent(params.token)}`;
  return { ...unfurl, url, openUrl: `${url}?${LINK_UNFURL_OPEN_QUERY}` };
}
