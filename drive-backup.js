const driveScope = 'https://www.googleapis.com/auth/drive.appdata';
const driveRoot = 'https://www.googleapis.com/drive/v3';
const driveClientKey = 'entrega-drive-client-id';
const driveRestoredKey = 'entrega-drive-profiles-restored';
const driveLoginCard = document.getElementById('driveLoginCard');
const farmartDriveClientId = '941338212798-vlfd8rs0rr94g4cqvbgn46c1pts45jnt.apps.googleusercontent.com';
const driveLogin = document.getElementById('driveLogin');
const driveLoginStatus = document.getElementById('driveLoginStatus');
const driveReconnect = document.getElementById('driveReconnect');
const driveReconnectStatus = document.getElementById('driveReconnectStatus');
const loginScreen = document.getElementById('loginScreen');
const backupKind = 'registro-entregas-backup-v1';
const driveStatus = document.getElementById('driveBackupStatus');
const driveClient = document.getElementById('driveClientId');
const driveUpload = document.getElementById('driveUpload');
const driveRestore = document.getElementById('driveRestore');
const driveAdmin = document.getElementById('adminDialog');
let identityLoaded;
let connectedDrive;
let autoToken;
let autoBusy = false;
let lastBackupProfiles;
const driveAuto = document.getElementById('driveAuto');


driveClient.value = localStorage.getItem(driveClientKey) || farmartDriveClientId;
function showCityAccess(ready) {
  driveLoginCard.hidden = ready;
  document.querySelector('.login-card.city-access').hidden = !ready;
  document.querySelector('.login-card.admin-access').hidden = !ready;
}

showCityAccess(localStorage.getItem(driveRestoredKey) === 'true' ||
  profileList().some(profile => profile.user !== defaults.cityUser));

function loadDriveIdentity() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!identityLoaded) {
    identityLoaded = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.onload = resolve;
      script.onerror = () => reject(new Error('Não foi possível carregar o acesso ao Google.'));
      document.head.append(script);
    }).catch(error => {
      identityLoaded = undefined;
      throw error;
    });
  }
  return identityLoaded;
}

function activeDriveToken(clientId) {
  const token = connectedDrive?.token;
  return connectedDrive?.clientId === clientId && token.expiresAt > Date.now() ? token : undefined;
}

function forgetDriveToken(token) {
  if (connectedDrive?.token.value === token.value) connectedDrive = undefined;
}

function requestDriveToken(clientId, prompt = 'select_account') {
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: driveScope,
      include_granted_scopes: false,
      callback: response => {
        if (!response.access_token || !google.accounts.oauth2.hasGrantedAllScopes(response, driveScope)) {
          reject(new Error('A conta Google não autorizou o acesso ao backup.'));
          return;
        }
        const token = {value:response.access_token, expiresAt:Date.now()+Number(response.expires_in || 3600)*1000, clientId};
        connectedDrive = {clientId,token};
        resolve(token);
      },
      error_callback: () => reject(new Error('A janela de acesso ao Google foi fechada ou bloqueada.'))
    });
    client.requestAccessToken({prompt});
  });
}

async function driveFetch(url, token, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {...options.headers, Authorization:'Bearer '+token}
  });
  if (!response.ok) throw Object.assign(new Error('Não foi possível acessar o backup no Google Drive (HTTP '+response.status+').'),{status:response.status});
  return response.json();
}

function buildDriveBackup() {
  const users = new Set([defaults.cityUser,...profileList().map(profile => profile.user)]);
  return {kind:backupKind,createdAt:new Date().toISOString(),profiles:[...users].map(user => loadState(user))};
}

