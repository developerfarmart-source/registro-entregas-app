// Alerta local de possível chegada esquecida; usa os mesmos dados sincronizados do app.
(() => {
  'use strict';
  const GROUP_MS = 60_000, GRACE_MS = 30_000, SNOOZE_MS = 120_000;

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
    #routeReminderBanner[data-alert="false"]{background:var(--white,#fff);border-color:var(--line,#e8eeea);color:var(--ink,#24332b)}
    #routeReminderBanner[data-alert="false"] button{background:transparent;color:inherit;border:1px solid var(--line,#dcdedb)}
    #routeReminderPanel[data-alert="false"]{border-color:#b5bdb6}
    #routeReminderPanel[data-alert="false"] .route-reminder-head{background:#edf4ef;color:#24332b}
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
    #routeReminderPanel .route-reminder-other-title{margin:5px 0 0;font-size:13px;font-weight:800}
    #routeReminderPanel .route-reminder-normal span{display:grid;gap:2px}
    #routeReminderPanel .route-reminder-item span{min-width:0;overflow-wrap:anywhere}
    #routeReminderPanel .route-review-button{font-size:11px;flex-shrink:0;max-width:46%;white-space:normal}
    #routeReminderPanel .route-reminder-actions{padding:0 17px 15px;display:flex;justify-content:flex-end}
    #routeReminderPanel .route-snooze{background:transparent;border:1px solid #b5bdb6;color:inherit}
    tr.route-arrival-pending td:first-child{box-shadow:inset 4px 0 #e6b12d}
    tr.route-arrival-pending .time-action.arrival{outline:2px solid #e6b12d!important;outline-offset:2px}
    html[data-theme="dark"] #routeReminderBanner,html[data-theme="dark"] #routeReminderPanel .route-reminder-head{background:#483916;color:#ffe3a0;border-color:#a57c27}
    html[data-theme="dark"] #routeReminderBanner[data-alert="false"]{background:#202e38;color:#eef3f6;border-color:#40505a}
    html[data-theme="dark"] #routeReminderPanel[data-alert="false"] .route-reminder-head{background:#263b31;color:#eef3f6}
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
    '<div class="route-reminder-body"><p id="routeReminderMessage"></p>' +
    '<div id="routeReminderGroups"></div><p class="route-reminder-meta" id="routeReminderNote">A chegada é registrada somente ao clicar, com o horário atual.</p></div>' +
    '<div class="route-reminder-actions"><button type="button" class="route-snooze">Lembrar em 2 minutos</button></div>';
  workspace.append(panel);
  const list = panel.querySelector('#routeReminderGroups');
  const bannerButton = banner.querySelector('button');
  const dismissButton = panel.querySelector('.route-snooze');
  const bannerSummary = banner.querySelector('span');
  const title = panel.querySelector('#routeReminderTitle');
  const message = panel.querySelector('#routeReminderMessage');
  const note = panel.querySelector('#routeReminderNote');

  let city = '', dirty = true, groups = [], inRoute = [], signature = '', viewSignature = '',
    snoozeUntil = 0, queued = false, manualOpen = false;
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

  function renderGroups(eligible, otherDeliveries) {
    const fragment = document.createDocumentFragment();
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
    if (otherDeliveries.length) {
      const heading = document.createElement('h3');
      heading.className = 'route-reminder-other-title';
      heading.textContent = 'Outras entregas em rota';
      fragment.append(heading);
      const byDriver = new Map();
      for (const d of otherDeliveries) {
        if (!byDriver.has(d.driverId)) byDriver.set(d.driverId,[]);
        byDriver.get(d.driverId).push(d);
      }
      for (const [id,deliveries] of byDriver) {
        const card = document.createElement('div');
        card.className = 'route-reminder-group';
        const name = document.createElement('strong');
        name.textContent = (driverLabel(id) || 'Entregador não identificado') + ' · ' + deliveries.length;
        card.append(name);
        for (const d of deliveries) {
          const line = document.createElement('div');
          line.className = 'route-reminder-item route-reminder-normal';
          const address = document.createElement('span');
          address.textContent = d.address || 'Endereço não informado';
          const departure = document.createElement('small');
          departure.className = 'route-reminder-meta';
          departure.textContent = 'Saída: ' + localDate(d.departure) + ' às ' + localTime(d.departure);
          address.append(departure);
          line.append(address);
          card.append(line);
        }
        fragment.append(card);
      }
    }
    list.replaceChildren(fragment);
    list.hidden = !list.childElementCount;
  }

  function refresh() {
    if (workspace.hidden) {
      banner.hidden = panel.hidden = true;
      city = ''; dirty = true; signature = ''; viewSignature = ''; snoozeUntil = 0; manualOpen = false;
      bannerButton.setAttribute('aria-expanded','false');
      return;
    }
    if (city !== state.cityUser) {
      city = state.cityUser; dirty = true; signature = ''; viewSignature = ''; snoozeUntil = 0; manualOpen = false;
    }
    const wasDirty = dirty;
    if (dirty) {
      groups = partialRoutes(state.deliveries);
      inRoute = state.deliveries.filter(d => d.departure && !d.arrival && Number.isFinite(Date.parse(d.departure)));
      dirty = false;
    }
    const now = Date.now(), eligible = groups.filter(g => now - g.latestArrival >= GRACE_MS);
    const nextSignature = JSON.stringify(eligible.map(g => [g.driverId,g.departure,g.done,g.latestArrival,g.pending.map(d => d.id)]));
    const pending = new Set(eligible.flatMap(g => g.pending.map(d => d.id)));
    if (wasDirty || nextSignature !== signature) {
      for (const row of rows.children) {
        const flagged = pending.has(row.dataset.id);
        row.classList.toggle('route-arrival-pending',flagged);
        const button = row.querySelector('.time-action.arrival');
        if (button) {
          if (flagged) button.title = 'Possível chegada esquecida. Confira o retorno do entregador.';
          else if (button.title === 'Possível chegada esquecida. Confira o retorno do entregador.') button.removeAttribute('title');
        }
      }
      signature = nextSignature;
    }
    const hasAlert = eligible.length > 0;
    const others = manualOpen ? inRoute.filter(d => !pending.has(d.id)) : [];
    const nextViewSignature = JSON.stringify([nextSignature,manualOpen,inRoute.length,others.map(d => [d.id,d.driverId,d.address,d.departure])]);
    if (nextViewSignature !== viewSignature) {
      viewSignature = nextViewSignature;
      renderGroups(eligible,others);
      banner.dataset.alert = panel.dataset.alert = String(hasAlert);
      bannerSummary.textContent = hasAlert
        ? '⚠ ' + pending.size + (pending.size === 1 ? ' possível chegada esquecida' : ' possíveis chegadas esquecidas')
        : inRoute.length ? 'Nenhum possível esquecimento · ' + inRoute.length + ' em rota' : 'Nenhuma entrega em rota';
      title.textContent = hasAlert ? '⚠ Atenção! Chegadas pendentes' : 'Entregas pendentes';
      message.textContent = hasAlert
        ? 'Algumas entregas de uma mesma rota foram finalizadas, mas outras continuam em rota. Confirme se o entregador já retornou.'
        : inRoute.length ? 'Nenhuma chegada possivelmente esquecida. As entregas abaixo continuam em rota.'
          : 'Não há entregas com saída registrada aguardando chegada.';
      note.hidden = !hasAlert;
      dismissButton.textContent = hasAlert ? 'Lembrar em 2 minutos' : 'Fechar';
    }
    banner.hidden = false;
    panel.hidden = (!manualOpen && (!hasAlert || now < snoozeUntil)) || !!document.querySelector('dialog[open]');
    bannerButton.setAttribute('aria-expanded',String(!panel.hidden));
    if (!hasAlert) snoozeUntil = 0;
  }

  bannerButton.onclick = () => {
    manualOpen = true;
    snoozeUntil = 0;
    dirty = true;
    refresh();
    if (!panel.hidden) panel.focus({preventScroll:true});
  };
  dismissButton.onclick = () => {
    manualOpen = false;
    snoozeUntil = Date.now() + SNOOZE_MS;
    refresh();
    bannerButton.focus({preventScroll:true});
  };
  window.addEventListener('delivery-cloud-update', markDirty);
  new MutationObserver(markDirty).observe(rows,{childList:true});
  new MutationObserver(markDirty).observe(workspace,{attributes:true,attributeFilter:['hidden']});
  document.addEventListener('visibilitychange',markDirty);
  markDirty();
  setInterval(refresh, 1000);
})();

