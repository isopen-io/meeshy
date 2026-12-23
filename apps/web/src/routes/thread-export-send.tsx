import { Glyph, GlyphSvg } from '@/components/glyph';
import { EXPORT_CARD_GLYPHS } from '@/components/glyphs-export-card';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import type { MessageCardIntent } from '@/lib/export/deliver-message-card';
import type { CardOutput } from '@/lib/export/message-card-output';
import { translate } from '@/lib/i18n-catalog';
import { translateExportCard } from '@/lib/i18n-export-card-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { OutputPicker } from './thread-export-output';

/**
 * **LA SORTIE** (#25965, `imager-vue-finale.md` § 1.6) — sous quelle forme, et
 * vers où. Un seul rang : quand il y a une forme à choisir, « Partager » se
 * réduit à son glyphe pour que les trois tiennent sur un téléphone.
 *
 * Un geste fait avant que la carte soit prête n'est pas refusé : il est retenu,
 * et son bouton le dit jusqu'à ce que la carte parte.
 */
export function SendBar({
  language,
  outputs,
  output,
  busy,
  disabled,
  onOutput,
  onSend,
}: {
  readonly language: InterfaceLanguage;
  readonly outputs: readonly CardOutput[];
  readonly output: CardOutput;
  /** L'envoi en cours, ou retenu jusqu'à ce que la carte soit prête. */
  readonly busy: MessageCardIntent | null;
  readonly disabled: boolean;
  readonly onOutput: (output: CardOutput) => void;
  readonly onSend: (intent: MessageCardIntent) => void;
}) {
  const several = outputs.length > 1;
  const share = translateExportCard(language, 'export.card.share');
  const glyph = <GlyphSvg glyph={EXPORT_CARD_GLYPHS.export} size={several ? 20 : 18} />;
  const waiting = translate(language, 'media_hub.loading');
  return (
    <div className="flex items-center gap-2 px-3 pb-3 pt-2">
      <OutputPicker language={language} outputs={outputs} output={output} onOutput={onOutput} />
      {several ? (
        <MeeshyGlassButton label={share} glyph={glyph} tone="theme" busy={busy === 'share'} disabled={disabled || busy !== null} onPress={() => onSend('share')} data={{ 'data-export-share': '' }} />
      ) : (
        <div className="min-w-0 flex-1">
          <MeeshyButton
            kind="glass"
            shape="capsule"
            width="fill"
            title={share}
            glyph={glyph}
            isPending={busy === 'share'}
            pendingLabel={waiting}
            disabled={disabled || busy === 'save'}
            onPress={() => onSend('share')}
            data={{ 'data-export-share': '' }}
          />
        </div>
      )}
      <div className={several ? 'shrink-0' : 'min-w-0 flex-1'}>
        <MeeshyButton
          kind="accent"
          shape="capsule"
          width={several ? 'fit' : 'fill'}
          title={translateExportCard(language, 'export.card.save')}
          glyph={<Glyph name="downloadSimple" size={18} />}
          isPending={busy === 'save'}
          pendingLabel={waiting}
          disabled={disabled || busy === 'share'}
          onPress={() => onSend('save')}
          data={{ 'data-export-save': '' }}
        />
      </div>
    </div>
  );
}