function restoreDriveProfiles(backup) {
  if (backup?.kind !== backupKind || !Array.isArray(backup.profiles) || !backup.profiles.length) {
    throw new Error('O arquivo encontrado não é um backup válido do Registro de Entregas.');
  }
  const profileIndex = new Map(profileList().map(profile => [profile.user,profile]));
  const writes = new Map();
  for (const profile of backup.profiles) {
    if (!profile || typeof profile.city !== 'string' || !profile.city.trim() ||
        typeof profile.cityUser !== 'string' || !/^[a-z0-9_-]+$/.test(profile.cityUser) ||
        !Array.isArray(profile.deliveries) || !Array.isArray(profile.drivers) ||
        !profile.deliveries.every(delivery => delivery && typeof delivery.id === 'string' && Array.isArray(delivery.payments)) ||
        !profile.drivers.every(driver => driver && typeof driver.id === 'string' && typeof driver.name === 'string')) {
      throw new Error('O backup contém um perfil inválido.');
    }
    const key = STORE+':'+profile.cityUser;
    if (writes.has(key)) throw new Error('O backup contém perfis duplicados.');
    writes.set(key, JSON.stringify({...defaults,...profile}));
    profileIndex.set(profile.cityUser,{user:profile.cityUser,city:profile.city});
  }
  writes.set(STORE+':profiles',JSON.stringify([...profileIndex.values()]));
  const previous = new Map([...writes.keys()].map(key => [key,localStorage.getItem(key)]));
  const committed = [];
  try {
    for (const [key,value] of writes) {
      localStorage.setItem(key,value);
      committed.push(key);
    }
  } catch {
    for (const key of committed.reverse()) {
      const value = previous.get(key);
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key,value);
    }
    throw new Error('Não foi possível restaurar o backup no armazenamento deste navegador.');
  }
  showCityAccess(true);
  try {
    localStorage.setItem(driveRestoredKey,'true');
  } catch {}
  state = loadState(state.cityUser);
  render();
  renderLogin();
}

async function saveBackupToDrive(token, backup = buildDriveBackup()) {
  const metadata = {name:'registro-entregas-'+backup.createdAt+'.json',parents:['appDataFolder'],mimeType:'application/json',appProperties:{kind:backupKind}};
  const boundary = 'entrega_'+crypto.randomUUID();
  const body = '--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(metadata)+
    '\r\n--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(backup)+'\r\n--'+boundary+'--\r\n';
  await driveFetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',token,{
    method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body
  });
  driveStatus.textContent = 'Backup salvo no Google Drive às '+new Date().toLocaleTimeString('pt-BR')+' ('+backup.profiles.length+' perfis).';
}

async function readLatestDriveBackup(token) {
  const query = new URLSearchParams({
    spaces:'appDataFolder',
    q:"trashed = false and appProperties has { key='kind' and value='"+backupKind+"' }",
    orderBy:'createdTime desc',
    pageSize:'1',
    fields:'files(id,createdTime)'
  });
  const {files} = await driveFetch(driveRoot+'/files?'+query,token);
  if (!files?.length) throw new Error('Esta conta Google ainda não tem um backup do app.');
  const [file] = files;
  const backup = await driveFetch(driveRoot+'/files/'+encodeURIComponent(file.id)+'?alt=media',token);
  return {backup,date:new Date(file.createdTime).toLocaleString('pt-BR')};
}

function confirmDriveRestore(date) {
  return appConfirm('Restaurar o backup de '+date+'? As entregas, os entregadores e as configurações das cidades incluídas serão substituídos pelos dados do backup.', 'Restaurar backup');
}

async function restoreBackupFromDrive(token) {
  const {backup,date} = await readLatestDriveBackup(token);
  if (!driveAdmin.open) return;
  if (!await confirmDriveRestore(date)) {
    driveStatus.textContent = 'Restauração cancelada.';
    return;
  }
  if (!driveAdmin.open) return;
  restoreDriveProfiles(backup);
  driveStatus.textContent = 'Backup restaurado neste navegador.';
}

async function enterWithDrive(button, status, restore) {
  if (!navigator.onLine) {
    status.textContent = 'Conecte-se à internet para acessar o Google Drive.';
    return;
  }
  button.disabled = true;
  try {
    if (!window.google?.accounts?.oauth2) {
      await loadDriveIdentity();
      status.textContent = 'Clique novamente em Entrar com Google para escolher a conta.';
      return;
    }
    status.textContent = 'Aguardando autorização da conta Google…';
    const token = await requestDriveToken(restore ? farmartDriveClientId : driveClient.value.trim() || farmartDriveClientId);
    if (loginScreen.hidden) return;
    const verifier = await readSharedAdmin(token.value);
    if (loginScreen.hidden) return;
    if (verifier) installSharedAdmin(verifier);
    if (restore) {
      const {backup,date} = await readLatestDriveBackup(token.value);
      if (loginScreen.hidden) return;
      const hasLocalProfiles = profileList().length > 0 ||
        localStorage.getItem(STORE+':'+defaults.cityUser) !== null || localStorage.getItem(STORE) !== null;
      if (hasLocalProfiles && !await confirmDriveRestore(date)) {
        status.textContent = 'Restauração cancelada.';
        return;
      }
      if (loginScreen.hidden) return;
      restoreDriveProfiles(backup);
    }
    const picker = document.getElementById('cityPicker');
    try {
      await startDeliverySync(token);
      driveReconnectStatus.textContent = document.getElementById('driveSyncStatus').textContent;
    } catch (error) {
      driveReconnectStatus.textContent = error.message || 'Não foi possível ativar a sincronização.';
    }
    startAutomaticBackup(token, restore);
    if (!loginScreen.hidden) {
      picker.open = true;
      picker.querySelector('summary').focus();
    }
  } catch (error) {
    status.textContent = error.message || 'Não foi possível acessar o Google Drive.';
  } finally {
    button.disabled = false;
  }
}

