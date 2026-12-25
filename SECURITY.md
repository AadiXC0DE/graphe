# Security

Graphe runs coding agents that read and write files and run commands on your computer. This page says what
stands between them and the rest of it, and where that stops.

## The assumption

A model can be wrong, and it can be talked into things by text inside a repository. So nothing here relies on
asking it to behave. Every limit is enforced below the model.

## The guard

Every tool call from the built-in agent is judged before it runs, by code that reads the call and never the
model's explanation of it.

| Outcome | For |
|---|---|
| Runs | Reading, searching and editing inside the project |
| Runs after a version is saved | Anything destructive inside the project |
| Asks you | Installs, deploys, network writes, secrets in use, other apps and the browser |
| Refused | Writing outside the project, reading credentials, piping a download into a shell, commands hidden inside other commands |

A command it cannot read confidently is asked about or refused. Confirmations for destructive operations,
secrets and deploys cannot be approved in advance.

On Windows the guard also reads drive letters, UNC paths, alternate data streams, short names and device names,
and refuses inline PowerShell, `cmd /c` scripts and the tools that change the registry, services or accounts.

## The sandbox

Under the guard, commands the built-in agent runs are held by the operating system. Graphe proves this at
start by trying to write outside and checking it was stopped, and that a write inside goes through. If either
fails, the window says only the guard is watching.

| | macOS | Linux | Windows |
|---|---|---|---|
| Held by | Seatbelt (`sandbox-exec`) | `bubblewrap`, if installed | Nothing yet |
| Can write | The project | The project | Anywhere you can |
| Can read | System files, runtimes, the project | The same, plus system settings outside your home folder | Anything you can |
| Keys in the project | Refused by name, at any depth | Refused by name, in the top two levels | Refused by the guard only |
| Network, for its shell | A list of known addresses | All of it, or none | All of it |

`GRAPHE_SANDBOX=off` turns the sandbox off.

## Other agents

Claude Code, Codex and the others are separate programs with their own tools and their own rules.

- Agents that can ask before acting send each step to the same guard and the same question.
- Agents that cannot are marked **Changes files without asking**, and a version is saved before each of their
  turns.
- None of them run inside Graphe's sandbox. Use the one they ship with.

## What else can reach out

- **Your running app.** A development server you ask for is your own program and is not held to a list of
  addresses.
- **Helpers** reach any address over HTTPS.
- **Extensions** run with the app's permissions. The ones that come with a project stay off until you turn
  them on.
- **Use my Chrome** lets the agent act as you on sites you are signed in to. It is off until you turn it on
  for a project.
- **The terminal** is yours. The guard does not watch it.

## Keys

Sign-ins for connected tools, and the keys the app holds itself, are sealed by the operating system's keychain.
If there is no keychain they are not saved at all. The built-in agent keeps the provider keys you give it in
`~/.pi/agent/auth.json`, a plain file only your account can read. Other agents keep their own. None of them go
into the log, the diagnostics or a saved version, and the guard refuses to read them.

## Reporting a problem

Write to **aadityaz2077@gmail.com** rather than opening an issue. Say what you did, what happened and what you
expected. Escaping the project folder or getting past a confirmation is exactly what we want to hear about.
You will hear back within a few days.
