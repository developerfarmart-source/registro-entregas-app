const driveScope = 'https://www.googleapis.com/auth/drive.appdata';
const driveRoot = 'https://www.googleapis.com/drive/v3';
const driveClientKey = 'entrega-drive-client-id';
const driveRestoredKey = 'entrega-drive-profiles-restored';
const driveAuthSessionKey = 'registro-cloudflare-session';
const driveAutoPreferenceKey = 'entrega-drive-auto-enabled';
const driveLoginCard = document.getElementById('driveLoginCard');
const farmartDriveClientId = '941338212798-vlfd8rs0rr94g4cqvbgn46c1pts45jnt.apps.googleusercontent.com';
const driveLogin = document.getElementById('driveLogin');
const driveLoginStatus = document.getElementById('driveLoginStatus');
const driveReconnect = document.getElementById('driveReconnect');
const driveReconnectStatus = document.getElementById('driveReconnectStatus');
const loginScreen = document.getElementById('loginScreen');
const backupKind = 'registro-entregas-backup-v1';
const driveStatus = document.getElementById('driveBackupStatus');
const driveClient = document.getElementById('driveClientId') || {value:farmartDriveClientId,addEventListener(){},focus(){}};
const driveUpload = document.getElementById('driveUpload');
const driveRestore = document.getElementById('driveRestore');
const driveAdmin = document.getElementById('adminDialog');
let connectedDrive;
let autoToken;
let autoBusy = false;
let lastBackupProfiles;
const driveAuto = document.getElementById('driveAuto');


driveClient.value = farmartDriveClientId;
function showCityAccess(ready) {
  driveLoginCard.hidden = ready;
  document.querySelector('.login-card.city-access').hidden = false;
  document.querySelector('.login-card.admin-access').hidden = !ready;
}

showCityAccess(localStorage.getItem(driveRestoredKey) === 'true' ||
  profileList().some(profile => profile.user !== defaults.cityUser));

async function requestDriveToken(clientId, action = 'operation') {
  let token = localStorage.getItem(driveAuthSessionKey);
  if (token) {
    const check = await fetch(syncApi+'/api/status',{headers:{Authorization:'Bearer '+token},cache:'no-store'}).catch(() => null);
    if (check?.status === 401) { localStorage.removeItem(driveAuthSessionKey); token = null; }
    else if (!check) throw new Error('O serviço de sincronização está indisponível.');
  }
  if (!token) {
    const password = await appMessage({kind:'prompt',inputType:'password',title:'Acessar sincronização',message:'Digite a senha compartilhada do app. Ela será lembrada neste navegador por 30 dias.',inputLabel:'Senha de acesso',inputPlaceholder:'Senha compartilhada',confirmLabel:'Acessar'});
    if (!password) throw new Error('Acesso cancelado.');
    const response = await fetch(syncApi+'/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password}),cache:'no-store'});
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.token) throw new Error(data.error || 'Não foi possível abrir a sessão.');
    token = data.token;
    localStorage.setItem(driveAuthSessionKey,token);
  }
  const result = {value:token,expiresAt:Date.now()+30*24*60*60*1000,clientId:clientId || farmartDriveClientId,accountId:'shared-app'};
  connectedDrive = {clientId:result.clientId,token:result};
  return result;
}

// A sessão armazenada será validada pelo servidor na próxima operação permitida.
function storedDriveSession(clientId) {
  const token = localStorage.getItem(driveAuthSessionKey);
  return token ? {value:token,expiresAt:Date.now()+30*24*60*60*1000,clientId:clientId || farmartDriveClientId,accountId:'shared-app'} : undefined;
}

function activeDriveToken(clientId) {
  const token = connectedDrive?.token;
  return connectedDrive?.clientId === clientId && token.expiresAt > Date.now() ? token : undefined;
}

function forgetDriveToken(token) {
  if (connectedDrive?.token.value === token.value) connectedDrive = undefined;
}