driveLogin.onclick = () => enterWithDrive(driveLogin,driveLoginStatus,true);
driveReconnect.onclick = () => enterWithDrive(driveReconnect,driveReconnectStatus,false);
if (navigator.onLine && !loginScreen.hidden) loadDriveIdentity().catch(() => {});

function prepareDriveAccess() {
  if (navigator.onLine && driveClient.value.trim()) loadDriveIdentity().catch(() => {});
}
driveClient.addEventListener('change',prepareDriveAccess);
document.querySelector('[data-tab="settings"]').addEventListener('click',prepareDriveAccess);

async function runDriveOperation(operation, status = driveStatus) {
  const clientId = driveClient.value.trim();
  if (!/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId)) {
    status.textContent = 'Informe o ID de cliente OAuth do tipo Aplicativo da Web.';
    driveClient.focus();
    return;
  }
  if (!navigator.onLine) {
    status.textContent = 'Conecte-se à internet para acessar o Google Drive.';
    return;
  }
  driveUpload.disabled = driveRestore.disabled = driveAuto.disabled = document.getElementById('driveSync').disabled = true;
  try {
    localStorage.setItem(driveClientKey,clientId);
    if (!window.google?.accounts?.oauth2) {
      await loadDriveIdentity();
      status.textContent = 'Acesso ao Google pronto. Clique novamente para escolher a conta.';
      return;
    }
    let token = activeDriveToken(clientId);
    if (!token) {
      status.textContent = 'Aguardando autorização da conta Google…';
      token = await requestDriveToken(clientId);
    }
    await operation(token);
  } catch (error) {
    status.textContent = error.message || 'O Google Drive está indisponível.';
  } finally {
    driveUpload.disabled = driveRestore.disabled = driveAuto.disabled = document.getElementById('driveSync').disabled = false;
  }
}

async function runAutomaticBackup() {
  if (!autoToken || autoBusy || !navigator.onLine) return;
  if (Date.now() >= autoToken.expiresAt) {
    pauseAutomaticBackup(autoToken);
    return;
  }
  const backup = buildDriveBackup();
  const snapshot = JSON.stringify(backup.profiles);
  if (snapshot === lastBackupProfiles) return;
  autoBusy = true;
  const token = autoToken;
  try {
    await saveBackupToDrive(token.value,backup);
    lastBackupProfiles = snapshot;
  } catch (error) {
    if (error.status === 401 || error.status === 403) pauseAutomaticBackup(token);
    else if (autoToken) driveStatus.textContent = 'Backup automático indisponível. O app tentará novamente.';
  } finally {
    autoBusy = false;
  }
}

function startAutomaticBackup(token, restored = false) {
  autoToken = token;
  if (restored) lastBackupProfiles = JSON.stringify(buildDriveBackup().profiles);
  driveAuto.textContent = 'Desativar backup automático';
  driveStatus.textContent = 'Backup automático ativo. O app verifica alterações a cada minuto.';
}

function pauseAutomaticBackup(token) {
  forgetDriveToken(token);
  if (autoToken !== token) return;
  autoToken = undefined;
  driveAuto.textContent = 'Reconectar backup automático';
  driveStatus.textContent = 'Backup automático pausado. Reconecte sua conta Google para continuar.';
}

function stopAutomaticBackup(message) {
  autoToken = undefined;
  lastBackupProfiles = undefined;
  driveAuto.textContent = 'Ativar backup automático';
  driveStatus.textContent = message;
}

driveAuto.onclick = () => {
  if (autoToken) {
    stopAutomaticBackup('Backup automático desativado.');
    return;
  }
  runDriveOperation(async token => {
    if (!driveAdmin.open) return;
    startAutomaticBackup(token);
    await runAutomaticBackup();
  });
};
driveUpload.onclick = () => runDriveOperation(async token => {
  if (driveAdmin.open) await saveBackupToDrive(token.value);
});
driveRestore.onclick = () => runDriveOperation(token => restoreBackupFromDrive(token.value));
setInterval(runAutomaticBackup,60_000);
window.addEventListener('online',runAutomaticBackup);


