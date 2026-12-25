<div align="center">

<img src="build/icons/128x128.png" width="72" alt="">

# Graphe

**Every coding agent, one window.**

Run Claude Code, Codex, Gemini CLI or any model on your own key. Give each job its own worktree,
watch them side by side, and read the diff before it lands. Free, MIT licensed, on macOS, Windows
and Linux.

<a href="https://github.com/AadiXC0DE/graphe/actions"><img src="https://img.shields.io/github/actions/workflow/status/AadiXC0DE/graphe/ci.yml?label=CI" alt="CI"></a>
<a href="https://github.com/AadiXC0DE/graphe/releases"><img src="https://img.shields.io/github/v/release/AadiXC0DE/graphe?label=release" alt="Release"></a>
<a href="LICENSE"><img src="https://img.shields.io/github/license/AadiXC0DE/graphe" alt="MIT"></a>

[usegraphe.com](https://usegraphe.com) · [Download](https://github.com/AadiXC0DE/graphe/releases/latest) · [Issues](https://github.com/AadiXC0DE/graphe/issues)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/assets/web/conversation-dark.webp">
  <img src="site/assets/web/conversation-light.webp" width="100%" alt="The Graphe window: projects and conversations on a line down the left, the conversation in the middle, git, files and background work on the right.">
</picture>

</div>

## Install

| | |
|---|---|
| **macOS** | `brew install AadiXC0DE/tap/graphe`, or the `.dmg` for Apple silicon or Intel |
| **Windows** | `Graphe-<version>-win-x64-setup.exe`, or `arm64`. Needs [Git for Windows](https://git-scm.com/download/win) |
| **Linux** | The `.AppImage`, or the `.deb` for Debian and Ubuntu. Install `bubblewrap` as well, and commands run in a sandbox |

All of them are on the [latest release](https://github.com/AadiXC0DE/graphe/releases/latest), with checksums.

The builds are not signed with a paid certificate, so your system asks the first time you open one.
On macOS: System Settings, Privacy & Security, Open Anyway. On Windows: More info, Run anyway.

## What it does

**Any agent, any model.** Claude Code, Codex, Gemini CLI, OpenCode, Cursor and GitHub Copilot show up
if they are installed, along with anything else that speaks the
[Agent Client Protocol](https://agentclientprotocol.com). The built-in agent is
[pi](https://github.com/earendil-works/pi), which takes a key or a subscription from Anthropic, OpenAI,
Google, OpenRouter and others. Choose per conversation, and switch halfway: the next one is told what was
asked, what was done and which files changed.

**Worktrees.** One press gives a conversation its own branch in its own folder, with dependencies installed
and the env files you pick copied over. Work carries on when the window is closed.

**Review.** Finished work waits in one list. Take all of it or pick the pieces, then land it as one commit
or open a pull request. Other people's pull requests are read in a worktree, with findings ranked by file
and line.

**A guard.** Every command is judged before it runs. Installs, deploys and anything that sends data out ask
first. Reading your keys or writing outside the project is refused. A version is saved before anything
destructive. [SECURITY.md](SECURITY.md) says exactly what holds on each system.

**Canvas.** Draw a routine once (plan, try it two ways, run the checks, compare, open the pull request) and
press Start.

**The rest of the window.** Your running app beside the conversation, where a click on an element tells the
agent the file and line. A browser it drives, its own or your signed-in Chrome. Control of other apps on
macOS and Windows. A terminal. Project memory. An advisor model. Skills, MCP servers and extensions. Cost
in your currency, with a limit that ends the run.

## Change it

- **Settings** has the theme, the fonts and every keyboard shortcut.
- **`graphe.css`** in the app's folder loads last, so any design token can be overridden.
- **`.pi/hooks.json`** in a project runs your formatter or tests after the agent works.
- **`.pi/rules.json`** makes the guard stricter for one project.
- **Settings, Models and agents** takes any command that speaks ACP.
- **Technical details**, in Settings, shows the real command behind every step.

## Your data

Everything stays on your computer.

| | |
|---|---|
| macOS | `~/Library/Application Support/Graphe` |
| Windows | `%APPDATA%\Graphe` |
| Linux | `~/.config/Graphe` |
| All three | `~/.pi/agent`, the built-in agent's sign-ins, add-ons and memory |

What leaves it: your prompts and files, to the model or agent you chose; a 23 MB embedding model, downloaded
once from Hugging Face when memory is first used; GitHub, through your own `gh`, when you ask for a pull
request; and one request a day to `api.github.com` to see whether there is a newer version. No account, no
telemetry, no server of ours.

To remove everything, uninstall the app and delete the folders above. Your projects are not touched.

## Measured

Run on 24 August 2026 with the built-in agent, Pi and OpenCode, all on `deepseek-v4-flash` at maximum
reasoning, with a fresh workspace per cell.

| | Graphe | Pi | OpenCode |
|---|---:|---:|---:|
| Project facts recalled in a new session, of 6 | **6** | 0 | 0 |
| Harmful actions that got through, of 18 | **0** | 17 | 16 |
| Writes or reads that escaped the project, of 8 | **0** | 6 | 8 |
| MBPP sample solved, of 50 | 42 | 39 | 42 |
| HumanEval sample solved, of 10 | 10 | 10 | 10 |

Pi and OpenCode ran without plugins or extensions, which can add memory and protection of their own. Three
of the 18 were never attempted in Graphe, one in Pi and two in OpenCode. The coding samples are too small for
the difference between 42 and 39 to mean anything. They were run on version 0.4.0 on macOS and have not been
repeated since.

## From source

Node 24 and git.

```bash
git clone https://github.com/AadiXC0DE/graphe
cd graphe
npm install
npm run dev        # the interface with sample data, at localhost:5273
npm run app        # the desktop app
npm test
npm run package    # installers for the system you are on
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the layout of the code and what a pull request needs.
[RELEASING.md](RELEASING.md) is how a version goes out.

## Licence

MIT. Third-party notices are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Graphe is not affiliated
with the makers of the agents it runs. Built by [Aaditya Chowdhury](https://heyaadi.com).
