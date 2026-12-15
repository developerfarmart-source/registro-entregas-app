// Cloud buttons use the same secure session flow from settings and the header.
document.addEventListener('click', event => {
  const button = event.target instanceof Element ? event.target.closest('#connectGoogleDrive,#driveAuto,#driveUpload,#driveRestore,#driveSync,#backupHeaderButton,#syncHeaderButton') : null;
  if (!button) return;
  event.preventDefault(); event.stopImmediatePropagation();
  const status = document.getElementById(button.id.toLowerCase().includes('sync') ? 'driveSyncStatus' : 'driveBackupStatus');
  const say = message => { if (status) status.textContent = message; };
  try {
    if (button.id === 'connectGoogleDrive') { if (typeof connectGoogleDrive === 'function') void connectGoogleDrive(); else say('Atualize o app e tente novamente.'); return; }
    if (button.id === 'driveSync' || button.id === 'syncHeaderButton') { if (typeof syncSession !== 'undefined' && syncSession) { stopDeliverySync('Sincronização desativada neste navegador.'); return; } if (typeof completeDriveOAuthAction === 'function') void completeDriveOAuthAction('sync'); else say('Atualize o app e tente novamente.'); return; }
    if (button.id === 'driveAuto' || button.id === 'backupHeaderButton') { if (typeof autoToken !== 'undefined' && autoToken) { stopAutomaticBackup('Backup automático desativado neste navegador.'); return; } if (typeof completeDriveOAuthAction === 'function') void completeDriveOAuthAction('backup'); else say('Atualize o app e tente novamente.'); return; }
    if (typeof runDriveOperation !== 'function') { say('Atualize o app e tente novamente.'); return; }
    if (button.id === 'driveUpload') void runDriveOperation(token => saveBackupToDrive(token.value), status);
    if (button.id === 'driveRestore') void runDriveOperation(token => restoreBackupFromDrive(token.value), status, 'restore');
  } catch (error) { say(error?.message || 'Não foi possível concluir.'); }
}, true);