async function driveFetch(url, token, options = {}) {
  const response = await fetch(syncApi+'/api/drive/proxy', {
    method:'POST',cache:'no-store',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({url,method:options.method || 'GET',contentType:options.headers?.['Content-Type'],body:options.body})
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = {error:raw}; }
  if (!response.ok) throw Object.assign(new Error(data.error?.message || data.error || 'Não foi possível acessar o Google Drive (HTTP '+response.status+').'),{status:response.status});
  return data;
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
    status.textContent = 'Validando acesso seguro…';
    const token = await requestDriveToken(restore ? farmartDriveClientId : driveClient.value.trim() || farmartDriveClientId, restore ? 'restore' : 'connect');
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
function prepareDriveAccess() {}
driveClient.addEventListener('change',prepareDriveAccess);

async function connectGoogleDrive() {
  const status = driveStatus;
  try {
    const session = await requestDriveToken(farmartDriveClientId,'connect');
    status.textContent = 'Abrindo autorização inicial do Google…';
    const response = await fetch(syncApi+'/api/oauth/start',{method:'POST',headers:{Authorization:'Bearer '+session.value},cache:'no-store'});
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.url) throw new Error(data.error || 'Não foi possível iniciar a autorização do Google.');
    location.assign(data.url);
  } catch (error) { status.textContent = error.message || 'Falha ao iniciar a autorização.'; }
}
document.getElementById('connectGoogleDrive')?.addEventListener('click',connectGoogleDrive);

async function runDriveOperation(operation, status = driveStatus, authAction = 'operation') {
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
    let token = activeDriveToken(clientId);
    if (!token) {
      status.textContent = 'Validando acesso seguro…';
      token = await requestDriveToken(clientId,authAction);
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
    try { autoToken = await requestDriveToken(autoToken.clientId,'backup'); }
    catch { pauseAutomaticBackup(autoToken); return; }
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
    else if (autoToken) driveStatus.textContent = 'Backup indisponível. Tentará novamente na próxima ação permitida ou reconexão.';
  } finally {
    autoBusy = false;
  }
}

function startAutomaticBackup(token, restored = false) {
  autoToken = token;
  localStorage.setItem(driveAutoPreferenceKey,'true');
  if (restored) lastBackupProfiles = JSON.stringify(buildDriveBackup().profiles);
  driveAuto.textContent = 'Desativar backup automático';
  driveStatus.textContent = 'Backup ativo ao registrar saída, chegada, excluir entrega, alterar entregadores ou reconectar à internet.';
}

function pauseAutomaticBackup(token) {
  forgetDriveToken(token);
  if (autoToken !== token) return;
  autoToken = undefined;
  localStorage.setItem(driveAutoPreferenceKey,'false');
  driveAuto.textContent = 'Reconectar backup automático';
  driveStatus.textContent = 'Backup automático pausado. Acesse novamente para continuar.';
}

function stopAutomaticBackup(message) {
  localStorage.setItem(driveAutoPreferenceKey,'false');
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
  },driveStatus,'backup');
};
driveUpload.onclick = () => runDriveOperation(async token => {
  if (driveAdmin.open) await saveBackupToDrive(token.value);
});
driveRestore.onclick = () => runDriveOperation(token => restoreBackupFromDrive(token.value));
// Os eventos permitidos são coordenados pelo drive-sync.js; não há timer de backup.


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
  },driveStatus,'backup').finally(() => { backupHeaderButton.disabled = false; updateBackupHeaderButton(); });
});
setInterval(updateBackupHeaderButton,1000);
updateBackupHeaderButton();

function finishDriveOAuthRedirect() {
  const params = new URLSearchParams(location.search);
  if (params.get('drive') !== 'authorized') return;
  history.replaceState(null,'',location.pathname+location.hash);
  driveStatus.textContent = 'Google Drive autorizado para registros.farmart@gmail.com. O app já pode usar backup e sincronização sem novo pop-up.';
  driveReconnectStatus.textContent = 'Drive conectado. A sincronização pode ser ativada neste navegador.';
}

async function completeDriveOAuthAction(action) {
  try {
    const clientId = driveClient.value.trim() || farmartDriveClientId;
    const token = await requestDriveToken(clientId,action);
    if (action === 'backup') {
      startAutomaticBackup(token);
    } else if (action === 'sync') {
      await startDeliverySync(token);
    } else if (action === 'connect') {
      await startDeliverySync(token);
      startAutomaticBackup(token);
      if (!loginScreen.hidden) {
        const picker = document.getElementById('cityPicker');
        picker.open = true;
        picker.querySelector('summary').focus();
      }
    } else if (action === 'restore') {
      if (!loginScreen.hidden) {
        await enterWithDrive(driveLogin,driveLoginStatus,true);
      } else {
        driveStatus.textContent = 'Conta Google conectada. Clique novamente para restaurar.';
      }
    } else {
      driveStatus.textContent = 'Conta Google conectada nesta aba.';
    }
  } catch (error) {
    driveStatus.textContent = error.message || 'Não foi possível renovar o acesso ao Google.';
  }
}

finishDriveOAuthRedirect();

function resumeStoredAutomaticBackup() {
  if (autoToken || localStorage.getItem(driveAutoPreferenceKey) !== 'true') return;
  const token = storedDriveSession(driveClient.value.trim() || farmartDriveClientId);
  if (!token) {
    driveStatus.textContent = 'Backup aguardando nova autorização.';
    return;
  }
  startAutomaticBackup(token);
  updateBackupHeaderButton();
}
resumeStoredAutomaticBackup();


