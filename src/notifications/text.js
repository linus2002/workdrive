// Notification texts are stored in English (they're shared data: the server, other tabs and older saved
// workspaces write them). They're translated when shown by matching the known sentence shapes; anything else
// is shown as stored.
import { t } from '../i18n';

const role = (r) => (r ? t(r.charAt(0).toUpperCase() + r.slice(1)).toLowerCase() : r);

// [pattern, key, names of the captured groups, optional per-group formatter]
const PATTERNS = [
  [/^shared "(.+)" with you \((\w+)\)$/, 'shared "{name}" with you ({role})', ['name', 'role'], { role }],
  [/^shared the folder "(.+)" with you$/, 'shared the folder "{name}" with you', ['name']],
  [/^shared "(.+)" with you$/, 'shared "{name}" with you', ['name']],
  [/^mentioned you on "(.+?)": "([\s\S]*)"$/, 'mentioned you on "{name}": "{text}"', ['name', 'text']],
  [/^commented on "(.+?)": "([\s\S]*)"$/, 'commented on "{name}": "{text}"', ['name', 'text']],
  [/^uploaded "(.+)" to (.+)$/, 'uploaded "{name}" to {where}', ['name', 'where']],
  [/^completed the task "(.+)"$/, 'completed the task "{title}"', ['title']],
  [/^assigned you a task on "(.+?)": "([\s\S]*)"$/, 'assigned you a task on "{name}": "{title}"', ['name', 'title']],
  [/^assigned you a task: "([\s\S]*)"$/, 'assigned you a task: "{title}"', ['title']],
  [/^asked you to approve "(.+)"$/, 'asked you to approve "{name}"', ['name']],
  [/^reminded you to approve "(.+)"$/, 'reminded you to approve "{name}"', ['name']],
  [/^added you to the team folder "(.+)"$/, 'added you to the team folder "{name}"', ['name']],
  [/^added (.+) to "(.+)" as (\w+)$/, 'added {user} to "{team}" as {role}', ['user', 'team', 'role'], { role }],
  [/^(.+) uploaded (\d+) files? to your request "(.+)"$/, '{n, plural, one {{who} uploaded # file to your request "{title}"} other {{who} uploaded # files to your request "{title}"}}', ['who', 'n', 'title'], { n: Number }],
  [/^Everyone has signed "(.+)"\. The signed copy is ready\.$/, 'Everyone has signed "{name}". The signed copy is ready.', ['name']],
  [/^It's your turn to sign "(.+)"$/, 'It’s your turn to sign "{name}"', ['name']],
  [/^Your storage is filling up\. Consider cleaning up large files\.$/, 'Your storage is filling up. Consider cleaning up large files.', []],
  [/^Unusual activity in “(.+)”: 3 files were renamed to \.locked or deleted within a minute \(recovery drill\)\. You can restore the folder to a time before it happened\.$/,
    'Unusual activity in “{name}”: 3 files were renamed to .locked or deleted within a minute (recovery drill). You can restore the folder to a time before it happened.', ['name']],
  [/^requested your signature on "(.+)"$/, 'requested your signature on "{name}"', ['name']],
  // Signers without an account have their name in front ("Ana Cruz viewed …"); account holders are shown as the actor.
  [/^viewed "(.+)" for signing$/, 'viewed "{name}" for signing', ['name']],
  [/^(.+) viewed "(.+)" for signing$/, '{who} viewed "{name}" for signing', ['who', 'name']],
  [/^declined to sign "(.+?)": "([\s\S]*)"$/, 'declined to sign "{name}": "{reason}"', ['name', 'reason']],
  [/^(.+) declined to sign "(.+?)": "([\s\S]*)"$/, '{who} declined to sign "{name}": "{reason}"', ['who', 'name', 'reason']],
  [/^signed "(.+)"$/, 'signed "{name}"', ['name']],
  [/^(.+) signed "(.+)"$/, '{who} signed "{name}"', ['who', 'name']],
];

/** The notification's text in the current language (unknown shapes are returned unchanged). */
export function notificationBody(text) {
  const s = String(text ?? '');
  for (const [re, key, names, fmt = {}] of PATTERNS) {
    const m = s.match(re);
    if (!m) continue;
    const vars = {};
    names.forEach((n, i) => { vars[n] = fmt[n] ? fmt[n](m[i + 1]) : m[i + 1]; });
    return t(key, vars);
  }
  return s;
}
