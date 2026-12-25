/** The terminal's colours, taken from the page it sits in. */

/** Sixteen colours that stay readable on this app's own light and dark grounds;
 *  the usual terminal yellow and white disappear on the light one. */
const ANSI = {
  light: ['#2b2b29', '#b3372a', '#3b7a3e', '#8a6200', '#2f62a8', '#8a3f8f', '#1f7a80', '#6b6b66',
    '#55554f', '#c94a3b', '#4c9150', '#a37500', '#3f78c7', '#a453a9', '#2c939a', '#3a3a37'],
  dark: ['#4a4a46', '#e5806f', '#8fc48f', '#dcb866', '#86aee0', '#cf9ad3', '#7fc4c8', '#d2d2cc',
    '#6e6e68', '#f09a8b', '#a8d8a8', '#ecca7e', '#a1c2ee', '#dfb1e2', '#98d6da', '#f2f2ef'],
} as const;

const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const;

export function terminalTheme(): Record<string, string> {
  const page = getComputedStyle(document.documentElement);
  const read = (name: string, otherwise: string): string => page.getPropertyValue(name).trim() || otherwise;
  const dark = page.colorScheme.includes('dark');
  const ink = read('--text', dark ? '#f2f2ef' : '#1c1c1a');
  const theme: Record<string, string> = {
    background: read('--bg', dark ? '#171716' : '#fbfbfa'),
    foreground: ink,
    cursor: read('--accent', ink),
    cursorAccent: read('--bg', dark ? '#171716' : '#fbfbfa'),
    selectionBackground: dark ? '#ffffff30' : '#00000020',
  };
  const ansi = ANSI[dark ? 'dark' : 'light'];
  NAMES.forEach((name, index) => {
    theme[name] = ansi[index] ?? ink;
    theme[`bright${name.charAt(0).toUpperCase()}${name.slice(1)}`] = ansi[index + 8] ?? ink;
  });
  return theme;
}
