const syncKind = 'registro-entregas-alteracoes-v1';
const syncButton = document.getElementById('driveSync');
const syncStatus = document.getElementById('driveSyncStatus');
const deliveryFields = ['createdAt','address','deliveryValue','payments','driverId','departure','arrival','note','city'];
const syncFiles = new Map();
let syncSession;
let syncRunning = false;
const sameValue = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const deliveryKey = (user,id) => user+':'+id;

function syncSnapshot() {
  return buildDriveBackup().profiles.map(({cityUser,city,drivers,deliveries}) => ({
    cityUser,city,drivers,deliveries
  }));
}

function deliveryChanges(before, after) {
  const previous = new Map((before || []).flatMap(profile => profile.deliveries.map(
    delivery => [deliveryKey(profile.cityUser,delivery.id),delivery]
  )));
  const changes = [];
  for (const profile of after) {
    const {cityUser:user,city,drivers,deliveries} = profile;
    for (const delivery of deliveries) {
      const key = deliveryKey(user,delivery.id);
      const former = previous.get(key);
      previous.delete(key);
      const fields = Object.fromEntries(deliveryFields.filter(field =>
        !former || !sameValue(former[field],delivery[field])
      ).map(field => [field, delivery[field] ?? null]));
      if (Object.keys(fields).length) {
        changes.push({user,city,id:delivery.id,seed:!before,fields,
          driver:drivers.find(driver => driver.id === delivery.driverId)});
      }
    }
  }
  if (before) {
    for (const [key,delivery] of previous) {
      changes.push({user:key.slice(0,key.indexOf(':')),id:delivery.id,remove:true});
    }
  }
  return changes;
}

function mergeDeliveryChanges(batches) {
  const records = new Map();
  const deleted = new Set();
  for (const {changes} of batches) {
    for (const change of changes) {
      const {user,id,city,fields,driver} = change;
      if (typeof user !== 'string' || !/^[a-z0-9_-]+$/.test(user) || typeof id !== 'string') continue;
      const key = deliveryKey(user,id);
      if (change.remove) {
        deleted.add(key);
        records.delete(key);
      } else if (!deleted.has(key) && !(change.seed && records.has(key))) {
        const previous = records.get(key);
        const allowedFields = Object.fromEntries(deliveryFields.filter(field => Object.hasOwn(fields || {},field))
          .map(field => [field,fields[field]]));
        records.set(key,{user,city:city || previous?.city,
          delivery:{...previous?.delivery,...allowedFields,id},
          drivers:[...previous?.drivers || [],...(driver ? [driver] : [])]});
      }
    }
  }
  return records;
}

async function uploadDeliveryChanges(token, pending) {
  const boundary = 'entrega_sync_'+crypto.randomUUID();
  const metadata = {id:pending.id,name:'alteracoes-entregas.json',parents:['appDataFolder'],
    mimeType:'application/json',appProperties:{kind:syncKind}};
  const body = '--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(metadata)+
    '\r\n--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify({changes:pending.changes})+'\r\n--'+boundary+'--\r\n';
  let file;
  try {
    file = await driveFetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,createdTime',token,{
      method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body
    });
  } catch (error) {
    if (error.status !== 409) throw error;
    file = await driveFetch(driveRoot+'/files/'+encodeURIComponent(pending.id)+'?fields=id,createdTime',token);
  }
  syncFiles.set(file.id,{...file,changes:pending.changes});
}

async function readDeliveryChanges(token) {
  const query = new URLSearchParams({
    spaces:'appDataFolder',pageSize:'1000',fields:'nextPageToken,files(id,createdTime)',
    q:"trashed = false and appProperties has { key='kind' and value='"+syncKind+"' }"
  });
  do {
    const result = await driveFetch(driveRoot+'/files?'+query,token);
    for (const file of result.files || []) {
      if (syncFiles.has(file.id)) continue;
      const data = await driveFetch(driveRoot+'/files/'+encodeURIComponent(file.id)+'?alt=media',token);
      if (!Array.isArray(data.changes)) throw new Error('O Drive retornou um lote de alterações inválido.');
      syncFiles.set(file.id,{...file,changes:data.changes});
    }
    if (!result.nextPageToken) break;
    query.set('pageToken',result.nextPageToken);
  } while (true);
  return [...syncFiles.values()].sort((a,b) => a.createdTime.localeCompare(b.createdTime) || a.id.localeCompare(b.id));
}

