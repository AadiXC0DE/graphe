// What search and answer engines read, written from the page's own words.
//
//   node site/scripts/words.mjs
//
// The questions go into the page's JSON-LD, and llms.txt and the sitemap's date
// are written beside it. Run it after changing the copy.

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { root } from '../../scripts/tools.mjs';

const site = join(root, 'site');
const page = await readFile(join(site, 'index.html'), 'utf8');

const plain = (html) =>
  html
    .replace(/<button[\s\S]*?<\/button>/g, '')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ')
    .trim();
const pairs = (pattern) => [...page.matchAll(pattern)].map(([, name, says]) => [plain(name), plain(says)]);

const questions = pairs(/<summary>([\s\S]*?)<\/summary>\s*<p>([\s\S]*?)<\/p>/g);
const sections = pairs(/<h3>([^<]*)<\/h3>\s*<p>([\s\S]*?)<\/p>/g);
const rest = pairs(/<dt>([\s\S]*?)<\/dt><dd>([\s\S]*?)<\/dd>/g);

const [before, script, after] = page.split(/(<script type="application\/ld\+json">[\s\S]*?<\/script>)/);
const facts = JSON.parse(script.replace(/<\/?script[^>]*>/g, ''));
facts['@graph'].find((fact) => fact['@type'] === 'FAQPage').mainEntity = questions.map(([name, text]) => ({
  '@type': 'Question',
  name,
  acceptedAnswer: { '@type': 'Answer', text },
}));
const written = JSON.stringify(facts, null, 2).replaceAll('\n', '\n      ');
await writeFile(join(site, 'index.html'), `${before}<script type="application/ld+json">\n      ${written}\n    </script>${after}`);

const list = (items) => items.map(([name, says]) => `- **${name}**: ${says}`).join('\n');
await writeFile(
  join(site, 'llms.txt'),
  `# Graphe

> ${questions[0][1]}

- Website: https://usegraphe.com/
- Download: https://github.com/AadiXC0DE/graphe/releases/latest
- Source, MIT licensed: https://github.com/AadiXC0DE/graphe
- Install on macOS with Homebrew: \`brew install AadiXC0DE/tap/graphe\`
- What the guard and the sandbox hold on each system: https://github.com/AadiXC0DE/graphe/blob/main/SECURITY.md

## What it does

- **Review**: Finished work waits in one list. Take all of it or only the pieces you want, then land it as one commit or open a pull request.
- **Canvas**: Draw a routine once (plan, try it two ways, run the checks, compare, open the pull request) and press Start.
${list([...sections, ...rest])}

## Questions

${questions.map(([name, text]) => `### ${name}\n\n${text}`).join('\n\n')}
`,
);

const map = await readFile(join(site, 'sitemap.xml'), 'utf8');
await writeFile(join(site, 'sitemap.xml'), map.replace(/<lastmod>.*?<\/lastmod>/, `<lastmod>${new Date().toISOString().slice(0, 10)}</lastmod>`));
console.log(`${questions.length} questions, llms.txt, sitemap`);
