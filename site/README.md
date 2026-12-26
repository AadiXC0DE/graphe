# site

The landing page. Plain HTML, CSS and two modules of JavaScript, with no build step
and no dependencies.

```
site/
  index.html        the page
  styles.css        the whole design
  bands.js          the coloured bands, drawn to fit the page
  main.js           download links, the live window, everything that answers a press
  app/              the app itself on sample data, built by scripts/app.mjs
  assets/fonts/     Special Gothic, and the licence for the face the app wears
  assets/web/       the pictures and the share cards
  llms.txt          the page for language models, written by scripts/words.mjs
  vercel.json       caching, and keeping app/ out of search
```

`node site/serve.mjs`, then <http://localhost:4321>.

## After changing something

| Changed | Run |
|---|---|
| The copy | `node site/scripts/words.mjs` writes the questions into the JSON-LD, `llms.txt` and the sitemap |
| The app's interface | `node site/scripts/app.mjs` rebuilds the live window |
| The interface, or the top of the page | `node site/scripts/shots.mjs` captures the pictures and share cards |
| The mark | `npm run icon` |

Every picture of the interface is a capture, never a drawing of one. The guard's
answers on the page are the ones `src/agent/guard/policy.ts` gives.
