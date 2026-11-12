# Prior art notes

Short notes on how similar projects map folders to space, and where LCE does the same or differs.
No code or assets were copied from any project listed here.

## What was looked at

| Project                                                  | How it maps a codebase to space                                                                                                                                                                                                                                                                                                                                                                  | License                                   |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| CodeCity (Wettel, academic tool)                         | City metaphor: classes are buildings, packages are districts; metrics drive building size. Source: the tool's ICSE 2008 demo paper (abstract read).                                                                                                                                                                                                                                              | Not checked. Treated as inspiration only. |
| Repos & Dungeons (dbl8005, local reference clone)        | Folders are rooms, files are tiles. Rooms are capped at about 400 by repeatedly splitting the room holding the most files; folders never split fold into their parent as alcoves. Room area grows with the square root of file count (clamped), and when files outnumber tiles, each tile is a bucket of sorted files. Zoom changes level of detail. Layout is deterministic from the file tree. | MIT (read from its LICENSE file).         |
| Folder Dungeon (Ravernt, itch.io)                        | A roguelike played inside a computer-folder theme. Only the store blurb was read, so how it maps real folders is unverified.                                                                                                                                                                                                                                                                     | Not checked.                              |
| Directory Dungeon, SYSTEM//PURGE, Identifile, gh-dungeon | Not reviewed in this pass. Their mappings and licenses are unverified, so nothing is claimed about them.                                                                                                                                                                                                                                                                                         | Unknown.                                  |

## What LCE borrows (as ideas)

- Bounded output: a cap of about 400 rooms, whatever the repo size.
- Square-root room sizing, so a 10,000-file folder is about 10 times a 100-file folder, not 100 times.
- Folding small folders into their parent room instead of giving each its own room.
- Overview and zoom levels, with more detail shown as the player zooms in.
- Determinism: the same file tree always gives the same map.

## Where LCE differs

- Browser-only and static: no server, no install, no runtime dependencies.
- Player-driven exploration of a repo, not a live view of an agent's session.
- Shareable seeds, so a map can be reproduced by someone else.
- Three-level drill-down: overview, room, then file.
- Signals come from file content and naming (outlines, test-name conventions), not from agent activity.
