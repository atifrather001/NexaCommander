<p align="center"><img src="resources/icon.png" width="128" alt="NexaCommander logo"></p>

# NexaCommander

**An App by NexaSecure Cloud and AI** · free and open source for Windows 11 and macOS (Apple silicon and Intel)

NexaCommander is a free dual-pane file manager for Mac and Windows with a file comparison tool built in. Browse two
folders side by side in the style of Norton Commander, then compare and sync them, diff text files, do a three-way
merge, or compare CSV tables, pictures and hex. If you're looking for an open source alternative to Beyond Compare, it
covers those jobs in the same window as your files.

**[Download NexaCommander for Mac or Windows](https://github.com/atifrather001/NexaCommander/releases/latest)**

![The two file panels](docs/screens/commander.png)

## Download

Get the latest installer from the [Releases page](https://github.com/atifrather001/NexaCommander/releases):

| System | File |
| --- | --- |
| macOS, Apple silicon (M1 and later) | `NexaCommander-<version>-mac-arm64.dmg` |
| macOS, Intel | `NexaCommander-<version>-mac-x64.dmg` |
| Windows 10 / 11 (64-bit) | `NexaCommander-<version>-windows-x64-setup.exe` |

The builds are not signed with an Apple Developer ID or a Windows certificate, so the first launch needs one extra step:

- **macOS:** open the app once; when macOS says it can't verify the developer, click **Done**, then go to
  **System Settings › Privacy & Security** and click **Open Anyway**. If macOS instead says the app "is damaged and
  can't be opened", run `xattr -cr /Applications/NexaCommander.app` once in Terminal and open it again.
- **Windows:** in the SmartScreen prompt choose **More info › Run anyway**.

**Updating:** click **Check for Updates** in About or Settings. If there is a newer release, NexaCommander downloads
the right installer for your computer into Downloads, checks it against the checksum GitHub publishes, and opens it.
It only looks for updates when you click.

## What it does

### File manager

- Two panels side by side. **Tab** switches between them; **F5** copies and **F6** moves to the other one.
- The classic function keys: F2 rename, F3 view, F4 edit, F5 copy, F6 move, F7 new folder, F8 delete, F9 compare,
  F10 quit. Every key is also a button along the bottom.
- Copy and move with a progress bar, and a clear question when a file is in the way: replace, skip, keep both, or
  the same answer for all.
- Delete to the Recycle Bin or Trash, or for good with Shift+Delete.
- Zip files open like folders. Copy files out with F5; pack a selection into a new zip with Alt+F5.
- Find files by name and by the text inside them (Alt+F7).
- Built-in viewer and editor with colour coding for code; pictures show as pictures, anything else as hex.
- Select with Insert, Space, Shift+arrows, or by pattern (numpad +, − and *). Space on a folder shows its size.
- Favourites, drives, back and forward, type-to-jump, and a command line that runs in the panel's folder.
- Folders refresh on their own when something in them changes.
- Ten themes, including Nexa Dark, Midnight Purple, Nord, Solarized, Classic Blue (the Norton look), High Contrast, Light and Paper, or follow your computer's light and dark setting.
- On Windows, drives show their names, and network drives show the share they point at.
- **Servers.** Open an SFTP or FTP folder in a panel (Ctrl+K), then browse, copy both ways, rename, delete and view.
  Passwords are never saved. An SFTP server's key is remembered, and a changed key is refused until you accept it.
- **Rename many** (Shift+F2): one rule with a counter, find and replace and letter case renames every selected file,
  and shows the new names first.
- **Quick preview** (Ctrl+Q): the other panel shows the file under the cursor as you move.
- **Right-click in File Explorer or Finder**: Compare with NexaCommander, for two files or two folders. On Windows the
  installer adds it (on Windows 11 under Show more options). On a Mac, switch it on in Settings.

### Comparison

![Folder compare](docs/screens/folder-compare.png)

| Tool | What you get |
| --- | --- |
| **Folder Compare** | Two folders side by side. Each file is marked same, different, newer on one side, or only on one side. Compare by size and date, size only, or actual contents. Filter by name, show differences only, copy either way, delete. |
| **Folder Sync** | Update right, update left, update both, or mirror. You see every copy and delete before anything happens. |
| **Text Compare** | Side by side with changed lines and changed words highlighted. Edit either side, copy a difference across, ignore case or spaces, hide what's the same, wrap long lines. Keeps each file's encoding and line endings when saving. Word documents (.docx) and PDF files are compared by their text. |
| **Three-Way Merge** | Your version, the original, and the other version. Changes that don't overlap are combined for you; for each conflict you choose left, right, both or the original. |
| **Table Compare** | Excel workbooks (.xlsx, any sheet), CSV and TSV files cell by cell. Rows are matched by a key column and columns by their headings, so reordered columns still line up. |
| **Picture Compare** | Side by side, blended, or differences only with a tolerance. |
| **Hex Compare** | Any two files byte by byte, with jump to the next difference. |

Press **F9** in the file panels to compare: with nothing selected it compares the two folders; with the cursors on
two files of the same name it compares those; with two (or three) files selected in one panel it compares (or
merges) them. The right kind of comparison is picked from the files.

![Text compare](docs/screens/text-compare.png)

- **Reports.** Folder, text and table comparisons can be saved as a web page, or printed (which is also how to make a
  PDF).
- **F9** compares the files under the two cursors. Nothing needs selecting first.

### Not included (yet)

Cloud storage (Dropbox, OneDrive, S3), comparing a folder on a server directly, older .doc and .xls files, folder
snapshots and scripting are not part of this version.

## Keyboard

Press **F1** in the app for the full list. On a Mac laptop keyboard hold **fn** with the F keys, or click the
buttons along the bottom.

## Building from source

Requirements: Node.js 22 or later.

```bash
npm install
npm run dev          # start with hot reload
npm test             # unit tests for the file engine, comparison and update check
npm run type-check
npm run build && npm run test:app   # runs the real app through its main features
npm run dist:mac     # .dmg files for Apple silicon and Intel, into release/
npm run dist:win     # Windows installer, into release/
```

The Windows installer is built by GitHub Actions when a version tag is pushed. The Mac installers are built on a Mac.

## Licence

MIT. © 2026 NexaSecure Cloud and AI Inc. See [LICENSE](LICENSE).

NexaCommander is built with Electron, React, CodeMirror, Lucide icons, yauzl, yazl, node-diff3 and the JetBrains Mono
font, each under its own open-source licence. It is not affiliated with Norton Commander or Beyond Compare.

![Classic Blue theme](docs/screens/classic.png)
