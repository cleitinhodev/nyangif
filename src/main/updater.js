// NyanGIF — atualização automática (electron-updater, GitHub Releases).
// Enquanto o repositório cleitinhodev/nyangif for privado, os instaladores não conseguem consultar as releases
// sem token; por isso a busca fica DESATIVADA (REPO_PRIVATE = true) e o menu só explica a situação.
// Para ativar: tornar o repositório público, publicar releases com o electron-builder e trocar REPO_PRIVATE para false.
const REPO_PRIVATE = true;

module.exports = function setupUpdater({ app, ipcMain, readSettings, writeLog }) {
  let updater = null;
  function getUpdater() {
    if (!updater) {
      updater = require('electron-updater').autoUpdater;
      updater.autoDownload = false;
      updater.logger = { info: (m) => writeLog('info', 'updater: ' + m), warn: (m) => writeLog('warn', 'updater: ' + m), error: (m) => writeLog('error', 'updater: ' + m), debug: () => {} };
    }
    return updater;
  }
  async function check() {
    if (REPO_PRIVATE) return { ok: false, reason: 'PRIVATE', version: app.getVersion() };
    if (!app.isPackaged) return { ok: false, reason: 'DEV', version: app.getVersion() };
    try {
      const r = await getUpdater().checkForUpdates();
      const latest = r && r.updateInfo ? r.updateInfo.version : null;
      return { ok: true, version: app.getVersion(), latest, available: !!(latest && latest !== app.getVersion()) };
    } catch (e) { writeLog('warn', 'updater: ' + e.message); return { ok: false, reason: 'ERROR', error: e.message, version: app.getVersion() }; }
  }
  ipcMain.handle('update:check', () => check());
  ipcMain.handle('update:info', () => ({ enabled: !REPO_PRIVATE, private: REPO_PRIVATE, version: app.getVersion() }));
  function onStartup() {
    if (REPO_PRIVATE) return;
    if (readSettings().autoUpdate) setTimeout(() => check().catch(() => {}), 8000);
  }
  return { check, onStartup, REPO_PRIVATE };
};
