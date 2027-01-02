import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import { Sheet } from '@/components/sheet';
import { useAdminMotive } from '@/lib/admin/use-admin-motive';
import { translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';

import { AdminGlyph } from './admin-glyph';
import { AdminButton } from './button';
import { AdminInfoAlone } from './admin-glyph';
import { AdminFormError, motiveState } from './form';
import { BRAND, EDGE, INK, INK2, SURFACE } from './tone';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2';

/**
 * **TOUT GESTE DESTRUCTIF OU SENSIBLE PASSE PAR ICI** (#8876) — une feuille
 * centrée qui DIT ce qui va se passer (effets de bord compris), nomme le geste
 * par son verbe exact (« Fermer le lien », jamais « OK »), et, quand la
 * passerelle exige un motif, le DEMANDE : tant qu'il est plus court que son
 * minimum, la confirmation reste désactivée.
 *
 * Le focus part sur le champ du motif s'il y en a un, sinon sur « Annuler » :
 * le geste destructif n'est jamais celui que « Entrée » déclenche par
 * inadvertance. Échap et le retour matériel annulent (la feuille s'en charge).
 *
 * `onConfirm` reçoit le motif NETTOYÉ (espaces de bord retirés), ou `null` sans
 * champ de motif. Pendant `busy`, les deux boutons sont désactivés ; une
 * `error` se dit sous le corps, en alerte.
 *
 * **LE RANG SOUVERAIN N'ÉCRIT PAS DE MOTIF** (spec 2026-10-04 § 4, directive
 * porteur : « BIGBOSS n'a besoin de rien justifier »). La feuille lit le rang
 * SERVI (`useAdminReach().isSovereign`, la lecture unique de la matrice) : pour
 * lui, le champ n'est pas rendu, quel que soit `motive`, et la confirmation
 * rend `null` — l'appelant envoie alors le geste SANS `reason`, ce que la
 * passerelle accepte de ce seul rang (le geste reste consigné au journal). La
 * décision vit ICI, une fois : chaque écran qui passe par cette feuille en
 * profite sans la recopier. Tant que la matrice n'est pas lue, le lecteur
 * n'est pas souverain — le champ s'affiche (fermé par défaut).
 *
 * **L'ADMIN NON PLUS NE SE JUSTIFIE PAS** (demande porteur 2026-10-13, #10562) : pour
 * le rang d'administration, le motif est PROPOSÉ (`useAdminMotive().fallback`, « Contrôle
 * aléatoire, test de fonctionnalité et suivi client ») : le champ s'ouvre DÉJÀ REMPLI, la
 * confirmation est offerte d'emblée, et le motif se réécrit sans geste de plus ; vidé, c'est
 * encore le motif proposé qui part. La passerelle n'exemptant que BIGBOSS, il part ÉCRIT.
 *
 * **CHANGER UNE VISIBILITÉ FAIT EXCEPTION** (`motive.optionalFor`, #26974) : aucun motif
 * n'est prérempli. MODERATOR doit l'écrire ; ADMIN et BIGBOSS peuvent confirmer sans lui, et la
 * clé `reason` ne part alors pas. L'auteur est toujours prévenu du geste d'un ADMIN ; de celui
 * de BIGBOSS, seulement avec un motif. La feuille le dit tant que le champ est vide. Quand une
 * publication visée est HORS LIGNE, le geste la remet en ligne : ADMIN l'écrit alors aussi.
 *
 * Une NOTE n'est pas un motif (`motive.kind === 'note'`) : les notes d'un
 * dossier de signalement sont son CONTENU, pas une justification du geste —
 * elles restent offertes à tous les rangs, souverain compris, et rien n'y est proposé.
 *
 * **LE DESSIN** (#10562) — un disque de ton (danger : avertissement, sinon information)
 * ouvre la feuille ; les deux gestes sont de GROS boutons (52 px), côte à côte dès 640 px,
 * empilés sur un téléphone, le geste confirmé en dernier, là où le pouce arrive.
 */
export function AdminConfirmSheet({
  language,
  title,
  body,
  detail,
  audited = true,
  confirmLabel,
  tone,
  motive: requested,
  busy,
  error,
  onConfirm,
  onCancel,
  children,
}: {
  readonly language: AdminLanguage;
  readonly title: string;
  readonly body: string;
  /** Le détail SECONDAIRE de la conséquence, derrière un (i) : la phrase de `body` reste la seule lue d'emblée. */
  readonly detail?: { readonly question: string; readonly text: string };
  /** La ligne commune « ce geste est consigné au journal d'audit » — dite UNE fois ici, jamais dans les corps. */
  readonly audited?: boolean;
  readonly confirmLabel: string;
  readonly tone: 'danger' | 'primary';
  readonly motive?: {
    readonly label: string;
    readonly minLength: number;
    readonly required: boolean;
    /** `'motive'` (défaut) : une justification, que le rang souverain n'écrit pas. `'note'` : un contenu du dossier, offert à tous. */
    readonly kind?: 'motive' | 'note';
    /** La borne de la passerelle : la saisie s'y arrête, et le compteur la dit une fois le minimum atteint (#25549). */
    readonly maxLength?: number;
    /** Jamais prérempli (#26974) : les rangs qui peuvent s'en passer — `'administration'` (ADMIN et BIGBOSS) ou `'sovereign'` (BIGBOSS seul). Les autres l'écrivent. */
    readonly optionalFor?: 'administration' | 'sovereign';
  };
  readonly busy: boolean;
  readonly error?: string | null;
  readonly onConfirm: (motive: string | null) => void;
  readonly onCancel: () => void;
  readonly children?: ReactNode;
}) {
  const rank = useAdminMotive(language);
  const isNote = requested?.kind === 'note';
  const explicit = requested?.optionalFor !== undefined;
  const optional = explicit && (rank.sovereign || (requested?.optionalFor === 'administration' && rank.fallback !== undefined));
  const motive = rank.sovereign && !isNote && !explicit ? undefined : requested;
  const fallback = motive === undefined || isNote || explicit ? undefined : rank.fallback;
  const [text, setText] = useState(fallback ?? '');
  const field = useRef<HTMLTextAreaElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const motiveId = useId();

  /* `<dialog>.showModal()` (la feuille) place le focus sur le premier élément
     focalisable APRÈS les effets des enfants : on attend un tour pour le
     reprendre, sans quoi il resterait sur la croix de fermeture. */
  useEffect(() => {
    const timer = setTimeout(() => (motive === undefined ? actions.current?.querySelector<HTMLButtonElement>('[data-admin-action="cancel"]') : field.current)?.focus(), 0);
    return () => clearTimeout(timer);
  }, [motive]);

  /* La règle du motif est celle du kit (`motiveState`, #9463) ; le rang souverain est déjà
     tranché plus haut (`motive` absent), sauf quand la raison est facultative : ADMIN en est alors dispensé comme lui. */
  const state = motiveState({
    text,
    minLength: motive?.minLength ?? 0,
    required: motive?.required ?? false,
    sovereign: optional,
    whenSovereign: 'optional',
    fallback,
  });
  const trimmed = state.trimmed;
  const tooShort = motive !== undefined && state.tooShort;
  const sent = motive === undefined ? null : fallback === undefined && !optional ? trimmed : state.sent;
  const maxLength = motive?.maxLength;
  const bounded = (value: string) => (maxLength === undefined ? value : value.slice(0, maxLength));

  return (
    <Sheet title={title} presentation="centered" bodyAs="div" closeLabel={translateAdmin(language, 'admin.kit.close')} onClose={onCancel}>
      <div data-admin-confirm data-admin-confirm-tone={tone} className="grid gap-5 px-5 pb-5 pt-2">
        <div className="flex items-start gap-4">
          <span
            aria-hidden="true"
            data-admin-confirm-glyph
            className="grid shrink-0 place-items-center rounded-full"
            style={{
              width: 48,
              height: 48,
              color: tone === 'danger' ? 'var(--color-danger)' : BRAND,
              backgroundColor: `color-mix(in srgb, ${tone === 'danger' ? 'var(--color-danger)' : BRAND} 14%, transparent)`,
            }}
          >
            <AdminGlyph name={tone === 'danger' ? 'warning' : 'info'} size={24} />
          </span>
          <div className="grid min-w-0 flex-1 gap-1 pt-1">
            <p className="text-body" style={{ color: INK }}>
              {body}
            </p>
            {detail === undefined ? null : <AdminInfoAlone question={detail.question} text={detail.text} anchor="confirm-detail" />}
            {audited ? (
              <p data-admin-confirm-audited className="text-caption" style={{ color: INK2 }}>
                {translateAdmin(language, 'admin.kit.confirm.audited')}
              </p>
            ) : null}
          </div>
        </div>

        {children}

        {motive === undefined ? null : (
          <label htmlFor={motiveId} className="grid gap-1">
            <span className="text-caption font-medium" style={{ color: INK2 }}>
              {optional ? translateAdmin(language, 'admin.kit.motiveOptional') : fallback === undefined ? motive.label : translateAdmin(language, 'admin.kit.motiveProposed')}
            </span>
            <textarea
              id={motiveId}
              ref={field}
              data-admin-motive
              {...(fallback === undefined ? {} : { 'data-admin-motive-proposed': text.trim() === fallback.trim() ? 'intact' : 'rewritten' })}
              rows={3}
              value={text}
              {...(maxLength === undefined ? {} : { maxLength })}
              {...(fallback === undefined ? {} : { placeholder: fallback })}
              onInput={(event) => setText(bounded(event.currentTarget.value))}
              onChange={() => undefined}
              aria-describedby={`${motiveId}-count`}
              className={`rounded-card px-4 py-3 text-body ${FOCUS}`}
              style={{ backgroundColor: SURFACE, border: `1px solid ${EDGE}`, color: INK, outlineColor: BRAND }}
            />
            <span
              id={`${motiveId}-count`}
              data-admin-motive-count
              {...(maxLength === undefined ? {} : { 'data-admin-motive-full': String(text.length >= maxLength) })}
              className="text-caption tabular-nums"
              style={{ color: tooShort ? 'var(--color-danger)' : INK2 }}
            >
              {optional && trimmed === ''
                ? translateAdmin(language, rank.sovereign ? 'admin.kit.motiveOptionalNote' : 'admin.kit.motiveOptionalTold')
                : state.defaulted
                  ? translateAdmin(language, 'admin.kit.motiveDefaultNote')
                  : fallback !== undefined && trimmed === fallback.trim()
                    ? translateAdmin(language, 'admin.kit.motiveProposedNote')
                    : maxLength !== undefined && trimmed.length >= motive.minLength
                      ? translateAdmin(language, 'admin.kit.confirm.motiveCountMax', { count: String(text.length), max: String(maxLength) })
                      : translateAdmin(language, 'admin.kit.confirm.motiveCount', { count: String(trimmed.length), min: String(motive.minLength) })}
            </span>
          </label>
        )}

        <AdminFormError text={error ?? ''} data={{ 'data-admin-confirm-error': '' }} />

        <div ref={actions} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <AdminButton size="lg" disabled={busy} data={{ 'data-admin-action': 'cancel' }} onClick={onCancel}>
            {translateAdmin(language, 'admin.kit.cancel')}
          </AdminButton>
          <AdminButton size="lg" tone={tone} filled={tone === 'danger'} busy={busy} disabled={tooShort} data={{ 'data-admin-action': 'confirm' }} onClick={() => onConfirm(sent)}>
            {busy ? translateAdmin(language, 'admin.kit.confirm.busy') : confirmLabel}
          </AdminButton>
        </div>
      </div>
    </Sheet>
  );
}
