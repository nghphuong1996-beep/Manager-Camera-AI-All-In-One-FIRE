const { execFileSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { join } = require('node:path');

module.exports = async ({ appOutDir, packager, electronPlatformName }) => {
  if (electronPlatformName !== 'win32') return;
  const cache = process.env.ELECTRON_BUILDER_CACHE || join(process.env.LOCALAPPDATA, 'electron-builder', 'Cache');
  const cachedEditor = join(cache, 'winCodeSign', 'winCodeSign-2.6.0', 'rcedit-x64.exe');
  // Resolve the pinned electron-builder toolset on a clean Windows build machine.
  const editor = process.env.FIRE_RCEDIT || (existsSync(cachedEditor) ? cachedEditor :
    (await require('app-builder-lib/out/toolsets/windows').getRceditBundle()).x64);
  if (!existsSync(editor)) throw new Error('Set FIRE_RCEDIT to the location of the Windows x64 rcedit tool.');
  const info = packager.appInfo;
  execFileSync(editor, [join(appOutDir, info.productFilename + '.exe'), '--set-icon', join(packager.projectDir, 'assets', 'fire.ico'),
    '--set-version-string', 'ProductName', info.productName, '--set-version-string', 'FileDescription', info.productName,
    '--set-version-string', 'InternalName', info.productName,
    '--set-version-string', 'CompanyName', info.companyName,
    '--set-version-string', 'LegalCopyright', info.copyright, '--set-file-version', info.version, '--set-product-version', info.version], {windowsHide:true});
};
