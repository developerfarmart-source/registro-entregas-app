const syncApi = 'https://registro-entregas-sync.registros-farmart.workers.dev';
const syncPreferenceKey = 'entrega-cloudflare-sync';
const syncButton = document.getElementById('driveSync');
const syncStatus = document.getElementById('driveSyncStatus');
const driverRegistryPrefix = '__driver_registry__';
const driverRegistryMigrationKey = 'entrega-driver-registry-migrated-v1';
const distanceConfigRecordId = '__city_distance_config__';
const deliveryFields = ['createdAt','address','addressPoint','deliveryValue','payments','driverId','departure','arrival','note','city'];
const syncFiles = new Map();
let syncCursor = 0;

let syncSession;
let syncResumeAttempted = false;
let syncRunning = false;let syncRenewing = false;
const deliveryCloudDelay = 30_000;
const deliveryCloudMaxDelay = 120_000;
const deliveryCloudPendingKey = 'entrega-cloud-update-pending-v1';
let deliveryCloudPending;
let deliveryCloudTimer;
let deliveryCloudRunning = false;

// Canal passivo de notificações: não consulta a nuvem enquanto não há eventos.
let deliveryEventSocket, deliveryEventConnecting, deliveryEventRetryTimer, deliveryRemoteTimer;
let deliveryEventRetryDelay = 1500, deliveryRemoteRetryDelay = 1500;
let deliveryRemoteForce = false, deliveryRemoteSeq = 0;
function deliveryEditorActive() {
  return Boolean(document.activeElement?.matches('#deliveryRows input, #deliveryRows select, #deliveryRows textarea, .suggestion-number-input, #distanceConfig input'));
}
function deliveryEventsConnected() {
  return deliveryEventSocket?.readyState === WebSocket.OPEN && navigator.onLine;
}
function stopDeliveryEvents() {
  clearTimeout(deliveryEventRetryTimer);
  clearTimeout(deliveryRemoteTimer);
  deliveryEventRetryTimer = deliveryRemoteTimer = undefined;
  deliveryEventConnecting = undefined;
  const ws = deliveryEventSocket;
  deliveryEventSocket = undefined;
  if (ws) { try { ws.close(); } catch {} }
  deliveryEventRetryDelay = deliveryRemoteRetryDelay = 1500;
  deliveryRemoteForce = false;
  deliveryRemoteSeq = 0;
}
function reconnectDeliveryEvents(session) {
  if (!session || syncSession !== session || !navigator.onLine || deliveryEventRetryTimer) return;
  const delay = deliveryEventRetryDelay;
  deliveryEventRetryDelay = Math.min(delay * 2, 300_000);
  deliveryEventRetryTimer = setTimeout(() => {
    deliveryEventRetryTimer = undefined;
    void connectDeliveryEvents();
  }, delay + Math.floor(Math.random() * 500));
}
async function connectDeliveryEvents() {
  if (!syncSession || !navigator.onLine || deliveryEventSocket || deliveryEventConnecting) return;
  const session = syncSession;
  if (Date.now() >= session.expiresAt) { await renewDeliverySync(session); return; }
  deliveryEventConnecting = session;
  try {
    const data = await syncFetch('/api/notify-ticket',session.value,{method:'POST'});
    if (syncSession !== session || deliveryEventConnecting !== session || !navigator.onLine) return;
    if (!/^[a-f0-9]{64}$/i.test(data.ticket || '')) throw new Error('Ticket de conexão inválido.');
    const ws = new WebSocket(syncApi.replace(/^https:/,'wss:')+'/events',['delivery-sync-v1','ticket.'+data.ticket]);
    deliveryEventSocket = ws;
    ws.onopen = () => {
      if (deliveryEventSocket !== ws || syncSession !== session) return;
      deliveryEventRetryDelay = 1500;
      syncStatus.textContent = 'Canal de sincronização conectado. Recebendo atualizações.';
      updateSyncHeaderButton();
      requestRemoteDeliveryUpdate(0,true);
    };
    ws.onmessage = event => {
      if (deliveryEventSocket !== ws || syncSession !== session) return;
      try {
        const {seq} = JSON.parse(event.data);
        if (Number.isSafeInteger(seq) && seq > 0) requestRemoteDeliveryUpdate(seq);
      } catch {}
    };
    ws.onerror = () => { try { ws.close(); } catch {} };
    ws.onclose = () => {
      if (deliveryEventSocket !== ws) return;
      deliveryEventSocket = undefined;
      if (syncSession === session) {
        syncStatus.textContent = 'Canal de sincronização desconectado. Reconectando quando possível.';
        updateSyncHeaderButton();
        reconnectDeliveryEvents(session);
      }
    };
  } catch (error) {
    if (syncSession === session && deliveryEventConnecting === session) {
      if (error.status === 401 || error.status === 403) pauseDeliverySync(session);
      else { syncStatus.textContent = 'Canal de sincronização indisponível. Reconectando.'; reconnectDeliveryEvents(session); }
    }
  } finally {
    if (deliveryEventConnecting === session) deliveryEventConnecting = undefined;
  }
}
function armRemoteDeliveryUpdate(delay = 150) {
  if (deliveryRemoteTimer || !syncSession || !navigator.onLine ||
      (!deliveryRemoteForce && deliveryRemoteSeq <= syncCursor)) return;
  deliveryRemoteTimer = setTimeout(() => {
    deliveryRemoteTimer = undefined;
    void receiveRemoteDeliveryUpdate();
  },delay);
}
function requestRemoteDeliveryUpdate(seq,force = false) {
  if (!syncSession) return;
  deliveryRemoteSeq = Math.max(deliveryRemoteSeq,seq);
  deliveryRemoteForce ||= force;
  armRemoteDeliveryUpdate();
}
async function receiveRemoteDeliveryUpdate() {
  if (!syncSession || !navigator.onLine || (!deliveryRemoteForce && deliveryRemoteSeq <= syncCursor)) return;
  // Espera apenas localmente; evita disputar edição ou envio agrupado.
  if (syncRunning || deliveryCloudRunning || deliveryCloudPending || deliveryEditorActive()) {
    armRemoteDeliveryUpdate(750);
    return;
  }
  const session = syncSession, {key,value:token} = session;
  if (Date.now() >= session.expiresAt) { await renewDeliverySync(session); return; }
  syncRunning = true;
  deliveryRemoteForce = false;
  let nextDelay = 150;
  try {
    const checkpoint = JSON.parse(localStorage.getItem(key) || '{}');
    const batches = await readDeliveryChanges(token,session);
    if (syncSession !== session) return;
    if (deliveryEditorActive() || deliveryCloudPending || deliveryCloudRunning) {
      deliveryRemoteForce = true;
      nextDelay = 750;
      return;
    }
    const latest = syncSnapshot(), pending = checkpoint.pending;
    // Mescla dados recebidos sem reenviar alterações ou desconsiderar rascunhos locais.
    const baseline = applyDeliveryRecords(mergeDeliveryChanges(batches),latest);
    const unsent = deliveryChanges(pending?.snapshot || checkpoint.baseline,latest);
    const keepPending = pending && !syncFiles.has(pending.id);
    const optimistic = keepPending ? [...batches,{changes:pending.changes}] : batches;
    const merged = applyDeliveryRecords(mergeDeliveryChanges([...optimistic,{changes:unsent}]),latest);
    const rebasedPending = keepPending ? {...pending,snapshot:applyDeliveryRecords(mergeDeliveryChanges(optimistic),latest)} : undefined;
    publishSyncedProfiles(merged,latest);
    localStorage.setItem(key,JSON.stringify({baseline,...(rebasedPending?{pending:rebasedPending}:{})}));
    deliveryRemoteRetryDelay = 1500;
    syncStatus.textContent = 'Entregas sincronizadas às '+new Date().toLocaleTimeString('pt-BR')+'.';
  } catch (error) {
    if (syncSession !== session) return;
    if (error.status === 401 || error.status === 403) pauseDeliverySync(session);
    else {
      deliveryRemoteForce = true;
      syncStatus.textContent = 'Falha ao receber atualizações. Tentando novamente.';
      nextDelay = deliveryRemoteRetryDelay;
      deliveryRemoteRetryDelay = Math.min(nextDelay * 2,300_000);
    }
  } finally {
    syncRunning = false;
    armRemoteDeliveryUpdate(nextDelay);
  }
}

