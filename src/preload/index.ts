import { contextBridge, ipcRenderer } from 'electron';
import type { Api } from '../shared/types';

function listen<T extends unknown[]>(channel: string, cb: (...args: T) => void): () => void {
  const fn = (_e: unknown, ...args: unknown[]): void => cb(...(args as T));
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
}
const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args);
const tell = (channel: string) => (...args: unknown[]) => ipcRenderer.send(channel, ...args);

const api: Api = {
  platform: process.platform,
  sep: process.platform === 'win32' ? '\\' : '/',
  list: call('fs:list'),
  places: call('fs:places'),
  home: call('fs:home'),
  watch: tell('fs:watch'),
  onChanged: (cb) => listen('fs:changed', cb),
  mkdir: call('fs:mkdir'),
  newFile: call('fs:newFile'),
  rename: call('fs:rename'),
  connect: call('remote:connect'),
  disconnect: tell('remote:disconnect'),
  connected: call('remote:connected'),
  fetchRemote: call('remote:fetch'),
  saveReport: call('report:save'),
  printReport: call('report:print'),
  dirSize: call('fs:dirSize'),
  stat: call('fs:stat'),
  openPath: call('fs:open'),
  reveal: tell('fs:reveal'),
  openTerminal: tell('fs:terminal'),
  run: call('fs:run'),
  pick: call('fs:pick'),
  pickSave: call('fs:pickSave'),
  startJob: call('job:start'),
  answerConflict: tell('job:answer'),
  cancelJob: tell('job:cancel'),
  onJob: (cb) => listen('job:state', cb),
  readText: call('file:readText'),
  writeText: call('file:writeText'),
  readBytes: call('file:readBytes'),
  readFile: call('file:read'),
  readTable: call('file:readTable'),
  nextDiff: call('file:nextDiff'),
  compareFolders: call('cmp:folders'),
  cancelCompare: tell('cmp:cancel'),
  onCompareProgress: (cb) => listen('cmp:progress', cb),
  search: tell('search:start'),
  cancelSearch: tell('search:cancel'),
  onSearch: (cb) => listen('search:event', cb),
  settings: call('settings:get'),
  saveSettings: call('settings:save'),
  aboutInfo: call('about:info'),
  openExternal: tell('app:openExternal'),
  copyText: tell('app:copyText'),
  quit: tell('app:quit'),
  setDirty: tell('app:dirty'),
  onMenu: (cb) => listen('menu', cb),
  onShellCompare: (cb) => listen('shell:compare', cb),
  shellReady: tell('shell:ready'),
  quickActionState: call('shell:quickActionState'),
  setQuickAction: call('shell:setQuickAction'),
  updateState: call('updates:get'),
  updateAct: tell('updates:act'),
  onUpdateState: (cb) => listen('updates:state', cb),
};

contextBridge.exposeInMainWorld('api', api);
