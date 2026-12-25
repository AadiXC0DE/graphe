/* Three things, and the page is whole without them: the download links name this
   version's files, the first button is for this computer, and Copy copies. */

const VERSION = JSON.parse(document.querySelector('script[type="application/ld+json"]')?.textContent ?? '{}')
  .softwareVersion;
const RELEASE = `https://api.github.com/repos/AadiXC0DE/graphe/releases/tags/v${VERSION}`;

for (const slot of document.querySelectorAll('[data-version]')) slot.textContent = VERSION;

const said = `${navigator.userAgentData?.platform ?? ''} ${navigator.userAgent}`;
const phone = /android|iphone|ipad/i.test(said) || navigator.userAgentData?.mobile === true;
const here = phone ? null : /mac/i.test(said) ? 'mac' : /win/i.test(said) ? 'windows' : /linux/i.test(said) ? 'linux' : null;

if (here !== null) {
  const card = document.querySelector(`[data-os="${here}"]`);
  card.classList.add('is-here');
  const button = document.querySelector('[data-download]');
  button.textContent = `Download for ${card.querySelector('h3').textContent}`;
}

// Straight to a file once the release has it. Until then, and if GitHub will not
// say, every link goes to the release page.
fetch(RELEASE)
  .then((answer) => (answer.ok ? answer.json() : { assets: [] }))
  .then(({ assets }) => {
    const files = new Map(assets.map((one) => [one.name, one.browser_download_url]));
    for (const link of document.querySelectorAll('[data-file]')) {
      link.href = files.get(link.dataset.file.replace('{v}', VERSION)) ?? link.href;
    }
    // A Mac does not say which chip it has, so that press goes to the choice.
    if (here === null || here === 'mac') return;
    document.querySelector('[data-download]').href = document.querySelector(`[data-os="${here}"] a`).href;
  })
  .catch(() => undefined);

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(button.previousElementSibling.textContent);
    button.textContent = 'Copied';
    setTimeout(() => (button.textContent = 'Copy'), 1600);
  });
}