const adminDriveKind = 'registro-entregas-admin-v1';

async function readSharedAdmin(token) {
  const query = new URLSearchParams({
    spaces:'appDataFolder',
    q:"trashed = false and appProperties has { key='kind' and value='"+adminDriveKind+"' }",
    orderBy:'createdTime asc',
    pageSize:'1',
    fields:'files(id)'
  });
  const {files} = await driveFetch(driveRoot+'/files?'+query,token);
  if (!files?.length) return null;
  const verifier = await driveFetch(driveRoot+'/files/'+encodeURIComponent(files[0].id)+'?alt=media',token);
  if (!isSharedAdminVerifier(verifier)) throw new Error('A configuração da senha no Drive é inválida.');
  return verifier;
}

function installSharedAdmin(verifier) {
  localStorage.setItem(sharedAdminKey,JSON.stringify(verifier));
  if (!$('#adminLogin').hidden) configureAdminLogin();
}

async function saveSharedAdmin(token,verifier) {
  const metadata = {name:'registro-entregas-admin.json',parents:['appDataFolder'],
    mimeType:'application/json',appProperties:{kind:adminDriveKind}};
  const boundary = 'entrega_admin_'+crypto.randomUUID();
  const body = '--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(metadata)+
    '\r\n--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(verifier)+'\r\n--'+boundary+'--\r\n';
  await driveFetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',token,{
    method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body
  });
}

const shareAdminButton = $('#shareAdminPassword');
const sharedAdminStatus = $('#sharedAdminStatus');

shareAdminButton.onclick = async () => {
  const field = $('#sharedAdminPassword');
  const password = field.value;
  const shared = sharedAdminVerifier();
  const legacy = localStorage.getItem(localAdminKey);
  if (!password || (!shared && !legacy)) {
    sharedAdminStatus.textContent = 'Informe a senha de administrador deste navegador.';
    field.focus();
    return;
  }
  const valid = shared ? await deriveAdminVerifier(password,shared.salt) === shared.hash : await passwordHash(password) === legacy;
  if (!valid) {
    sharedAdminStatus.textContent = 'A senha informada não confere.';
    field.focus();
    return;
  }
  field.value = '';
  shareAdminButton.disabled = true;
  try {
    await runDriveOperation(async ({value:token}) => {
      if (!driveAdmin.open) return;
      const existing = await readSharedAdmin(token);
      if (existing) {
        installSharedAdmin(existing);
        sharedAdminStatus.textContent = 'A senha já configurada no Drive foi aplicada neste navegador.';
        return;
      }
      const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)),byte => byte.toString(16).padStart(2,'0')).join('');
      const verifier = {version:1,salt,hash:await deriveAdminVerifier(password,salt)};
      if (!driveAdmin.open) return;
      await saveSharedAdmin(token,verifier);
      installSharedAdmin(await readSharedAdmin(token) || verifier);
      sharedAdminStatus.textContent = 'Senha de administrador configurada no Google Drive.';
    },sharedAdminStatus);
  } finally {
    shareAdminButton.disabled = false;
  }
};
const backupHeaderButton = document.getElementById('backupHeaderButton');
function updateBackupHeaderButton() {
  if (!backupHeaderButton) return;
  const active = Boolean(autoToken);
  backupHeaderButton.classList.toggle('cloud-action-on',active);
  backupHeaderButton.classList.toggle('cloud-action-off',!active);
  backupHeaderButton.setAttribute('aria-pressed',String(active));
  backupHeaderButton.title = active ? 'Backup automático ativo no Google Drive. Clique para desativar.' : 'Backup automático desativado. Clique para ativar.';
}
backupHeaderButton?.addEventListener('click',() => {
  if (autoToken) {
    stopAutomaticBackup('Backup automático desativado neste navegador.');
    updateBackupHeaderButton();
    return;
  }
  backupHeaderButton.disabled = true;
  void runDriveOperation(async token => {
    startAutomaticBackup(token);
    updateBackupHeaderButton();
    await runAutomaticBackup();
  },driveStatus).finally(() => { backupHeaderButton.disabled = false; updateBackupHeaderButton(); });
});
setInterval(updateBackupHeaderButton,1000);
updateBackupHeaderButton();
