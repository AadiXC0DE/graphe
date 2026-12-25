/** Working a Windows computer: what a step becomes, and the real script against
 *  a real window of this test's own. The pointer is never touched here. */

import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { desktopTools } from '../src/agent/pi/desktop';
import { DESKTOP_WORDS, type DesktopHost } from '../src/agent/pi/desktop-desk';
import { keysFor, windowsDesk, windowsMove } from '../src/agent/pi/desktop-windows';
import { endTreeNow } from '../src/platform/processes';
import { runHelper, type Ran } from '../src/share/run';

const ran = (out: unknown): Ran => {
  const said = typeof out === 'string' ? out : JSON.stringify(out);
  return { code: 0, out: said, errors: '', said };
};

describe('what a step becomes', () => {
  it('reads a shortcut the way people write one, whichever computer they learnt it on', () => {
    expect(keysFor('ctrl+s')).toEqual({ vk: 0x53, held: [0x11] });
    expect(keysFor('cmd+s')).toEqual({ vk: 0x53, held: [0x11] });
    expect(keysFor('Shift+Tab')).toEqual({ vk: 0x09, held: [0x10] });
    expect(keysFor('F5')).toEqual({ vk: 0x74, held: [] });
    expect(keysFor('ctrl++')).toEqual({ vk: 0xbb, held: [0x11] });
    expect(keysFor('hyper+q')).toBeNull();
    expect(keysFor('')).toBeNull();
  });

  it('prefers a handle to a place, and says so when only a place will do', () => {
    expect(windowsMove({ do: 'click', target: 'a3', x: 1, y: 2 })).toMatchObject({ step: { kind: 'named', at: 3 } });
    expect(windowsMove({ do: 'right', target: 'a3' })).toEqual({ because: DESKTOP_WORDS.needsAPlace('right', 'a3') });
    expect(windowsMove({ do: 'right', target: 'a3', x: 1, y: 2 })).toMatchObject({ step: { kind: 'click', how: 'right' } });
    // Typing blind because a handle was misread would land in whatever is in front.
    expect(windowsMove({ do: 'type', target: 'the search box', text: 'x' })).toEqual({
      because: DESKTOP_WORDS.didNotPress('the search box'),
    });
    expect(windowsMove({ do: 'drag', x: 1, y: 2 })).toEqual({ because: DESKTOP_WORDS.notAMove });
    expect(windowsMove({ do: 'drag', x: 1, y: 2, toX: 3, toY: 4 })).toMatchObject({ step: { toX: 3, toY: 4 } });
  });
});

describe('what comes back', () => {
  const answering = (answer: unknown): DesktopHost => () => Promise.resolve(ran(answer));

  it('says which moves went and which did not', async () => {
    const desk = windowsDesk(answering({ states: ['DID', 'SECRET', 'BLOCKED'] }));
    const went = await desk.work(
      [{ do: 'click', target: 'a1' }, { do: 'type', target: 'a2', text: 'x' }, { do: 'click', x: 1, y: 1 }],
      'Notepad',
    );
    expect(went.done).toEqual(['Pressed a1']);
    expect(went.missed).toEqual([DESKTOP_WORDS.secret('a2'), DESKTOP_WORDS.blocked]);
  });

  it('hands over no picture it cannot size', async () => {
    const seen = await windowsDesk(answering({ state: 'DID', width: 0, height: 0, bytes: '' })).picture();
    expect(seen).toEqual({ ok: false, says: DESKTOP_WORDS.noPicture });
  });

  it('gives the reason when the script itself fails', async () => {
    const tools = desktopTools('C:/work', answering('Access is denied.'), 'win32');
    const result = await tools
      .find((one) => one.name === 'desktop_apps')
      ?.execute('call-1', {}, undefined, undefined, undefined as never);
    expect(result?.content[0]).toEqual({ type: 'text', text: 'Access is denied.' });
  });
});

const TITLE = `Graphe desktop test ${String(process.pid)}`;
const WINDOW = `
Add-Type -AssemblyName System.Windows.Forms
$form = New-Object System.Windows.Forms.Form; $form.Text = '${TITLE}'; $form.StartPosition = 'Manual'; $form.Left = 40; $form.Top = 40
$box = New-Object System.Windows.Forms.TextBox; $box.AccessibleName = 'Your name'; $box.Top = 10; $form.Controls.Add($box)
$secret = New-Object System.Windows.Forms.TextBox; $secret.AccessibleName = 'Secret'; $secret.UseSystemPasswordChar = $true; $secret.Top = 40; $form.Controls.Add($secret)
$button = New-Object System.Windows.Forms.Button; $button.Text = 'Greet'; $button.Top = 70; $button.Add_Click({ $button.Text = 'Hello ' + $box.Text }); $form.Controls.Add($button)
[void]$form.ShowDialog()
`;

describe.runIf(process.platform === 'win32')('a real window', () => {
  let window: ChildProcess;
  const desk = windowsDesk((tool, args, options) => runHelper(tool, args, { folder: process.cwd(), ...options }));

  beforeAll(async () => {
    window = spawn('powershell.exe', ['-NoProfile', '-Sta', '-EncodedCommand', Buffer.from(WINDOW, 'utf16le').toString('base64')], {
      stdio: 'ignore',
      windowsHide: false,
    });
    await vi.waitFor(async () => expect(await desk.apps()).toContain(TITLE), { timeout: 40_000, interval: 500 });
  }, 60_000);

  afterAll(() => {
    if (window.pid !== undefined) endTreeNow({ pid: window.pid, since: null });
  });

  it('reads what it has named, fills a box and presses a button', async () => {
    const before = await desk.read(TITLE);
    const handle = (name: string, said = before): string =>
      /^a[0-9]+/.exec(said.split(String.fromCharCode(10)).find((line) => line.trimEnd().endsWith(`  ${name}`)) ?? '')?.[0] ?? 'a99';
    const went = await desk.work(
      [
        { do: 'type', target: handle('Your name'), text: 'Zoë' },
        { do: 'type', target: handle('Secret'), text: 'hunter2' },
        { do: 'click', target: handle('Greet') },
      ],
      TITLE,
    );
    expect(went.missed).toEqual([DESKTOP_WORDS.secret(handle('Secret'))]);
    expect(went.done).toHaveLength(2);
    expect(await desk.read(TITLE)).toContain('Hello Zoë');
  }, 60_000);

  it('says so when a program is not open', async () => {
    expect(await desk.read('a program nobody has written')).toBe(DESKTOP_WORDS.notOpen('a program nobody has written'));
  }, 60_000);
});
