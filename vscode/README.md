# LORE Board for VS Code

A button on VS Code's status bar that opens your repository's LORE HUD as
the **owner HUD**: the full HUD, where you can approve and activate staff.
It does what `node .lore/lore.mjs hud --owner` does in your own terminal,
from one click.

## What you need

- VS Code 1.85 or later.
- LORE installed in the repository (`lore init`), which puts the launcher
  at `.lore/lore.mjs`. The button appears only in a workspace that has it.
- Node.js, which LORE needs anyway. If VS Code can't find it, the button
  runs LORE with VS Code's own runtime instead.
- A trusted workspace. In Restricted Mode the button stays off, because a
  click runs the repository's own `.lore/lore.mjs`.

## Install

From a checkout of this repository:

```sh
git clone https://github.com/DalL337/agent-lore.git
cd agent-lore
node vscode/install.mjs
```

The script packs `vscode/` into a VSIX and installs it with VS Code's
`code` command. Then reload VS Code (Command Palette: **Developer: Reload
Window**). A **Board** button appears on the left of the status bar in any
workspace with LORE installed.

If `code` isn't on your PATH, write the VSIX to a file and install it from
VS Code instead:

```sh
node vscode/install.mjs --out lore-board.vsix
```

Then, in VS Code's Extensions view: **...** → **Install from VSIX...**, and
pick `lore-board.vsix`.

## Use

1. Click **Board**. A terminal named **LORE owner HUD** opens at the
   bottom of VS Code, and your browser opens the owner HUD. The Staff
   panel says the tab acts for you.
2. **Keep that terminal open** while you use the HUD. Closing it stops the
   owner HUD, and agents' sessions start the ordinary background HUD again.
3. While it runs, the button shows a shield. Clicking it again opens a
   fresh owner tab, and the tab before stops acting for you.

The Command Palette has the same two actions: **LORE Board: Open the owner
HUD** and **LORE Board: Stop the HUD**.

Why a terminal: LORE lets a HUD act for you only when you started it from
a real terminal yourself, which is what keeps agents from approving
anything in your name. The button opens that terminal for you; it doesn't
get around the check. The one-time owner link goes only to your browser,
never into the terminal's output.

## Update

Pull the repository and install again:

```sh
git pull
node vscode/install.mjs
```

Then reload VS Code. When changing `extension.js`, raise `version` in
`vscode/package.json`, so VS Code treats the install as an update.

## Uninstall

```sh
code --uninstall-extension dall337.lore-board
```

Or remove **LORE Board** from VS Code's Extensions view.

## Files

| File | What it is |
| --- | --- |
| `extension.js` | The extension: the button, the owner HUD terminal, Stop. |
| `package.json` | Its manifest: name, commands, when it activates. |
| `install.mjs` | Packs the VSIX (a plain zip, no other tools) and installs it. |
| `test/board.test.mjs` | Tests against a stand-in `vscode` module; part of `npm test`. |