const sameValue = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const deliveryKey = (user,id) => user+':'+id;

function syncSnapshot() {
  return buildDriveBackup().profiles.map(({cityUser,city,drivers,deliveries,distanceConfig}) => ({
    cityUser,city,drivers,deliveries:deliveries.map(delivery=>({...delivery,addressPoint:deliveryMapPoint(delivery)||null})),distanceConfig:normalizedDistanceConfig(distanceConfig)
  }));
}

function isDriverRegistryChange(change) {
  return typeof change?.id === 'string' && change.id.startsWith(driverRegistryPrefix);
}
function driverRegistryChanges(before, after, seedAll = false) {
  const previous = new Map((before || []).map(p => [p.cityUser, p]));
  const changes = [];
  for (const {cityUser:user,city,drivers} of after) {
    const old = new Map((previous.get(user)?.drivers || []).map(d => [d.id,d]));
    for (const driver of drivers) {
      if (seedAll || !sameValue(old.get(driver.id),driver)) {
        changes.push({user,city,id:driverRegistryPrefix+driver.id,
          seed:seedAll || !before,fields:{driverId:driver.id},driver});
      }
      old.delete(driver.id);
    }
    // Ausência em um perfil novo/incompleto não é exclusão.
    if (!seedAll && previous.has(user)) {
      for (const id of old.keys()) changes.push({user,city,id:driverRegistryPrefix+id,remove:true});
    }
  }
  return changes;
}
function deliveryChanges(before, after, seedDrivers = false) {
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
        !former || !sameValue(former[field]??null,delivery[field]??null)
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
  const priorProfiles=new Map((before||[]).map(profile=>[profile.cityUser,profile]));
  const settingsChanges=after.flatMap(profile=>{
    const config=normalizedDistanceConfig(profile.distanceConfig);
    if(!config||sameValue(config,normalizedDistanceConfig(priorProfiles.get(profile.cityUser)?.distanceConfig)))return [];
    return [{user:profile.cityUser,city:profile.city,id:distanceConfigRecordId,seed:!before,fields:{distanceConfig:config}}];
  });
  return [...changes,...driverRegistryChanges(before,after,seedDrivers),...settingsChanges];
}

