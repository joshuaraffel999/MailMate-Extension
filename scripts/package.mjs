// Builds a zip to install MailMate on another PC: the built extension (dist/)
// plus INSTALL.txt. Run with: npm run package
// The version comes from public/manifest.json. Raise it before each release.

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const releaseDir = join(root, 'release');

const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
const version = manifest.version;
const name = `MailMate-${version}`;
const zipPath = join(releaseDir, `${name}.zip`);

if (existsSync(zipPath) && !process.argv.includes('--force')) {
  console.error(
    `${zipPath} already exists.\nRaise "version" in public/manifest.json for a new release, or run "npm run package -- --force" to overwrite.`,
  );
  process.exit(1);
}

// Stage: release/MailMate-x.y.z/ = dist contents + INSTALL.txt
const stage = join(releaseDir, name);
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
execFileSync(process.platform === 'win32' ? 'xcopy' : 'cp', process.platform === 'win32' ? [dist, stage, '/E', '/I', '/Q', '/Y'] : ['-R', `${dist}/.`, stage], {
  stdio: 'ignore',
});
copyFileSync(join(root, 'INSTALL.txt'), join(stage, 'INSTALL.txt'));

// Zip the folder itself, so unzipping gives one "MailMate-x.y.z" folder.
rmSync(zipPath, { force: true });
if (process.platform === 'win32') {
  // Windows' own tar (bsdtar) writes standard zip paths; PowerShell 5's Compress-Archive uses backslashes.
  execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-cf', zipPath, name], { cwd: releaseDir, stdio: 'inherit' });
} else {
  execFileSync('zip', ['-rq', zipPath, name], { cwd: releaseDir, stdio: 'inherit' });
}
rmSync(stage, { recursive: true, force: true });

console.log(`\nPackaged MailMate ${version}: ${zipPath}`);
