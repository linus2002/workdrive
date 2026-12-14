/**
 * Built-in names in the app's language: the starter labels, the starter data templates and the "New from template"
 * layouts (all in ./defaults.js).
 *
 * Labels and data templates are stored in the workspace in English. They are translated only when shown, and only
 * while they still read exactly as built in: a name someone has edited is theirs and stays as written. Nothing
 * stored is rewritten, so switching the language back shows the English names again.
 *
 * Words that mean different things in different places ("Done" as a button vs. a to-do column) are looked up with a
 * context, as "context|text" (see tx); every other name uses its plain English text as the key.
 */
import { t as tNow } from '../i18n/core.js';
import { LABELS, DATA_TEMPLATES } from './defaults.js';

/** `text` in its `context` ("Template|Done"), or the English text while the catalog has no entry for it. */
export function tx(context, text, tr = tNow) {
  if (typeof text !== 'string' || !text.trim()) return text;
  const key = `${context}|${text}`;
  const out = tr(key);
  return out === key ? text : out;
}

/* ---------------- labels ---------------- */
const LABEL_NAMES = new Map(LABELS.map((l) => [l.id, l.name]));

/** True while a starter label still has its built-in name. */
export const isBuiltinLabelName = (label) => !!label && LABEL_NAMES.get(label.id) === label.name;

/** A label's name as shown: a starter label's built-in name in the app's language; any other name as stored. */
export const labelName = (label, tr = tNow) => (!label ? '' : isBuiltinLabelName(label) ? tr(label.name) : label.name);

/**
 * The name to save after editing a label that was shown as `labelName`: an untouched translated built-in name keeps
 * its stored English (so it goes on following the language); anything typed is stored as typed.
 */
export const labelNameToStore = (label, typed, tr = tNow) => (label && isBuiltinLabelName(label) && typed === labelName(label, tr) ? label.name : typed);

/* ---------------- data templates ---------------- */
const DATA_TEMPLATE_DEFAULTS = new Map(DATA_TEMPLATES.map((d) => [d.id, d]));

/**
 * A data template as shown: built-in name, description, field names and dropdown options that are unchanged come in
 * the app's language. Options keep their stored value (what files hold); `optionLabels[value]` is the text to show.
 */
export function localizeDataTemplate(tpl, tr = tNow) {
  const def = tpl && DATA_TEMPLATE_DEFAULTS.get(tpl.id);
  if (!def) return tpl;
  const defFields = new Map(def.fields.map((f) => [f.id, f]));
  return {
    ...tpl,
    name: tpl.name === def.name ? tr(def.name) : tpl.name,
    description: tpl.description === def.description ? tr(def.description) : tpl.description,
    fields: (tpl.fields || []).map((f) => {
      const d = defFields.get(f.id);
      if (!d) return f;
      const out = { ...f, name: f.name === d.name ? tr(d.name) : f.name };
      if (Array.isArray(f.options) && Array.isArray(d.options)) {
        out.optionLabels = Object.fromEntries(f.options.filter((o) => d.options.includes(o)).map((o) => [o, tx('Field option', o, tr)]));
      }
      return out;
    }),
  };
}

/** The text to show for a dropdown value of a (localized) field. */
export const optionLabel = (field, value) => (field?.optionLabels && Object.prototype.hasOwnProperty.call(field.optionLabels, value) ? field.optionLabels[value] : value);

/**
 * After editing a data template that was shown localized: text left as shown goes back to the stored built-in
 * English (name, description, field names, dropdown options); edited text is kept as typed.
 */
export function delocalizeDataTemplate(original, edited, tr = tNow) {
  if (!original || !DATA_TEMPLATE_DEFAULTS.has(original.id)) return edited;
  const shown = localizeDataTemplate(original, tr);
  const back = (typed, shownText, stored) => (typed === shownText ? stored : typed);
  return {
    ...edited,
    name: back(edited.name, shown.name, original.name),
    description: back(edited.description, shown.description, original.description),
    fields: edited.fields.map((f) => {
      const was = original.fields.find((x) => x.id === f.id);
      const wasShown = shown.fields.find((x) => x.id === f.id);
      if (!was || !wasShown) return f;
      const out = { ...f, name: back(f.name, wasShown.name, was.name) };
      if (Array.isArray(f.options) && wasShown.optionLabels) {
        const byLabel = new Map(Object.entries(wasShown.optionLabels).map(([value, label]) => [label, value]));
        out.options = f.options.map((o) => (byLabel.has(o) ? byLabel.get(o) : o));
      }
      return out;
    }),
  };
}

/* ---------------- "New from template" layouts ---------------- */
const tplText = (s, tr) => tx('Template', s, tr);

/**
 * A "New from template" layout in the app's language: its name and description, and the text a new file starts
 * with (document lines, spreadsheet cells, slide titles and bodies). Text with no translation stays as it is.
 */
export function localizeTemplate(given, tr = tNow) {
  if (!given) return given;
  const tpl = given.source || given; // already localized: start again from the built-in English
  const out = { ...tpl, name: tr(tpl.name), description: tpl.description ? tr(tpl.description) : tpl.description, source: tpl };
  if (typeof tpl.content === 'string') out.content = tpl.content.split('\n').map((line) => tplText(line, tr)).join('\n');
  if (Array.isArray(tpl.sheet)) out.sheet = tpl.sheet.map((row) => row.map((cell) => tplText(cell, tr)));
  if (Array.isArray(tpl.slides)) out.slides = tpl.slides.map((s) => ({ ...s, title: tplText(s.title, tr), body: typeof s.body === 'string' ? s.body.split('\n').map((line) => tplText(line, tr)).join('\n') : s.body }));
  return out;
}