function mergeDeliveryChanges(batches) {
  const records = new Map();
  const deleted = new Set();
  const registry = new Map();
  records.driverRegistry = registry;
  records.distanceConfigs = new Map();
  for (const {changes} of batches) {
    for (const change of changes) {
      const {user,id,city,fields,driver} = change;
      if (typeof user !== 'string' || !/^[a-z0-9_-]+$/.test(user) || typeof id !== 'string') continue;
      const key = deliveryKey(user,id);
      if(id===distanceConfigRecordId){
        const config=normalizedDistanceConfig(fields?.distanceConfig);
        if(config&&!(change.seed&&records.distanceConfigs.has(user)))records.distanceConfigs.set(user,{city,config});
        continue;
      }
      if (isDriverRegistryChange(change)) {
        const driverId = id.slice(driverRegistryPrefix.length);
        if (!driverId) continue;
        const prior = registry.get(key);
        if (change.remove) registry.set(key,{user,city,driverId,remove:true});
        else if (!prior?.remove && !(change.seed && prior) &&
                 driver?.id === driverId && typeof driver.name === 'string') {
          registry.set(key,{user,city,driverId,driver});
        }
        continue;
      }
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

async function syncFetch(path, token, options = {}) {
  let response;
  try {
    response = await fetch(syncApi+path, {
      ...options,
      headers: {
        Authorization: 'Bearer '+token,
        ...(options.body ? {'Content-Type':'application/json'} : {}),
        ...options.headers
      },
      cache: 'no-store'
    });
  } catch {
    throw new Error('O serviço de sincronização está indisponível.');
  }
  let data;
  try { data = await response.json(); }
  catch { data = {}; }
  if (!response.ok) {
    const error = new Error(data.error || 'Falha ao sincronizar entregas.');
    error.status = response.status;
    throw error;
  }
  return data;
}

async function uploadDeliveryChanges(token, pending) {
  const batch = await syncFetch('/changes',token,{
    method:'POST',
    body:JSON.stringify({id:pending.id,changes:pending.changes})
  });
  syncFiles.set(batch.id,{...batch,changes:pending.changes});
}

async function readDeliveryChanges(token, session) {
  // O cursor representa somente lotes já recebidos em ordem do servidor.
  // Não avance ao enviar um lote: outros navegadores podem ter inserido lotes anteriores.
  for (;;) {
    const result = await syncFetch('/changes?after='+encodeURIComponent(syncCursor),token);
    if (syncSession !== session) return [];
    if (!Array.isArray(result.files)) throw new Error('O serviço retornou uma lista de lotes inválida.');
    if (result.incremental !== true) {
      // Compatibilidade com uma versão anterior do Worker.
      for (const file of result.files) {
        if (syncFiles.has(file.id)) continue;
        const batch = await syncFetch('/changes/'+encodeURIComponent(file.id),token);
        if (syncSession !== session) return [];
        if (!Array.isArray(batch.changes)) throw new Error('O serviço retornou um lote de alterações inválido.');
        syncFiles.set(file.id,batch);
      }
      break;
    }
    let nextCursor = syncCursor;
    for (const batch of result.files) {
      if (!Number.isSafeInteger(batch.seq) || batch.seq <= nextCursor ||
          typeof batch.id !== 'string' || !Array.isArray(batch.changes)) {
        throw new Error('O serviço retornou um lote incremental inválido.');
      }
      nextCursor = batch.seq;
    }
    if (result.hasMore && nextCursor === syncCursor) throw new Error('O cursor de sincronização não avançou.');
    for (const batch of result.files) syncFiles.set(batch.id,batch);
    syncCursor = nextCursor;
    if (!result.hasMore) break;
  }
  return [...syncFiles.values()].sort((a,b) =>
    (a.seq || 0)-(b.seq || 0) || a.createdTime.localeCompare(b.createdTime) || a.id.localeCompare(b.id)
  );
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
  // O cadastro explícito tem precedência sobre metadados de entregas antigas.
  for (const entry of records.driverRegistry?.values() || []) {
    const {user,city,driverId,driver,remove} = entry;
    if (!profiles.has(user)) {
      if (remove) continue;
      profiles.set(user,{cityUser:user,city:city || user,drivers:[],deliveries:[]});
    }
    const profile = profiles.get(user);
    const index = profile.drivers.findIndex(d => d.id === driverId);
    if (remove) {
      if (index >= 0) profile.drivers.splice(index,1);
    } else if (index >= 0) profile.drivers[index] = driver;
    else profile.drivers.push(driver);
  }
  for(const [user,{city,config}] of records.distanceConfigs||[]){
    if(!profiles.has(user))profiles.set(user,{cityUser:user,city:city||user,drivers:[],deliveries:[]});
    profiles.get(user).distanceConfig=config;
  }
  return [...profiles.values()].map(profile => ({
    ...profile,deliveries:profile.deliveries.sort((a,b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
  }));
}

function publishSyncedProfiles(profiles, current) {
  if (sameValue(profiles,current)) return;
  const index = new Map(profileList().map(profile => [profile.user,profile]));
  for (const {cityUser,city,drivers,deliveries,distanceConfig} of profiles) {
    localStorage.setItem(STORE+':'+cityUser, JSON.stringify({...loadState(cityUser),city,drivers,deliveries,distanceConfig:normalizedDistanceConfig(distanceConfig)}));
    index.set(cityUser,{user:cityUser,city});
  }
  localStorage.setItem(STORE+':profiles',JSON.stringify([...index.values()]));
  state = loadState(state.cityUser);
  rememberLocalDeliveries();
  render();
  if (!loginScreen.hidden) renderLogin();
}

async function renewDeliverySync(session) {
  if (syncRenewing || syncSession !== session) return;
  syncRenewing = true;
  try {
    const token = await requestDriveToken(session.clientId,'sync');
    if (syncSession !== session) return;
    stopDeliveryEvents();
    syncSession = {...token,key:session.key};
    void connectDeliveryEvents();
    syncButton.textContent = 'Desativar sincronização de entregas';
    await syncDeliveries();
  } catch {
    pauseDeliverySync(session);
  } finally {
    syncRenewing = false;
  }
}

async function syncDeliveries() {
  if (!syncSession || syncRunning || !navigator.onLine) return;
  if (Date.now() >= syncSession.expiresAt) {
    await renewDeliverySync(syncSession);
    return;
  }
  const session = syncSession;
  const {key,value:token} = session;
  syncRunning = true;
  try {
    const checkpoint = JSON.parse(localStorage.getItem(key) || '{}');
    const snapshot = syncSnapshot();
    let pending = checkpoint.pending;
    const seedDrivers = localStorage.getItem(driverRegistryMigrationKey) !== 'true';
    const changes = deliveryChanges(checkpoint.baseline,snapshot,seedDrivers);
    if (!pending && changes.length) {
      pending = {id:crypto.randomUUID(),changes,snapshot};
      localStorage.setItem(key,JSON.stringify({...checkpoint,pending}));
    }
    if (pending) {
      await uploadDeliveryChanges(token,pending);
      // Se havia um lote pendente, envie também as alterações já salvas antes deste evento.
      const additional = deliveryChanges(pending.snapshot,snapshot,seedDrivers && !pending.changes.some(isDriverRegistryChange));
      if (additional.length) {
        pending = {id:crypto.randomUUID(),changes:additional,snapshot};
        localStorage.setItem(key,JSON.stringify({...checkpoint,pending}));
        await uploadDeliveryChanges(token,pending);
      }
    }
    const batches = await readDeliveryChanges(token,session);
    if (syncSession !== session) return;
    const latest = syncSnapshot();
    const unposted = deliveryChanges(pending?.snapshot || snapshot,latest);
    const baseline = applyDeliveryRecords(mergeDeliveryChanges(batches),latest);
    const merged = unposted.length
      ? applyDeliveryRecords(mergeDeliveryChanges([...batches,{changes:unposted}]),latest)
      : baseline;
    const activeEditor = document.activeElement?.matches('#deliveryRows input, #deliveryRows select, #deliveryRows textarea, .suggestion-number-input, #distanceConfig input');
    if (activeEditor) {
      syncStatus.textContent = 'Aguardando o fim da edição para atualizar a tela.';
      return;
    }
    publishSyncedProfiles(merged,latest);
    localStorage.setItem(key,JSON.stringify({baseline}));
    localStorage.setItem(driverRegistryMigrationKey,'true');
    syncStatus.textContent = 'Entregas sincronizadas às '+new Date().toLocaleTimeString('pt-BR')+'.';
  } catch (error) {
    if (error.status === 401 || error.status === 403) pauseDeliverySync(session);
    else syncStatus.textContent = 'Falha na sincronização: '+(error.message || 'tentará na próxima ação ou reconexão.');
  } finally {
    syncRunning = false;
    armRemoteDeliveryUpdate();
  }
}

function pauseDeliverySync(session) { syncResumeAttempted = true;
  forgetDriveToken(session);
  if (syncSession !== session) return;
  syncSession = undefined;
  stopDeliveryEvents();
  syncButton.textContent = 'Reconectar sincronização de entregas';
  syncStatus.textContent = 'Sincronização pausada. Acesse novamente para continuar.';
}

function stopDeliverySync(message) {
  localStorage.setItem(syncPreferenceKey,JSON.stringify({enabled:false}));
  syncSession = undefined;
  stopDeliveryEvents();
  syncButton.textContent = 'Ativar sincronização de entregas';
  syncStatus.textContent = message;
}

async function startDeliverySync(token) {
  stopDeliveryEvents();
  syncFiles.clear();
  syncCursor = 0;
  syncSession = {...token,key:'entrega-sync:shared-app'};
  localStorage.setItem(syncPreferenceKey,JSON.stringify({enabled:true,clientId:token.clientId}));
  syncButton.textContent = 'Desativar sincronização de entregas';
  syncStatus.textContent = 'Sincronização ativa: agrupa alterações de entregas e entregadores após 30 segundos (máximo 2 minutos) e envia ao reconectar à internet.';
  // Envia cadastros existentes uma única vez, sem depender de uma entrega.
  try {
    const checkpoint = JSON.parse(localStorage.getItem(syncSession.key) || '{}');
    if (localStorage.getItem(driverRegistryMigrationKey) !== 'true' ||
        driverRegistryChanges(checkpoint.baseline,syncSnapshot()).length ||
        checkpoint.pending?.changes?.some(isDriverRegistryChange)) requestDeliveryCloudUpdate();
  } catch { requestDeliveryCloudUpdate(); }
  void connectDeliveryEvents();
  return Boolean(syncSession);
}

function resumeStoredDeliverySync() {
  if (syncSession || syncResumeAttempted) return;
  let preference, activeSession;
  try {
    preference = JSON.parse(localStorage.getItem(syncPreferenceKey) || 'null');
    activeSession = JSON.parse(localStorage.getItem(ACTIVE_SESSION_KEY) || 'null');
  } catch { return; }
  if (!preference?.enabled || !preference.clientId || !['city','admin'].includes(activeSession?.type)) return;
  syncResumeAttempted = true;
  const token = storedDriveSession(preference.clientId);
  if (!token) {
    syncButton.textContent = 'Reconectar sincronização de entregas';
    syncStatus.textContent = 'A sessão compartilhada expirou. Clique para entrar novamente.';
    return;
  }
  void startDeliverySync(token);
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

// Agrupa operações concluídas após 30s de pausa, com espera máxima de 2min.
function clearDeliveryCloudTimer() {
  clearTimeout(deliveryCloudTimer);
  deliveryCloudTimer = undefined;
}
function rememberDeliveryCloudPending() {
  localStorage.setItem(deliveryCloudPendingKey,JSON.stringify(deliveryCloudPending));
}
function armDeliveryCloudTimer() {
  clearDeliveryCloudTimer();
  if (!deliveryCloudPending || deliveryCloudRunning || !navigator.onLine) return;
  const delay = deliveryCloudPending.due - Date.now();
  if (delay <= 0) {
    void flushDeliveryCloudUpdates();
  } else {
    deliveryCloudTimer = setTimeout(() => {
      deliveryCloudTimer = undefined;
      void flushDeliveryCloudUpdates();
    },delay);
  }
}
async function flushDeliveryCloudUpdates() {
  if (deliveryCloudRunning || !deliveryCloudPending || !navigator.onLine) return;
  if (deliveryCloudPending.due > Date.now()) { armDeliveryCloudTimer(); return; }
  if (syncRunning) {
    clearDeliveryCloudTimer();
    deliveryCloudTimer = setTimeout(() => { deliveryCloudTimer = undefined; void flushDeliveryCloudUpdates(); },300);
    return;
  }
  clearDeliveryCloudTimer();
  const batch = deliveryCloudPending;
  const marker = JSON.stringify(batch);
  deliveryCloudPending = undefined;
  deliveryCloudRunning = true;
  try {
    resumeStoredDeliverySync();
    resumeStoredAutomaticBackup();
    // Primeiro incorpora alterações de outros navegadores; depois salva o backup.
    if (syncSession) await syncDeliveries();
    if (autoToken) await runAutomaticBackup();
  } finally {
    deliveryCloudRunning = false;
    // Não apaga uma ação nova registrada durante o envio.
    if (!deliveryCloudPending && localStorage.getItem(deliveryCloudPendingKey) === marker) {
      localStorage.removeItem(deliveryCloudPendingKey);
    }
    armDeliveryCloudTimer();
    armRemoteDeliveryUpdate();
  }
}
function requestDeliveryCloudUpdate() {
  const now = Date.now();
  const first = deliveryCloudPending?.first ?? now;
  const overdue = deliveryCloudPending?.due <= now ? deliveryCloudPending.due : Infinity;
  deliveryCloudPending = {first,due:Math.min(now + deliveryCloudDelay,first + deliveryCloudMaxDelay,overdue)};
  rememberDeliveryCloudPending();
  armDeliveryCloudTimer();
}
function reconnectDeliveryCloud() {
  const now = Date.now();
  deliveryCloudPending = {first:deliveryCloudPending?.first ?? now,due:now};
  rememberDeliveryCloudPending();
  armDeliveryCloudTimer();
}
function resumePendingDeliveryCloudUpdate() {
  // Retoma uma ação já registrada mesmo se o app foi fechado antes de enviar.
  try {
    const pending = JSON.parse(localStorage.getItem(deliveryCloudPendingKey) || 'null');
    if (pending && Number.isFinite(pending.first) && Number.isFinite(pending.due)) {
      deliveryCloudPending = pending;
      armDeliveryCloudTimer();
    }
  } catch {}
}
window.addEventListener('delivery-cloud-update',requestDeliveryCloudUpdate);
window.addEventListener('online',() => { reconnectDeliveryCloud(); void connectDeliveryEvents(); });
window.addEventListener('offline',() => { clearDeliveryCloudTimer(); stopDeliveryEvents(); updateSyncHeaderButton(); });
const syncHeaderButton = document.getElementById('syncHeaderButton');
function updateSyncHeaderButton() {
  if (!syncHeaderButton) return;
  const active = Boolean(syncSession);
  const connected = active && deliveryEventsConnected();
  syncHeaderButton.classList.toggle('cloud-action-on',connected);
  syncHeaderButton.classList.toggle('cloud-action-off',!connected);
  syncHeaderButton.setAttribute('aria-pressed',String(active));
  syncHeaderButton.title = connected ? 'Sincronização entre navegadores conectada. Clique para desativar.' : active ? 'Sincronização ativada; canal aguardando conexão. Clique para desativar.' : 'Sincronização desativada. Clique para ativar.';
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
  },syncStatus,'sync').finally(() => { syncHeaderButton.disabled = false; updateSyncHeaderButton(); });
});
setInterval(updateSyncHeaderButton,1000);
resumeStoredDeliverySync();
resumePendingDeliveryCloudUpdate();
updateSyncHeaderButton();





