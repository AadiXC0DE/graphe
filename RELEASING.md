# Releasing

```bash
npm version <version> --no-git-tag-version   # package.json is the only place the version lives
npm run licenses                             # its header names the lockfile it was made from
$EDITOR notes/releases/<version>.md          # what changed, for people installing it
$EDITOR site/index.html                      # softwareVersion, which the download links use
git commit -am "Graphe <version>" && git push
git tag v<version> && git push origin v<version>
```

The tag does the rest. `.github/workflows/release.yml` packages on macOS, Windows and Linux, opens each
bundle to check it, starts it on an empty profile, and publishes everything with checksums. If any system
fails, nothing is published.

| System | Files |
|---|---|
| macOS | `.dmg` and `.zip`, arm64 and x64 |
| Windows | `-setup.exe` and `.zip`, arm64 and x64 |
| Linux | `.AppImage` and `.deb`, x64 |

## Before tagging

```bash
npm run package -- --dir   # the app for this system, unpacked, in release/
npm run test:packaged      # starts it with nothing on the PATH and types in its terminal
```

Then open it yourself: start a conversation, open the terminal, change the theme.

Pushing a `release/*` branch runs the release workflow on all three systems without publishing anything.

`scripts/verify-package.mjs` checks what breaks silently. The built-in agent is left out of the bundle by the
shell build and has to arrive as files. The terminal's native parts have to match the system. A Mac app has
to carry a signature, or Apple silicon kills it without a word.

## Homebrew

`Casks/graphe.rb` is the template for the cask in `AadiXC0DE/homebrew-tap`. With a `TAP_TOKEN` secret (a
fine-grained token that can write contents and pull requests there) the workflow opens the pull request.
Without it, copy the version and the two zip checksums across by hand.

## Signing

None of the builds are signed with a paid certificate.

- **macOS** is ad-hoc signed by `scripts/adhoc-sign.mjs`, which is enough to run and not enough for
  Gatekeeper. A Developer ID means setting `mac.identity`, turning on `hardenedRuntime`, adding entitlements
  and a notarization step, and deleting that script.
- **Windows** shows SmartScreen until the file has a reputation or a certificate. A certificate means
  `win.signExecutable` and a signing step.

`CSC_IDENTITY_AUTO_DISCOVERY=false` keeps a certificate that happens to be on your machine out of a local build.

## Rolling back

Point the cask at the previous version, mark the bad release as a pre-release, and the previous one becomes
latest again. An older app opening a newer profile leaves `workspaces.json` alone rather than tidying it, so
nothing is lost. Do not delete that file to silence the message.

## Licences

`npm run licenses` writes `THIRD-PARTY-LICENSES.md` from what is installed. CI runs `licenses:check`, which
fails if it does not match the lockfile.
