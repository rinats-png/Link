// electron-builder afterPack hook: drops node-pty binaries of other platforms from the package. A cross-build
// would otherwise ship the build host's own build/Release/pty.node (Linux ELF in a Windows package).
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack(context) {
  const platform = context.electronPlatformName; // win32 · darwin · linux
  const resources =
    platform === 'darwin'
      ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
      : path.join(context.appOutDir, 'resources');
  const pty = path.join(resources, 'app.asar.unpacked', 'node_modules', 'node-pty');
  if (!fs.existsSync(pty)) return;
  // Windows and macOS load node-pty from its prebuilds; only Linux uses a local build.
  if (platform !== 'linux') fs.rmSync(path.join(pty, 'build'), { recursive: true, force: true });
  const prebuilds = path.join(pty, 'prebuilds');
  for (const dir of fs.existsSync(prebuilds) ? fs.readdirSync(prebuilds) : []) {
    if (!dir.startsWith(`${platform}-`)) fs.rmSync(path.join(prebuilds, dir), { recursive: true, force: true });
  }
};
