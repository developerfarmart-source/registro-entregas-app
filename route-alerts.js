// Lembretes locais de saídas e possíveis chegadas esquecidas.
(() => {
  'use strict';
  const GROUP_MS = 60_000, GRACE_MS = 30_000, DEPARTURE_MS = 60_000, SNOOZE_MS = 120_000;
  const ASSIGNMENT_PREFIX = 'entrega-driver-assigned-v1:';
  const assignmentMemory = new Map();
  const assignmentKey = cityUser => ASSIGNMENT_PREFIX + cityUser;

  function readAssignments(cityUser) {
    if (assignmentMemory.has(cityUser)) return assignmentMemory.get(cityUser);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(assignmentKey(cityUser)) || '{}'); } catch {}
    const assignments = new Map(Object.entries(saved && typeof saved === 'object' ? saved : {}));
    assignmentMemory.set(cityUser, assignments);
    return assignments;
  }

  function rememberAssignment({cityUser,id,driverId,assignedAt}) {
    if (!cityUser || !id || !Number.isFinite(assignedAt)) return;
    const assignments = readAssignments(cityUser);
    if (driverId) assignments.set(id,{driverId,assignedAt});
    else assignments.delete(id);
    // A retenção acompanha a dos registros de entrega (90 dias).
    for (const [key,value] of assignments) {
      if (!Number.isFinite(value?.assignedAt) || assignedAt - value.assignedAt > 90*864e5) assignments.delete(key);
    }
    try { localStorage.setItem(assignmentKey(cityUser), JSON.stringify(Object.fromEntries(assignments))); } catch {}
  }

  function pendingDepartures(deliveries, assignments) {
    const pending = [];
    for (const d of deliveries) {
      const assigned = assignments.get(d.id);
      if (!d.driverId || d.departure || d.arrival || assigned?.driverId !== d.driverId ||
          !Number.isFinite(assigned.assignedAt)) continue;
      pending.push({d,assignedAt:assigned.assignedAt});
    }
    return pending.sort((a,b) => a.assignedAt - b.assignedAt);
  }

  function partialRoutes(deliveries) {
    const drivers = new Map();
    for (const d of deliveries) {
      const departure = Date.parse(d.departure);
      const arrival = d.arrival ? Date.parse(d.arrival) : null;
      if (!d.driverId || !Number.isFinite(departure) ||
          (d.arrival && (!Number.isFinite(arrival) || arrival < departure))) continue;
      if (!drivers.has(d.driverId)) drivers.set(d.driverId, []);
      drivers.get(d.driverId).push({d, departure, arrival});
    }
    const partial = [];
    for (const [driverId, entries] of drivers) {
      entries.sort((a,b) => a.departure - b.departure || String(a.d.id).localeCompare(String(b.d.id)));
      let group;
      const finish = () => {
        if (group?.done && group.pending.length) partial.push(group);
      };
      for (const entry of entries) {
        // A janela é medida da primeira saída, sem encadear rotas diferentes.
        if (!group || entry.departure - group.departure > GROUP_MS ||
            entry.departure >= group.firstArrival) {
          finish();
          group = {driverId, departure:entry.departure, firstArrival:Infinity,
            latestArrival:0, done:0, pending:[]};
        }
        if (entry.arrival !== null) {
          group.done++;
          group.firstArrival = Math.min(group.firstArrival, entry.arrival);
          group.latestArrival = Math.max(group.latestArrival, entry.arrival);
        } else group.pending.push(entry.d);
      }
      finish();
    }
    return partial.sort((a,b) => b.latestArrival - a.latestArrival);
  }

  const workspace = $('#appWorkspace'), toolbar = workspace?.querySelector('.toolbar');
  const rows = $('#deliveryRows');
  if (!workspace || !toolbar || !rows) return;

  const styles = document.createElement('style');
  styles.textContent = `
    #routeReminderBanner{width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;background:#fff4cf;border:1px solid #e4b94b;color:#674700;border-radius:10px;padding:9px 14px;margin:0 0 12px;font-size:12px;font-weight:700}
    #routeReminderBanner[hidden],#routeReminderPanel[hidden],#routeReminderGroups[hidden],#routeReminderNote[hidden]{display:none!important}
    #routeReminderBanner button,#routeReminderPanel button{cursor:pointer;font-size:12px;font-family:inherit;font-weight:700;border-radius:7px;padding:9px 13px}
    #routeReminderBanner button,#routeReminderPanel .route-review-button{background:#f6cc60;color:#553900;border:1px solid #dda928}
    #routeReminderPanel{position:fixed;z-index:1100;bottom:20px;right:20px;width:min(440px,calc(100vw - 32px));max-height:calc(100vh - 40px);overflow:auto;border-radius:14px;border:1px solid #e4b94b;background:#fff;color:#24332b;box-shadow:0 14px 50px #17231f4d;display:flex;flex-direction:column}
    #routeReminderPanel .route-reminder-head{background:#fff4cf;color:#674700;padding:15px 17px;font-size:17px;font-weight:800}
    #routeReminderPanel .route-reminder-body{padding:15px 17px;display:grid;gap:10px;font-size:13px}
    #routeReminderPanel p{margin:0;line-height:1.45}
    #routeReminderGroups{display:grid;gap:10px;max-height:45vh;overflow:auto}
    #routeReminderPanel .route-reminder-group{border:1px solid #dcdedb;border-radius:9px;padding:11px;display:grid;gap:7px}
    #routeReminderPanel .route-reminder-meta{font-size:12px;line-height:1.45;color:#65746a}
    #routeReminderPanel .route-reminder-item{display:flex;align-items:center;justify-content:space-between;gap:8px;border-top:1px solid #dcdedb;padding-top:8px}
    #routeReminderPanel .route-reminder-item span{min-width:0;overflow-wrap:anywhere}
    #routeReminderPanel .route-review-button{font-size:11px;flex-shrink:0;max-width:46%;white-space:normal}
    #routeReminderPanel .route-reminder-actions{padding:0 17px 15px;display:flex;justify-content:flex-end}
    #routeReminderPanel .route-snooze{background:transparent;border:1px solid #b5bdb6;color:inherit}
    #routeReminderPanel .route-reminder-category{font-weight:800;font-size:13px;color:inherit;margin:2px 0 0}
    #routeReminderPanel .route-reminder-item small{display:block;margin-top:3px}
    tr.route-departure-pending td:first-child,tr.route-arrival-pending td:first-child{box-shadow:inset 4px 0 #e6b12d}
    tr.route-departure-pending .time-action.departure,tr.route-arrival-pending .time-action.arrival{outline:2px solid #e6b12d!important;outline-offset:2px}
    html[data-theme="dark"] #routeReminderBanner,html[data-theme="dark"] #routeReminderPanel .route-reminder-head{background:#483916;color:#ffe3a0;border-color:#a57c27}
    html[data-theme="dark"] #routeReminderPanel{background:#202e38;color:#eef3f6;border-color:#a57c27}
    html[data-theme="dark"] #routeReminderPanel .route-reminder-meta{color:#b1bec5}
    html[data-theme="dark"] #routeReminderPanel .route-reminder-group,html[data-theme="dark"] #routeReminderPanel .route-reminder-item{border-color:#40505a}
    @media(max-width:520px){#routeReminderPanel{bottom:8px;right:8px;width:calc(100vw - 16px);max-height:calc(100vh - 16px)}}
  `;
  document.head.append(styles);

  const banner = document.createElement('div');
  banner.id = 'routeReminderBanner';
  banner.hidden = true;
  banner.innerHTML = '<span aria-live="polite"></span><button type="button" aria-controls="routeReminderPanel" aria-expanded="false">Ver entregas pendentes</button>';
  toolbar.before(banner);

  const panel = document.createElement('section');
  panel.id = 'routeReminderPanel';
  panel.hidden = true;
  panel.setAttribute('role','dialog');
  panel.setAttribute('aria-modal','false');
  panel.setAttribute('aria-labelledby','routeReminderTitle');
  panel.tabIndex = -1;
  panel.innerHTML = '<div class="route-reminder-head" id="routeReminderTitle">⚠ Atenção! Chegadas pendentes</div>' +
    '<div class="route-reminder-body"><p id="routeReminderMessage">Algumas entregas de uma mesma rota foram finalizadas, mas outras continuam em rota. Confirme se o entregador já retornou.</p>' +
    '<div id="routeReminderGroups"></div><p class="route-reminder-meta" id="routeReminderNote">A chegada é registrada somente ao clicar, com o horário atual.</p></div>' +
    '<div class="route-reminder-actions"><button type="button" class="route-snooze">Lembrar em 2 minutos</button></div>';
  workspace.append(panel);
  const title = panel.querySelector('#routeReminderTitle');
  const message = panel.querySelector('#routeReminderMessage');
  const note = panel.querySelector('#routeReminderNote');
  const list = panel.querySelector('#routeReminderGroups');
  const bannerButton = banner.querySelector('button');
  const dismissButton = panel.querySelector('.route-snooze');
  const bannerSummary = banner.querySelector('span');

  let city = '', dirty = true, groups = [], departures = [], signature = '', snoozeUntil = 0, queued = false, alertKeys = new Set();
  const markDirty = () => {
    dirty = true;
    if (!queued) {
      queued = true;
      queueMicrotask(() => { queued = false; refresh(); });
    }
  };

  function registerPending(id, expectedCity) {
    if (workspace.hidden || state.cityUser !== expectedCity) return;
    const d = state.deliveries.find(item => item.id === id);
    const stored = loadState(expectedCity).deliveries.find(item => item.id === id);
    if (!d?.departure || d.arrival || !stored?.departure || stored.arrival) {
      // Pode ter sido concluída/excluída em outra aba antes do clique.
      tabRefreshPending = true;
      refreshFromAnotherTab();
      markDirty();
      return;
    }
    d.arrival = new Date().toISOString();
    const row = Array.from(rows.children).find(el => el.dataset.id === id);
    if (row) stampRow(row,d);
    persist();
    window.dispatchEvent(new Event('delivery-cloud-update'));
    markDirty();
  }

  async function registerPendingDeparture(id,expectedCity,expectedDriver,expectedTime) {
    if (workspace.hidden || state.cityUser !== expectedCity) return;
    const d = state.deliveries.find(item => item.id === id);
    const stored = loadState(expectedCity).deliveries.find(item => item.id === id);
    const assignment = readAssignments(expectedCity).get(id);
    if (!d || d.departure || d.arrival || d.driverId !== expectedDriver ||
        !stored || stored.departure || stored.arrival || stored.driverId !== expectedDriver ||
        assignment?.driverId !== expectedDriver || assignment?.assignedAt !== expectedTime) {
      tabRefreshPending = true;
      refreshFromAnotherTab();
      markDirty();
      return;
    }
    const row = Array.from(rows.children).find(el => el.dataset.id === id);
    // A mesma validação de endereço e pagamentos usada pelo botão da tabela.
    await registerDeliveryDeparture(d,row);
    markDirty();
  }

  function renderGroups(eligible,waiting) {
    const fragment = document.createDocumentFragment();
    const category = text => {
      const heading = document.createElement('div');
      heading.className = 'route-reminder-category';
      heading.textContent = text;
      fragment.append(heading);
    };
    if (waiting.length) {
      if (eligible.length) category('Saídas pendentes');
      const byDriver = new Map();
      for (const entry of waiting) {
        const id = entry.d.driverId;
        if (!byDriver.has(id)) byDriver.set(id,[]);
        byDriver.get(id).push(entry);
      }
      for (const [driverId,entries] of byDriver) {
        const card = document.createElement('div');
        card.className = 'route-reminder-group';
        const name = document.createElement('strong');
        name.textContent = driverLabel(driverId) || 'Entregador não identificado';
        card.append(name);
        for (const {d,assignedAt} of entries) {
          const line = document.createElement('div');
          line.className = 'route-reminder-item';
          const address = document.createElement('span');
          address.textContent = d.address || 'Endereço não informado';
          const meta = document.createElement('small');
          meta.className = 'route-reminder-meta';
          meta.textContent = 'Atribuída em '+localDate(assignedAt)+' às '+localTime(assignedAt);
          address.append(meta);
          const action = document.createElement('button');
          action.type = 'button';
          action.className = 'route-review-button';
          action.textContent = 'Registrar saída';
          const expectedCity = state.cityUser;
          action.onclick = () => registerPendingDeparture(d.id,expectedCity,driverId,assignedAt);
          line.append(address,action);
          card.append(line);
        }
        fragment.append(card);
      }
    }
    if (eligible.length && waiting.length) category('Possíveis chegadas esquecidas');
    for (const g of eligible) {
      const card = document.createElement('div');
      card.className = 'route-reminder-group';
      const name = document.createElement('strong');
      name.textContent = driverLabel(g.driverId) || 'Entregador não identificado';
      const meta = document.createElement('div');
      meta.className = 'route-reminder-meta';
      meta.textContent = 'Saída: ' + localDate(g.departure) + ' às ' + localTime(g.departure) +
        ' · ' + g.done + ' de ' + (g.done + g.pending.length) + ' finalizadas · ' + g.pending.length + ' pendente(s)';
      card.append(name,meta);
      for (const d of g.pending) {
        const line = document.createElement('div');
        line.className = 'route-reminder-item';
        const address = document.createElement('span');
        address.textContent = d.address || 'Endereço não informado';
        const action = document.createElement('button');
        action.type = 'button';
        action.className = 'route-review-button';
        action.textContent = 'Registrar chegada';
        const expectedCity = state.cityUser;
        action.onclick = () => registerPending(d.id,expectedCity);
        line.append(address,action);
        card.append(line);
      }
      fragment.append(card);
    }
    list.replaceChildren(fragment);
    list.hidden = !list.childElementCount;
  }

  function refresh() {
    if (workspace.hidden) {
      banner.hidden = panel.hidden = true;
      city = ''; dirty = true; signature = ''; snoozeUntil = 0; alertKeys = new Set();
      bannerButton.setAttribute('aria-expanded','false');
      return;
    }
    if (city !== state.cityUser) {
      city = state.cityUser; dirty = true; signature = ''; snoozeUntil = 0; alertKeys = new Set();
    }
    const wasDirty = dirty;
    if (dirty) {
      groups = partialRoutes(state.deliveries);
      departures = pendingDepartures(state.deliveries,readAssignments(city));
      dirty = false;
    }
    const now = Date.now(), eligible = groups.filter(g => now - g.latestArrival >= GRACE_MS);
    const waiting = departures.filter(({d,assignedAt}) => d.driverId && !d.departure && !d.arrival && now - assignedAt >= DEPARTURE_MS);
    const nextSignature = JSON.stringify([
      eligible.map(g => [g.driverId,g.departure,g.done,g.latestArrival,g.pending.map(d => [d.id,d.address])]),
      waiting.map(({d,assignedAt}) => [d.id,d.driverId,d.address,assignedAt])
    ]);
    const pending = new Set(eligible.flatMap(g => g.pending.map(d => d.id)));
    const waitingIds = new Set(waiting.map(({d}) => d.id));
    const nextKeys = new Set([...pending].map(id => 'arrival:'+id).concat(waiting.map(({d,assignedAt}) => 'departure:'+d.id+':'+assignedAt)));
    // Um novo esquecimento abre o alerta mesmo que outra pendência tenha sido adiada.
    if ([...nextKeys].some(key => !alertKeys.has(key))) snoozeUntil = 0;
    alertKeys = nextKeys;
    if (wasDirty || nextSignature !== signature) {
      for (const row of rows.children) {
        const flagged = pending.has(row.dataset.id), waitingFlagged = waitingIds.has(row.dataset.id);
        row.classList.toggle('route-arrival-pending',flagged);
        row.classList.toggle('route-departure-pending',waitingFlagged);
        for (const [selector,active,tooltip] of [
          ['.time-action.arrival',flagged,'Possível chegada esquecida. Confira o retorno do entregador.'],
          ['.time-action.departure',waitingFlagged,'Possível saída esquecida. Confira se o entregador saiu.']
        ]) {
          const button = row.querySelector(selector);
          if (button) {
            if (active) button.title = tooltip;
            else if (button.title === tooltip) button.removeAttribute('title');
          }
        }
      }
      if (nextSignature !== signature) {
        signature = nextSignature;
        renderGroups(eligible,waiting);
        const parts = [];
        if (waiting.length) parts.push(waiting.length+(waiting.length===1?' possível saída esquecida':' possíveis saídas esquecidas'));
        if (pending.size) parts.push(pending.size+(pending.size===1?' possível chegada esquecida':' possíveis chegadas esquecidas'));
        bannerSummary.textContent = parts.length ? '⚠ '+parts.join(' · ') : '';
        title.textContent = '⚠ Atenção! '+(waiting.length ? (pending.size?'Registros pendentes':'Saídas pendentes'):'Chegadas pendentes');
        message.textContent = (waiting.length?'Entregas atribuídas há pelo menos 1 minuto continuam sem saída. Confirme se o entregador já saiu.':'')+
          (waiting.length&&pending.size?' ':'')+
          (pending.size?'Algumas entregas de uma mesma rota foram finalizadas, mas outras continuam em rota. Confirme se o entregador já retornou.':'');
        note.textContent = 'O horário é registrado somente ao clicar, com o horário atual.';
      }
    }
    const hasAlert = eligible.length > 0 || waiting.length > 0;
    banner.hidden = !hasAlert;
    panel.hidden = !hasAlert || now < snoozeUntil || !!document.querySelector('dialog[open]');
    bannerButton.setAttribute('aria-expanded',String(!panel.hidden));
    if (!hasAlert) snoozeUntil = 0;
  }

  bannerButton.onclick = () => {
    snoozeUntil = 0;
    dirty = true;
    refresh();
    if (!panel.hidden) panel.focus({preventScroll:true});
  };
  dismissButton.onclick = () => {
    snoozeUntil = Date.now() + SNOOZE_MS;
    refresh();
    if (!banner.hidden) bannerButton.focus({preventScroll:true});
  };
  window.addEventListener('delivery-driver-assigned', event => {
    rememberAssignment(event.detail || {});
    markDirty();
  });
  window.addEventListener('storage', event => {
    if (event.key?.startsWith(ASSIGNMENT_PREFIX)) {
      assignmentMemory.delete(event.key.slice(ASSIGNMENT_PREFIX.length));
      markDirty();
    }
  });
  window.addEventListener('delivery-cloud-update', markDirty);
  new MutationObserver(markDirty).observe(rows,{childList:true});
  new MutationObserver(markDirty).observe(workspace,{attributes:true,attributeFilter:['hidden']});
  document.addEventListener('visibilitychange',markDirty);
  markDirty();
  setInterval(refresh, 1000);
})();


