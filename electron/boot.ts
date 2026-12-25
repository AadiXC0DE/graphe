/** What Electron starts: the profile is settled, then the shell is loaded.
 *
 * Imports are hoisted, so the shell is reached through a dynamic one, by a
 * specifier the bundler cannot follow. Never a top-level `app.whenReady()`:
 * Electron waits for this file before it fires ready, and nothing is printed.
 */

import { app } from 'electron';

import { applyProfile } from './profile';

applyProfile(app);

await import(new URL('./main.mjs', import.meta.url).href);
