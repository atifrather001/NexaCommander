import { useState } from 'react';
import { REMOTE_PORT, type RemoteScheme, splitRemote } from '@shared/paths';
import type { ConnectRequest } from '@shared/types';
import { get, navigate, saveSettings, type Side, toast, useStore } from '../store';
import { Modal } from './Dialogs';

const KIND: [RemoteScheme, string, string][] = [
  ['sftp', 'SFTP (over SSH)', 'Everything is encrypted. The usual choice for servers.'],
  ['ftps', 'FTP with encryption (TLS)', 'For FTP servers that support TLS.'],
  ['ftp', 'FTP, not encrypted', 'Your password and files travel unprotected. Use only where that is acceptable.'],
];

/** Signs in to an SFTP or FTP server and opens it in a panel. The password is used once and not stored. */
export function Connect({ side, url }: { side: Side; url?: string }): JSX.Element {
  const from = url ? splitRemote(url) : null;
  const servers = useStore((s) => s.settings.servers);
  const [scheme, setScheme] = useState<RemoteScheme>(from?.scheme ?? 'sftp');
  const [host, setHost] = useState(from?.host ?? '');
  const [port, setPort] = useState(String(from?.port ?? REMOTE_PORT.sftp));
  const [user, setUser] = useState(from?.user ?? '');
  const [password, setPassword] = useState('');
  const [folder, setFolder] = useState(from && from.path !== '/' ? from.path : '');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [key, setKey] = useState<{ fingerprint: string; changed: boolean } | null>(null);
  const close = (): void => get().set({ dialog: null });

  const go = async (trust?: { fingerprint: string; changed: boolean }): Promise<void> => {
    if (busy || !host.trim()) return;
    setBusy(true);
    setError('');
    const req: ConnectRequest = { scheme, host: host.trim(), port: Number(port) || REMOTE_PORT[scheme], user: user.trim(), password, trust: trust?.fingerprint, replaceKey: trust?.changed };
    const r = await window.api.connect(req);
    setBusy(false);
    if (!r.ok) {
      if ('hostKey' in r) return setKey(r.hostKey);
      setKey(null);
      return setError(r.error);
    }
    const start = folder.trim() ? (folder.trim().startsWith('/') ? folder.trim() : `/${folder.trim()}`) : r.home;
    const open = `${r.root}${start}`;
    if (remember) {
      const name = `${req.user ? `${req.user}@` : ''}${req.host}`;
      void saveSettings({ servers: [...servers.filter((s) => splitRemote(s.url)?.root !== r.root), { name, url: open }] });
    }
    close();
    if (!(await navigate(side, open))) void navigate(side, `${r.root}/`);
    toast(`Connected to ${req.host}.`);
  };

  if (key)
    return (
      <Modal title={key.changed ? 'This server looks different from last time' : `First time connecting to ${host}`} onClose={close}>
        <p>{key.changed ? `The key ${host} shows has changed since you last connected. That happens when a server is reinstalled, but it can also mean something is pretending to be it. Continue only if you know why it changed.` : 'A server proves who it is with a key. Check that this fingerprint matches the one from whoever runs the server, if you have it.'}</p>
        <pre className="console">{key.fingerprint}</pre>
        {error && <p className="note warn">{error}</p>}
        <div className="buttons">
          <button onClick={close}>Cancel</button>
          <button className={key.changed ? 'danger' : 'primary'} disabled={busy} autoFocus={!key.changed} onClick={() => void go(key)}>
            {busy ? 'Connecting…' : key.changed ? 'Trust the New Key and Connect' : 'Trust and Connect'}
          </button>
        </div>
      </Modal>
    );

  return (
    <Modal title="Connect to a server" onClose={close}>
      <div className="connect" onKeyDown={(e) => e.key === 'Enter' && void go()}>
        <label className="field">
          <span>Kind</span>
          <select
            value={scheme}
            aria-label="Kind"
            onChange={(e) => {
              const next = e.target.value as RemoteScheme;
              if (port === String(REMOTE_PORT[scheme])) setPort(String(REMOTE_PORT[next]));
              setScheme(next);
            }}
          >
            {KIND.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <p className={`note${scheme === 'ftp' ? ' warn' : ''}`}>{KIND.find((k) => k[0] === scheme)![2]}</p>
        <div className="bulk-row">
          <label className="field" style={{ flex: 3 }}>
            <span>Server</span>
            <input autoFocus value={host} spellCheck={false} aria-label="Server" placeholder="example.com" onChange={(e) => setHost(e.target.value)} />
          </label>
          <label className="field">
            <span>Port</span>
            <input value={port} inputMode="numeric" aria-label="Port" onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} />
          </label>
        </div>
        <div className="bulk-row">
          <label className="field">
            <span>User name</span>
            <input value={user} spellCheck={false} aria-label="User name" onChange={(e) => setUser(e.target.value)} />
          </label>
          <label className="field">
            <span>Password</span>
            <input type="password" value={password} aria-label="Password" onChange={(e) => setPassword(e.target.value)} />
          </label>
        </div>
        <label className="field">
          <span>Folder to open (optional)</span>
          <input value={folder} spellCheck={false} aria-label="Folder to open" placeholder="Your home folder on the server" onChange={(e) => setFolder(e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Keep this server in the drives list (the password is never saved)
        </label>
        {scheme === 'sftp' && <p className="note">Leave the password empty to sign in with your SSH key.</p>}
        {error && <p className="note warn" role="alert">{error}</p>}
      </div>
      <div className="buttons">
        <button onClick={close}>Cancel</button>
        <button className="primary" disabled={busy || !host.trim()} onClick={() => void go()}>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
      </div>
    </Modal>
  );
}