function applyDeliveryRecords(records, current) {
  const profiles = new Map(current.map(profile => [profile.cityUser,{...profile,deliveries:[],drivers:profile.drivers.slice()}]));
  const cutoff = Date.now()-90*864e5;
  for (const {user,city,delivery,drivers} of records.values()) {
    if (!(Date.parse(delivery.createdAt) >= cutoff) || !Array.isArray(delivery.payments)) continue;
    if (!profiles.has(user)) profiles.set(user,{cityUser:user,city:city || user,drivers:[],deliveries:[]});
    const profile = profiles.get(user);
    profile.deliveries.push(delivery);
    for (const driver of drivers) if (driver && !profile.drivers.some(other => other.id === driver.id)) profile.drivers.push(driver);
  }
  return [...profiles.values()].map(profile => ({
    ...profile,deliveries:profile.deliveries.sort((a,b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
  }));
}

function publishSyncedProfiles(profiles, current) {
  if (sameValue(profiles,current)) return;
  const index = new Map(profileList().map(profile => [profile.user,profile]));
  for (const {cityUser,city,drivers,deliveries} of profiles) {
    localStorage.setItem(STORE+':'+cityUser, JSON.stringify({...loadState(cityUser),city,drivers,deliveries}));
    index.set(cityUser,{user:cityUser,city});
  }
  localStorage.setItem(STORE+':profiles',JSON.stringify([...index.values()]));
  state = loadState(state.cityUser);
  rememberLocalDeliveries();
  render();
  if (!loginScreen.hidden) renderLogin();
}

async function syncDeliveries() {
  if (!syncSession || syncRunning || !navigator.onLine) return;
  if (Date.now() >= syncSession.expiresAt) {
    pauseDeliverySync(syncSession);
    return;
  }
  const session = syncSession;
  const {key,value:token} = session;
  syncRunning = true;
  try {
    const checkpoint = JSON.parse(localStorage.getItem(key) || '{}');
    const snapshot = syncSnapshot();
    let pending = checkpoint.pending;
    const changes = deliveryChanges(checkpoint.baseline,snapshot);
    if (!pending && changes.length) {
      const {ids} = await driveFetch(driveRoot+'/files/generateIds?count=1&space=appDataFolder',token);
      pending = {id:ids[0],changes,snapshot};
      localStorage.setItem(key,JSON.stringify({...checkpoint,pending}));
    }
    if (pending) await uploadDeliveryChanges(token,pending);
    const batches = await readDeliveryChanges(token);
    if (syncSession !== session) return;
    const latest = syncSnapshot();
    const unposted = deliveryChanges(pending?.snapshot || snapshot,latest);
    const baseline = applyDeliveryRecords(mergeDeliveryChanges(batches),latest);
    const merged = unposted.length
      ? applyDeliveryRecords(mergeDeliveryChanges([...batches,{changes:unposted}]),latest)
      : baseline;
    const activeEditor = document.activeElement?.matches('#deliveryRows input, #deliveryRows select, #deliveryRows textarea, .suggestion-number-input');
    if (activeEditor) {
      syncStatus.textContent = 'Aguardando o fim da edição para atualizar a tela.';
      return;
    }
    publishSyncedProfiles(merged,latest);
    localStorage.setItem(key,JSON.stringify({baseline}));
    syncStatus.textContent = 'Entregas sincronizadas às '+new Date().toLocaleTimeString('pt-BR')+'.';
  } catch (error) {
    if (error.status === 401 || error.status === 403) pauseDeliverySync(session);
    else syncStatus.textContent = 'Sincronização indisponível. O app tentará novamente.';
  } finally {
    syncRunning = false;
  }
}

function pauseDeliverySync(session) {
  forgetDriveToken(session);
  if (syncSession !== session) return;
  syncSession = undefined;
  syncButton.textContent = 'Reconectar sincronização de entregas';
  syncStatus.textContent = 'Sincronização pausada. Reconecte sua conta Google para continuar.';
}

function stopDeliverySync(message) {
  syncSession = undefined;
  syncButton.textContent = 'Ativar sincronização de entregas';
  syncStatus.textContent = message;
}

async function startDeliverySync(token) {
  const result = await driveFetch(driveRoot+'/about?fields=user(permissionId)',token.value);
  const account = result.user?.permissionId;
  if (!account) throw new Error('Não foi possível identificar a conta Google usada na sincronização.');
  syncFiles.clear();
  syncSession = {...token,key:'entrega-sync:'+account};
  syncButton.textContent = 'Desativar sincronização de entregas';
  await syncDeliveries();
  return Boolean(syncSession);
}

syncButton.onclick = () => {
  if (syncSession) {
    stopDeliverySync('Sincronização desativada neste navegador.');
    return;
  }
  runDriveOperation(async token => {
    if (driveAdmin.open) await startDeliverySync(token);
  });
};

setInterval(syncDeliveries,30_000);
window.addEventListener('online',syncDeliveries);



const syncHeaderButton = document.getElementById('syncHeaderButton');
function updateSyncHeaderButton() {
  if (!syncHeaderButton) return;
  const active = Boolean(syncSession);
  syncHeaderButton.classList.toggle('cloud-action-on',active);
  syncHeaderButton.classList.toggle('cloud-action-off',!active);
  syncHeaderButton.setAttribute('aria-pressed',String(active));
  syncHeaderButton.title = active ? 'Sincronização entre navegadores ativa. Clique para desativar.' : 'Sincronização desativada. Clique para ativar.';
}
syncHeaderButton?.addEventListener('click',() => {
  if (syncSession) {
    stopDeliverySync('Sincronização desativada neste navegador.');
    updateSyncHeaderButton();
    return;
  }
  syncHeaderButton.disabled = true;
  void runDriveOperation(async token => {
    await startDeliverySync(token);
    updateSyncHeaderButton();
  },syncStatus).finally(() => { syncHeaderButton.disabled = false; updateSyncHeaderButton(); });
});
setInterval(updateSyncHeaderButton,1000);
updateSyncHeaderButton();
