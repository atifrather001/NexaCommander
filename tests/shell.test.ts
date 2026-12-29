import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { quickActionFiles, setQuickAction } from '../src/main/quickaction';

describe('the Finder right-click entry', () => {
  it('hands the selected files to the app, wherever it is installed', () => {
    const f = quickActionFiles('/Applications/My "Apps" & More/NexaCommander.app');
    expect(f.document).toContain('/usr/bin/open -a "/Applications/My \\"Apps\\" &amp; More/NexaCommander.app" "$@"');
    expect(f.document).toContain('com.apple.Automator.fileSystemObject');
    expect(f.info).toContain('<string>Compare with NexaCommander</string>');
    for (const text of [f.info, f.document]) expect(text.match(/<dict>/g)!.length).toBe(text.match(/<\/dict>/g)!.length);
  });

  it('is written and removed as a whole', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'nexacommander-qa-')), 'Compare.workflow');
    await setQuickAction(true, '/Applications/NexaCommander.app', dir);
    expect(readFileSync(join(dir, 'Contents', 'document.wflow'), 'utf8')).toContain('NexaCommander.app');
    await setQuickAction(false, '', dir);
    expect(() => readFileSync(join(dir, 'Contents', 'Info.plist'))).toThrow();
    rmSync(join(dir, '..'), { recursive: true, force: true });
  });
});
