/* Three things, and the page is whole without them: the download links name this
   version's files, the first button is for this computer, and Copy copies. */

const VERSION = JSON.parse(document.querySelector('script[type="application/ld+json"]')?.textContent ?? '{}')
  .softwareVersion;
const FILES = `https://github.com/AadiXC0DE/graphe/releases/download/v${VERSION}`;

for (const slot of document.querySelectorAll('[data-version]')) slot.textContent = VERSION;
for (const link of document.querySelectorAll('[data-file]')) {
  link.href = `${FILES}/${link.dataset.file.replace('{v}', VERSION)}`;
}

const said = `${navigator.userAgentData?.platform ?? ''} ${navigator.userAgent}`;
const phone = /android|iphone|ipad/i.test(said) || navigator.userAgentData?.mobile === true;
const here = phone ? null : /mac/i.test(said) ? 'mac' : /win/i.test(said) ? 'windows' : /linux/i.test(said) ? 'linux' : null;

if (here !== null) {
  const card = document.querySelector(`[data-os="${here}"]`);
  card.classList.add('is-here');
  const button = document.querySelector('[data-download]');
  button.textContent = `Download for ${card.querySelector('h3').textContent}`;
  // A Mac does not say which chip it has, so that press goes to the choice.
  if (here !== 'mac') button.href = card.querySelector('a').href;
}

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(button.previousElementSibling.textContent);
    button.textContent = 'Copied';
    setTimeout(() => (button.textContent = 'Copy'), 1600);
  });
}
