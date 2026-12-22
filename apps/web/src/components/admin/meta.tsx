import { useEffect, useState, type ReactNode } from 'react';

import type { AdminMoment } from '@/lib/admin/interpret/types';
import { currentAdminLanguage, translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';
import { copyPlainText } from '@/lib/view/copy-text';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';

import { AdminGlyph } from './admin-glyph';
import { BRAND, EDGE, INK, INK2, INK3, SURFACE } from './tone';

/** Le panneau « Métadonnées » d'une fiche : une carte, un titre, une liste de définitions. */
export function AdminMetaPanel({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="grid gap-3 rounded-card p-4 md:p-5" style={{ backgroundColor: SURFACE, border: `1px solid ${EDGE}` }}>
      <h2 className="text-title font-semibold" style={{ color: INK }}>
        {title}
      </h2>
      <dl className="grid gap-3">{children}</dl>
    </section>
  );
}

/**
 * UNE MÉTADONNÉE, INTERPRÉTÉE (#8876) — le libellé traduit, la valeur humaine
 * (qui REVIENT à la ligne, jamais tronquée) et, quand le sens n'est pas
 * évident, une phrase dessous.
 */
export function AdminMetaRow({
  label,
  value,
  explain,
  anchor,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly explain?: string | null;
  readonly anchor?: string;
}) {
  return (
    <div {...(anchor === undefined ? {} : { 'data-admin-meta': anchor })} className="grid gap-0.5">
      <dt className="text-caption" style={{ color: INK2 }}>
        {label}
      </dt>
      <dd className="min-w-0 break-words text-body" style={{ color: INK }}>
        {value}
      </dd>
      {explain === undefined || explain === null ? null : (
        <dd className="text-caption" style={{ color: INK3 }}>
          {explain}
        </dd>
      )}
    </div>
  );
}

const COPIED_MS = 1500;

/**
 * **LE BOUTON « COPIER » DE L'ADMINISTRATION** (#25402) — un seul dessin pour l'identifiant
 * technique, les adresses d'un lien de suivi et la clé révélée d'un lien de partage. Une copie
 * réussie se VOIT (« Copié » et la coche pendant 1,5 s) et se DIT une fois : par la pastille
 * quand l'hôte en a une, sinon par une région voisine du bouton — le cas d'un dialogue modal
 * qui rend la pastille inerte. Le nom du bouton reste « Copier » ou « Copié ».
 */
export function AdminCopyButton({
  language,
  value,
  anchor,
  label,
  copiedMessage,
  onAnnounce,
}: {
  readonly language: AdminLanguage;
  readonly value: string;
  readonly anchor: string;
  readonly label: string;
  readonly copiedMessage: string;
  readonly onAnnounce?: (message: string, tone?: AnnouncementTone) => void;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    const outcome = await copyPlainText(value);
    if (outcome !== 'copied') {
      setCopied(false);
      onAnnounce?.(translateAdmin(language, 'admin.kit.copyFailed'), 'error');
      return;
    }
    setCopied(true);
    onAnnounce?.(copiedMessage, 'neutral');
  };

  return (
    <>
      <button
        type="button"
        data-admin-action={anchor}
        data-admin-copied={copied ? 'true' : 'false'}
        onClick={() => void copy()}
        className="btn-press inline-flex items-center gap-1 rounded-chip px-3 text-caption font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ minHeight: 44, color: BRAND, outlineColor: BRAND }}
      >
        <AdminGlyph name={copied ? 'check' : 'copy'} size={14} />
        {copied ? translateAdmin(language, 'admin.kit.copiedShort') : label}
      </button>
      {onAnnounce === undefined ? (
        <span role="status" className="sr-only">
          {copied ? copiedMessage : ''}
        </span>
      ) : null}
    </>
  );
}

/**
 * LA LIGNE « IDENTIFIANT TECHNIQUE » (#8876) — le SEUL endroit où un
 * identifiant s'écrit. Il est copiable, et la copie se voit et s'annonce.
 */
export function AdminTechnicalId({
  language,
  id,
  label,
  onAnnounce,
}: {
  readonly language: AdminLanguage;
  readonly id: string;
  readonly label?: string;
  readonly onAnnounce?: (message: string, tone?: AnnouncementTone) => void;
}) {
  return (
    <AdminMetaRow
      anchor="technicalId"
      label={label ?? translateAdmin(language, 'admin.kit.techId')}
      value={
        <span className="flex flex-wrap items-center gap-2">
          <code data-admin-technical-id className="font-mono text-caption" style={{ color: INK2, overflowWrap: 'anywhere' }}>
            {id}
          </code>
          <AdminCopyButton
            language={language}
            value={id}
            anchor="copy-technical-id"
            label={translateAdmin(language, 'admin.kit.copy')}
            copiedMessage={translateAdmin(language, 'admin.kit.copied')}
            {...(onAnnounce === undefined ? {} : { onAnnounce })}
          />
        </span>
      }
    />
  );
}

/**
 * **UNE VALEUR ABSENTE** — le tiret se VOIT, et se DIT : un `aria-label` sur un `<span>` sans rôle
 * n'est pas annoncé, donc « — » se lisait comme rien du tout. Le tiret est masqué aux technologies
 * d'assistance et remplacé par « Non renseigné » en texte visuellement caché.
 */
export function AdminNotProvided({ language = currentAdminLanguage() }: { readonly language?: AdminLanguage }) {
  return (
    <span data-admin-not-provided="">
      <span aria-hidden="true">—</span>
      <span className="sr-only">{translateAdmin(language, 'admin.value.notProvided')}</span>
    </span>
  );
}

/**
 * Un instant : `<time>` — le relatif (« il y a 3 min ») lu, l'absolu, ou les deux. `null` se dit « — ».
 *
 * L'absolu vivait seulement dans `title`, qu'un écran tactile, le clavier et la plupart des lecteurs
 * d'écran n'atteignent pas : la variante relative le porte désormais aussi en texte visuellement
 * caché, et l'infobulle reste pour la souris.
 */
export function AdminMomentText({
  moment,
  variant = 'relative',
}: {
  readonly moment: AdminMoment | null;
  readonly variant?: 'relative' | 'absolute' | 'both';
}) {
  if (moment === null) return <AdminNotProvided />;
  const text =
    variant === 'absolute' ? moment.absolute : variant === 'both' ? `${moment.absolute} · ${moment.relative}` : moment.relative;
  return (
    <time dateTime={moment.iso} title={moment.absolute}>
      {text}
      {variant === 'relative' ? <span className="sr-only"> ({moment.absolute})</span> : null}
    </time>
  );
}
