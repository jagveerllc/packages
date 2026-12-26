// Checks the translations. `npm run i18n:check` extracts the messages that the code marks into a scratch file and passes its
// path. This fails when
// - src/locale/messages.json (the English source) differs from the code: run `npm run i18n:extract`;
// - a src/locale/messages.<code>.json lacks a message, has one too many, leaves one empty or changes its placeholders.
// The shared packages bring the translations of their own words, so an app's catalogs don't repeat them. Their own check
// passes the folder with the catalogs too.
import { readFileSync, readdirSync } from 'node:fs';

const [, , source, own] = process.argv;
const folder = own ?? 'src/locale';
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const shared = own ? {} : read('node_modules/@jagveerllc/platform/i18n/locale/messages.json').translations;
const extracted = read(source).translations;
const problems = [];

function compare(file, wrong) {
  const { locale, translations } = read(`${folder}/${file}`);
  for (const [id, text] of Object.entries(extracted)) {
    const problem = wrong(translations[id] ?? '', text, id);
    if (problem) problems.push(`${file}: ${id} ("${text}") ${problem}`);
  }
  for (const id of Object.keys(translations)) {
    if (!(id in extracted)) problems.push(`${file}: ${id} is no longer in the code`);
  }
  return locale;
}

const placeholders = (text) => (text.match(/\{\$\w+\}/g) ?? []).sort().join(' ');
compare('messages.json', (text, source) => text !== source && 'differs: run npm run i18n:extract');
const catalogs = readdirSync(folder).filter((file) => /^messages\.[a-z]{2}\.json$/.test(file));
if (!catalogs.length) problems.push(`${folder} has no messages.<code>.json`);
for (const file of catalogs) {
  const locale = compare(file, (text, source, id) => {
    if (id in shared) return text && 'comes with the shared packages: remove it';
    if (!text.trim()) return 'has no translation';
    return placeholders(text) !== placeholders(source) && `needs the placeholders ${placeholders(source)}`;
  });
  if (`messages.${locale}.json` !== file) problems.push(`${file}: its locale is "${locale}"`);
}

if (problems.length) {
  console.error(`${problems.join('\n')}\n\n${problems.length} translation problem(s).`);
  process.exit(1);
}
console.log(`${Object.keys(extracted).length} messages, complete in ${catalogs.join(', ')}.`);
