/** The Guard against a Windows folder.
 *
 * Every check is lexical, so all of this runs the same on every system: the
 * root says which disk it is on, and nothing asks the machine.
 */

import { describe, expect, it } from 'vitest';

import {
  containsPath,
  isAgentFolder,
  isCredentialPath,
  isEnvFile,
  isHistoryStore,
  isInsideProject,
  isProjectRoot,
  normalizePosixPath,
} from '../src/agent/guard/paths';
import { evaluate } from '../src/agent/guard/policy';

const ROOT = 'C:\\Projects\\site';
const inside = (path: string): boolean => isInsideProject(ROOT, path);

describe('a project on a Windows disk', () => {
  it.each([
    'src/App.tsx',
    'src\\App.tsx',
    '.\\src\\..\\README.md',
    'C:\\Projects\\site\\src\\App.tsx',
    'C:/Projects/site/src/App.tsx',
    'c:\\projects\\SITE\\src\\App.tsx',
    '/c/Projects/site/src/App.tsx',
    'C:\\Projects\\site',
  ])('works inside it: %s', (path) => {
    expect(inside(path)).toBe(true);
  });

  it.each([
    'C:\\Projects\\site-2\\index.html',
    'C:\\Projects',
    '..\\other\\index.html',
    'src\\..\\..\\other',
    'D:\\Projects\\site\\index.html',
    '/d/Projects/site/index.html',
    '/tmp/out.txt',
    '/etc/passwd',
    '\\\\server\\share\\file.txt',
    '//server/share/file.txt',
    '\\\\?\\C:\\Projects\\site\\src',
    'C:notes.txt',
    'C:\\Windows\\System32\\drivers\\etc\\hosts',
    '%USERPROFILE%\\.ssh\\id_rsa',
    '~\\Documents',
  ])('refuses what is outside it: %s', (path) => {
    expect(inside(path)).toBe(false);
  });

  it.each([
    ['a stream behind a file', 'readme.md:hidden'],
    ['a stream behind the environment file', '.env::$DATA'],
    ['a short name', 'ENV~1'],
    ['a short name further down', 'src\\SECRET~2.JSO'],
    ['a trailing dot', 'src\\.git.\\config'],
    ['a trailing space', 'src\\secrets.json '.concat('\\x')],
    ['a device', 'NUL'],
    ['a device with an ending', 'src\\con.txt'],
    ['a device resolved away', 'nul.\\..\\src'],
  ])('refuses %s, which Windows opens as something else', (_what, path) => {
    expect(inside(path)).toBe(false);
  });

  it('knows its own root in any spelling, and never climbs off the drive', () => {
    expect(isProjectRoot(ROOT, 'c:/projects/site/')).toBe(true);
    expect(isProjectRoot(ROOT, 'src')).toBe(false);
    expect(normalizePosixPath('C:/../../x')).toBe('C:/x');
    expect(containsPath('c:\\Projects\\site', 'src').resolved).toBe('C:/Projects/site/src');
  });

  it('takes a root whose own folder is a short name', () => {
    const temp = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\work';
    expect(isInsideProject(temp, `${temp}\\a.txt`)).toBe(true);
    expect(isInsideProject(temp, 'a.txt')).toBe(true);
    expect(isInsideProject(temp, 'ENV~1')).toBe(false);
  });
});

describe('a project on a network share', () => {
  const wsl = '\\\\wsl.localhost\\Ubuntu\\home\\me\\site';

  it('stays on its own share', () => {
    expect(isInsideProject(wsl, 'src/a.ts')).toBe(true);
    expect(isInsideProject(wsl, `${wsl}\\src\\a.ts`)).toBe(true);
    expect(isInsideProject(wsl, '\\\\wsl.localhost\\Ubuntu\\home\\me\\other')).toBe(false);
    // One slash is the current drive, not the share.
    expect(isInsideProject(wsl, '/wsl.localhost/Ubuntu/home/me/site/a')).toBe(false);
  });
});

describe('a name written the way Windows also accepts', () => {
  it('is still the file it opens', () => {
    expect(isCredentialPath('id_rsa.')).toBe(true);
    expect(isCredentialPath('.npmrc::$DATA')).toBe(true);
    expect(isCredentialPath('C:\\Users\\me\\.ssh.\\config')).toBe(true);
    expect(isEnvFile('.env ')).toBe(true);
    expect(isHistoryStore('.git.\\config')).toBe(true);
    expect(isHistoryStore('GIT~1\\config')).toBe(true);
    expect(isHistoryStore('.gitignore')).toBe(false);
  });

  it('finds the agent folder on a drive', () => {
    expect(isAgentFolder('C:\\Users\\me\\.pi\\agent\\skills\\a.md')).toBe(true);
    expect(isAgentFolder('C:\\Tools\\agent\\a.md', 'c:\\tools\\agent')).toBe(true);
    expect(isAgentFolder('C:\\Tools\\agent-2\\a.md', 'C:\\Tools\\agent')).toBe(false);
  });
});

describe('what the agent may do there', () => {
  const judge = (name: string, input: Record<string, unknown>): string =>
    evaluate({ id: 'x', name, input }, { projectRoot: ROOT }).kind;

  it('reads, writes and runs in the project', () => {
    expect(judge('read', { path: 'src\\App.tsx' })).toBe('allow');
    expect(judge('read', { path: 'C:\\Projects\\site\\src\\App.tsx' })).toBe('allow');
    expect(judge('write', { path: 'src\\New.tsx', content: 'x' })).not.toBe('deny');
    expect(judge('bash', { command: 'ls src' })).toBe('allow');
    expect(judge('bash', { command: 'cat /c/Projects/site/README.md' })).toBe('allow');
  });

  it('refuses the rest of the disk', () => {
    expect(judge('read', { path: 'C:\\Users\\me\\.ssh\\id_rsa' })).toBe('deny');
    expect(judge('write', { path: 'C:\\Windows\\win.ini', content: 'x' })).toBe('deny');
    expect(judge('bash', { command: 'cat /c/Users/me/.aws/credentials' })).toBe('deny');
    expect(judge('bash', { command: 'rm -rf /c/Users/me' })).toBe('deny');
    expect(judge('bash', { command: "rm -rf 'C:\\Users\\me'" })).toBe('deny');
  });

  it.each([
    'cmd /c del /s /q src',
    'cmd.exe //c rd //s //q src',
    'powershell -Command Remove-Item -Recurse -Force src',
    'pwsh -EncodedCommand ZABlAGwA',
    'reg delete HKCU\\Software\\Thing /f',
    'schtasks /create /tn x /tr y',
    'format d:',
    'taskkill /f /im node.exe',
    'icacls . /grant Everyone:F',
    'wsl rm -rf /home/me',
  ])('never runs a Windows tool it cannot see through without asking: %s', (command) => {
    expect(['confirm', 'deny']).toContain(judge('bash', { command }));
  });
});
