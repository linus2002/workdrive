// Label chips and palette colour names: small pieces of OrganizeDialogs that screens loaded up front (file
// details, admin, settings, team dialogs) need. OrganizeDialogs itself (the dialogs) is loaded on demand.
import { t, useT } from '../../i18n';
import { labelName } from '../../data/builtinText';

export const PALETTE = ['#DC2626', '#EA580C', '#D97706', '#A16207', '#16A34A', '#0D9488', '#0EA5E9', '#1686D9', '#6366F1', '#7C3AED', '#DB2777', '#64748B'];

const COLOUR_NAMES = {
  '#DC2626': 'Red', '#EA580C': 'Orange', '#D97706': 'Amber', '#A16207': 'Brown', '#16A34A': 'Green', '#0D9488': 'Teal',
  '#0EA5E9': 'Sky blue', '#1686D9': 'Blue', '#6366F1': 'Indigo', '#7C3AED': 'Violet', '#DB2777': 'Pink', '#64748B': 'Slate',
  '#D946EF': 'Fuchsia', '#0EA5A4': 'Teal', '#EA7A1A': 'Orange', '#E5484D': 'Red',
};
/** Human name for a palette colour, for screen readers (falls back to the hex value). */
export const colourName = (hex) => { const n = COLOUR_NAMES[String(hex || '').toUpperCase()]; return n ? t(n) : hex; };

/** Small coloured label pill. */
export function LabelChip({ label, onClick, onRemove, small }) {
  const t = useT();
  const name = labelName(label, t); // a starter label in the app's language (an edited name as written)
  const cls = `label-chip ${small ? 'sm' : ''} ${onClick ? 'clickable' : ''}`;
  const click = onClick ? (e) => { e.stopPropagation(); onClick(label); } : undefined;
  if (onRemove) {
    // A button can't contain another button: use a plain wrapper with two real buttons inside.
    return (
      <span className={cls} style={{ '--lc': label.color }} title={name}>
        <span className="label-dot" />
        {onClick
          ? <button type="button" className="label-chip-main truncate" onClick={click}>{name}</button>
          : <span className="truncate">{name}</span>}
        <button type="button" className="label-x" aria-label={t('Remove label {name}', { name })} onClick={(e) => { e.stopPropagation(); onRemove(label); }}>×</button>
      </span>
    );
  }
  const Tagname = onClick ? 'button' : 'span';
  return (
    <Tagname type={onClick ? 'button' : undefined} className={cls} style={{ '--lc': label.color }} onClick={click} title={name}>
      <span className="label-dot" />
      <span className="truncate">{name}</span>
    </Tagname>
  );
}
