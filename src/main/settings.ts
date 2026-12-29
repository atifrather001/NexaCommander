import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import type { Settings } from '../shared/types';

export const DEFAULTS: Settings = {
  theme: 'nexa',
  fontSize: 13,
  showHidden: false,
  confirmDelete: true,
  useTrash: true,
  foldersFirst: true,
  wordWrap: false,
  compareMode: 'quick',
  timeTolerance: 2,
  excludes: '.git;node_modules;.DS_Store;Thumbs.db',
  bookmarks: [],
  leftPath: homedir(),
  rightPath: homedir(),
  recent: [],
  servers: [],
  knownHosts: {},
};

export class SettingsStore {
  private value: Settings;
  constructor(private file: string) {
    let saved: Partial<Settings> = {};
    try {
      if (existsSync(file)) saved = JSON.parse(readFileSync(file, 'utf8')) as Partial<Settings>;
    } catch {
      // A damaged settings file is replaced with the defaults.
    }
    this.value = { ...DEFAULTS, ...saved };
  }
  get(): Settings {
    return this.value;
  }
  update(patch: Partial<Settings>): Settings {
    this.value = { ...this.value, ...patch };
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify(this.value, null, 2));
    } catch (err) {
      console.error('NexaCommander: settings were not saved', err);
    }
    return this.value;
  }
}
