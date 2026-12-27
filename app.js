function uppercaseTypedText(event){const field=event.target;if(field.id==='driveClientId')return;if(!(field instanceof HTMLInputElement||field instanceof HTMLTextAreaElement)||field.disabled||field.readOnly||field.type==='password')return;if(field instanceof HTMLInputElement&&field.type!=='text'&&field.type!=='search')return;const start=field.selectionStart,end=field.selectionEnd,upper=field.value.toLocaleUpperCase('pt-BR');if(field.value!==upper){field.value=upper;if(start!==null&&end!==null)field.setSelectionRange(start,end)}}document.addEventListener('input',uppercaseTypedText,true);const STORE='entrega-v1';
const defaults={city:'Crateús',cityUser:'crateus',drivers:[],deliveries:[],addresses:[],mapEnabled:true,mapCity:'Crateús, Ceará, Brasil',distanceConfig:null};
let state=loadState(), viewPeriod='day', activeFilter='', activeStatFilter='';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const ACTIVE_SESSION_KEY='entrega-active-session';
function saveActiveSession(type,cityUser=state.cityUser){localStorage.setItem(ACTIVE_SESSION_KEY,JSON.stringify({type,cityUser}))}
function clearActiveSession(){localStorage.removeItem(ACTIVE_SESSION_KEY)}
function restoreActiveSession(){let session;try{session=JSON.parse(localStorage.getItem(ACTIVE_SESSION_KEY)||'null')}catch{}if(!session)return false;const cityUser=typeof session.cityUser==='string'&&session.cityUser?session.cityUser:defaults.cityUser;if(session.type==='city'){state=loadState(cityUser);rememberLocalDeliveries();$('#loginScreen').hidden=true;$('#appWorkspace').hidden=false;render();setConnectivity();return true}if(session.type==='admin'){state=loadState(cityUser);render();updateStats();renderDrivers();$('#loginScreen').hidden=true;$('#appWorkspace').hidden=true;$('#adminDialog').showModal();return true}clearActiveSession();return false}
function profileList(){try{return JSON.parse(localStorage.getItem(`${STORE}:profiles`)||'[]')}catch{return []}}
function loadState(user=defaults.cityUser){try{const saved=localStorage.getItem(`${STORE}:${user}`)||(user===defaults.cityUser?localStorage.getItem(STORE):'{}');return {...defaults,...JSON.parse(saved||'{}'),cityUser:user}}catch{return {...defaults,cityUser:user}}}
let localDeliveryBaseline;
let baselineState;
let tabRefreshPending = false;
let tabRefreshTimer;

function rememberLocalDeliveries() {
  baselineState = state;
  localDeliveryBaseline = new Map(state.deliveries.map(delivery => [delivery.id, structuredClone(delivery)]));
}

function mergeLocalDeliveries(stored, current, baseline) {
  const latest = new Map(stored.map(delivery => [delivery.id,delivery]));
  const currentIds = new Set(current.map(delivery => delivery.id));
  for (const id of baseline.keys()) if (!currentIds.has(id)) latest.delete(id);
  for (const delivery of current) {
    const before = baseline.get(delivery.id);
    if (!before) {
      latest.set(delivery.id,delivery);
      continue;
    }
    if (!latest.has(delivery.id)) continue;
    const changed = Object.fromEntries(Object.entries(delivery).filter(
      ([field,value]) => JSON.stringify(value) !== JSON.stringify(before[field])
    ));
    latest.set(delivery.id,{...latest.get(delivery.id),...changed});
  }
  return [...latest.values()].sort((a,b) => b.createdAt.localeCompare(a.createdAt));
}

function refreshFromAnotherTab() {
  clearTimeout(tabRefreshTimer);
  if (!tabRefreshPending || $('#appWorkspace').hidden) return;
  if (document.activeElement?.matches('#deliveryRows input, #deliveryRows select, #deliveryRows textarea, .suggestion-number-input') ||
      document.querySelector('dialog[open], .driver-select-menu, .suggestions.show')) {
    tabRefreshTimer = setTimeout(refreshFromAnotherTab,500);
    return;
  }
  tabRefreshPending = false;
  state = loadState(state.cityUser);
  pruneOld();
  rememberLocalDeliveries();
  render();
}

function persist() {
  const driversChanged = JSON.stringify(loadState(state.cityUser).drivers) !== JSON.stringify(state.drivers);
  pruneOld();
  let deliveries = state.deliveries;
  if (!$('#appWorkspace').hidden && state === baselineState) {
    deliveries = mergeLocalDeliveries(loadState(state.cityUser).deliveries,state.deliveries,localDeliveryBaseline);
    if (JSON.stringify(deliveries) !== JSON.stringify(state.deliveries)) {
      tabRefreshPending = true;
      clearTimeout(tabRefreshTimer);
      tabRefreshTimer = setTimeout(refreshFromAnotherTab,0);
    }
  }
  localStorage.setItem(`${STORE}:${state.cityUser}`,JSON.stringify({...state,deliveries}));
  rememberLocalDeliveries();
  const profiles = profileList();
  const profile = profiles.find(item => item.user === state.cityUser);
  if (profile) profile.city = state.city;
  else profiles.push({user:state.cityUser,city:state.city});
  localStorage.setItem(`${STORE}:profiles`,JSON.stringify(profiles));
  updateStats();
  if (driversChanged) window.dispatchEvent(new Event('delivery-cloud-update'));
}

function pruneOld(){const cutoff=Date.now()-90*864e5;state.deliveries=state.deliveries.filter(x=>new Date(x.createdAt).getTime()>=cutoff)}
function money(n){return new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(n)||0)}
function updateChangeInfo(line,p){const info=line?.querySelector('.change-info');if(!info)return;if(p.method!=='Dinheiro'){info.hidden=true;info.textContent='';info.className='change-info';return}info.hidden=false;const paid=Math.round(num(p.value)*100),received=Math.round(num(p.changeFor)*100);if(received===0){info.className='change-info change-prompt';info.textContent='Troco para'}else if(received===paid){info.className='change-info change-even';info.textContent='Trocado'}else if(received>paid){info.className='change-info change-positive';info.innerHTML=`<span class="change-label">Troco:</span><strong class="change-value">${money((received-paid)/100)}</strong>`}else{info.className='change-info change-error';info.textContent='Erro!'}}
function updateAddPaymentVisibility(row,d){const button=row?.querySelector('.add-payment');if(!button)return;const paidCents=Math.round(d.payments.reduce((sum,p)=>sum+num(p.value),0)*100),deliveryCents=Math.round(num(d.deliveryValue)*100);button.hidden=d.payments.length>=2||(deliveryCents>0&&paidCents===deliveryCents)}
function updatePaymentTotalWarning(row,d){updateAddPaymentVisibility(row,d);const warning=row?.querySelector('.payment-total-warning');if(!warning)return;if(d.payments.length<2){warning.hidden=true;warning.textContent='';return}const paidCents=Math.round(d.payments.reduce((sum,p)=>sum+num(p.value),0)*100),deliveryCents=Math.round(num(d.deliveryValue)*100),difference=paidCents-deliveryCents;if(difference===0){warning.hidden=true;warning.textContent='';return}warning.hidden=false;warning.textContent=difference<0?`Divergência: falta ${money(-difference/100)} para completar a entrega.`:`Divergência: pagamentos excedem o valor da entrega em ${money(difference/100)}.`}
function num(v){if(typeof v==='number')return v;return Number(String(v||'').replace(/\./g,'').replace(',','.'))||0}
function inputMoney(v){return Number(v||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})}
function formatCurrencyInput(input){const digits=input.value.replace(/\D/g,'');const cents=digits?Number(digits):0;input.value=(cents/100).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});input.setSelectionRange(input.value.length,input.value.length)}
function attachCurrencyMask(input){input.inputMode='numeric';input.addEventListener('focus',()=>input.select());input.addEventListener('input',()=>formatCurrencyInput(input))}
function localDate(d){return new Date(d).toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})}
function localTime(d){return d?new Date(d).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):''}
function todayKey(d=new Date()){return new Date(d).toLocaleDateString('en-CA')}
function deliveryTotal(x){return x.payments.reduce((a,p)=>a+num(p.value),0)}
function selectedPeriodRange(now=new Date()){const start=new Date(now);start.setHours(0,0,0,0);if(viewPeriod==='week')start.setDate(start.getDate()-start.getDay());else if(viewPeriod==='month')start.setDate(1);const end=new Date(start);if(viewPeriod==='month')end.setMonth(end.getMonth()+1);else end.setDate(end.getDate()+(viewPeriod==='week'?7:1));return {start,end}}
function isInSelectedPeriod(timestamp,range){const date=new Date(timestamp);return date>=range.start&&date<range.end}
function periodViewLabel(){return viewPeriod==='week'?'Entregas da semana':viewPeriod==='month'?'Entregas do mês':'Entregas do dia'}
let driverStatsPeriod='month';
function driverStatsRange(){const value=$('#driverStatsDate').value;if(!value)return null;let start;if(driverStatsPeriod==='month'){const [year,month]=value.split('-').map(Number);start=new Date(year,month-1,1)}else{const [year,month,day]=value.split('-').map(Number);start=new Date(year,month-1,day);if(driverStatsPeriod==='week')start.setDate(start.getDate()-start.getDay())}start.setHours(0,0,0,0);const end=new Date(start);if(driverStatsPeriod==='month')end.setMonth(end.getMonth()+1);else end.setDate(end.getDate()+(driverStatsPeriod==='week'?7:1));return{start,end}}
function driverStatsRangeLabel(range){const options={day:'2-digit',month:'2-digit',year:'numeric'},format=date=>date.toLocaleDateString('pt-BR',options);if(driverStatsPeriod==='month')return range.start.toLocaleDateString('pt-BR',{month:'long',year:'numeric'});if(driverStatsPeriod==='day')return range.start.toLocaleDateString('pt-BR',{weekday:'long',...options});const lastDay=new Date(range.end);lastDay.setDate(lastDay.getDate()-1);return format(range.start)+' a '+format(lastDay)}
function averageRouteDuration(deliveries){
  let totalMs=0,count=0;
  for(const delivery of deliveries){
    if(!delivery.departure||!delivery.arrival)continue;
    const duration=new Date(delivery.arrival).getTime()-new Date(delivery.departure).getTime();
    if(!Number.isFinite(duration)||duration<0)continue;
    totalMs+=duration;
    count++;
  }
  if(!count)return '—';
  const seconds=Math.round(totalMs/count/1000),hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60),rest=seconds%60;
  return (hours?hours+' h ':'')+minutes+' min '+String(rest).padStart(2,'0')+' s';
}

// Distribuição financeira das entregas concluídas, em centavos para evitar erros de arredondamento.
function paymentStatistics(deliveries){
  const methods=[
    {method:'Dinheiro',label:'Dinheiro',color:'#22a06b'},
    {method:'Cartão',label:'Cartão',color:'#4285ef'},
    {method:'Pix QR code',label:'PIX QR',color:'#9461df'},
    {method:'Pix pago',label:'PIX Pago',color:'#dd9326'},
    {method:'Pago',label:'Pago',color:'#64748b'}
  ];
  const cents=new Map(methods.map(item=>[item.method,0]));
  let other=0;
  for(const delivery of deliveries){
    for(const payment of (delivery.payments||[])){
      // value é o valor líquido da compra; changeFor é o dinheiro entregue antes do troco.
      const amount=Math.round(num(payment.value)*100);
      if(!Number.isFinite(amount)||amount<=0)continue;
      if(cents.has(payment.method))cents.set(payment.method,cents.get(payment.method)+amount);
      else other+=amount;
    }
  }
  if(other){methods.push({method:'__other__',label:'Outros',color:'#a16207'});cents.set('__other__',other)}
  const total=[...cents.values()].reduce((sum,amount)=>sum+amount,0);
  const rows=methods.map(item=>({...item,cents:cents.get(item.method),share:total?cents.get(item.method)/total*100:0}));
  // Distribui os décimos restantes para que os percentuais exibidos somem exatamente 100,0%.
  const allocated=rows.map(row=>Math.floor(row.share*10));
  if(total){
    const order=rows.map((row,i)=>({i,remainder:row.share*10-allocated[i]})).sort((a,b)=>b.remainder-a.remainder||a.i-b.i);
    const remainder=1000-allocated.reduce((sum,value)=>sum+value,0);
    for(let i=0;i<remainder;i++)allocated[order[i%order.length].i]++;
  }
  rows.forEach((row,i)=>{row.percent=(allocated[i]/10).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})+'%'});
  return {total,rows};
}
function renderPaymentStatistics(deliveries){
  const {total,rows}=paymentStatistics(deliveries);
  let offset=0;
  const segments=rows.filter(row=>row.cents>0).map(row=>{
    const start=offset;
    offset+=row.share;
    return row.color+' '+Math.min(100,start)+'% '+Math.min(100,offset)+'%';
  });
  $('#paymentStatsTotal').textContent=money(total/100);
  const chart=$('#paymentStatsChart');
  chart.style.background=segments.length?'conic-gradient('+segments.join(',')+')':'var(--payment-stats-track)';
  $('#paymentStatsChartTotal').textContent=total?'100%':'0%';
  $('#paymentStatsList').innerHTML=rows.map(row=>'<div class="payment-stat-row"><div class="payment-stat-line"><span class="payment-stat-name"><i style="background:'+row.color+'" aria-hidden="true"></i>'+escapeHtml(row.label)+'</span><span class="payment-stat-value">'+money(row.cents/100)+'</span><strong>'+row.percent+'</strong></div><div class="payment-stat-track" aria-hidden="true"><span style="width:'+row.share+'%;background:'+row.color+'"></span></div></div>').join('');
}
function reportPaymentStatistics(deliveries){
  const {total,rows}=paymentStatistics(deliveries);
  return '<section class="report-payment-statistics"><h2>Formas de pagamento</h2><p>Total dos pagamentos: <strong>'+money(total/100)+'</strong></p><table class="report-statistics-table report-payment-table" aria-label="Distribuição financeira das formas de pagamento"><thead><tr><th scope="col">Forma</th>'+rows.map(row=>'<th scope="col">'+escapeHtml(row.label)+'</th>').join('')+'</tr></thead><tbody><tr><th scope="row">Valor</th>'+rows.map(row=>'<td>'+money(row.cents/100)+'</td>').join('')+'</tr><tr><th scope="row">Percentual</th>'+rows.map(row=>'<td>'+row.percent+'</td>').join('')+'</tr></tbody></table><p class="report-statistics-note">Percentuais sobre o valor líquido dos pagamentos das entregas incluídas no relatório.</p></section>';
}
// Distância aproximada em linha reta; nenhuma consulta de rota é feita neste cálculo.
function validMapPoint(point){
  return !!point && typeof point.lat==='number' && typeof point.lon==='number' &&
    Number.isFinite(point.lat) && Number.isFinite(point.lon) &&
    Math.abs(point.lat)<=90 && Math.abs(point.lon)<=180 &&
    !(point.lat===0 && point.lon===0);
}
function locationAddressKey(address){
  return normalizeSearch(address).replace(/\s+/g,' ').replace(/\s*,\s*/g,',').trim();
}
function mapPointFromFeature(feature){
  const coordinates=feature?.geometry?.coordinates;
  if(!Array.isArray(coordinates)||coordinates.length<2||coordinates.some(x=>x===null||x===''))return null;
  const point={lat:Number(coordinates[1]),lon:Number(coordinates[0])};
  return validMapPoint(point)?point:null;
}
function deliveryMapPoint(delivery){
  const point=delivery.addressPoint;
  return validMapPoint(point) && point.source==='photon' &&
    typeof point.address==='string' && locationAddressKey(point.address) &&
    locationAddressKey(point.address)===locationAddressKey(delivery.address) ? point : null;
}
function refreshAddressPointBadge(row,delivery){
  const marker=row?.querySelector('.address-location-status');
  if(!marker)return;
  const hasAddress=!!String(delivery.address||'').trim(),valid=hasAddress&&!!deliveryMapPoint(delivery);
  marker.hidden=!hasAddress;
  marker.dataset.status=valid?'valid':hasAddress?'unverified':'empty';
  marker.textContent=valid?'✓':'!';
  const wrap=row.querySelector('.address-wrap');
  wrap?.classList.toggle('location-confirmed',valid);
  wrap?.classList.toggle('location-unconfirmed',hasAddress&&!valid);
  marker.removeAttribute('title'); // Evita uma segunda janela nativa sobre o indicador.
  if(hasAddress)marker.setAttribute('aria-label',valid?'Endereço válido para as estatísticas de distância.':'Endereço não válido para as estatísticas de distância.');else marker.removeAttribute('aria-label');
}
function normalizedDistanceConfig(config){
  if(!config || typeof config!=='object')return null;
  const near=Number(config.near),far=Number(config.far);
  if(!Number.isFinite(near)||!Number.isFinite(far)||near<=0||far<=near)return null;
  const origin=validMapPoint(config.origin)&&typeof config.origin.address==='string'&&config.origin.address.trim()
    ? {address:config.origin.address.trim(),lat:config.origin.lat,lon:config.origin.lon}:null;
  return {origin,near,far};
}
function distanceKm(a,b){
  if(!validMapPoint(a)||!validMapPoint(b))return null;
  const rad=Math.PI/180,dLat=(b.lat-a.lat)*rad,dLon=(b.lon-a.lon)*rad;
  const h=Math.sin(dLat/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin(dLon/2)**2;
  return 6371*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
}
function distanceStatistics(deliveries,config=state.distanceConfig){
  const settings=normalizedDistanceConfig(config),origin=settings?.origin||null,near=settings?.near||2,far=settings?.far||4;
  let located=0,valid=0,sum=0;
  const bands=[{label:'Próximas',range:'Até '+formatKm(near),color:'#22a06b',count:0},
    {label:'Intermediárias',range:'Acima de '+formatKm(near)+' até '+formatKm(far),color:'#d49a28',count:0},
    {label:'Distantes',range:'Acima de '+formatKm(far),color:'#da6262',count:0}];
  for(const delivery of deliveries){
    const point=deliveryMapPoint(delivery);
    if(!point)continue;
    located++;
    const km=distanceKm(origin,point);
    if(km===null)continue;
    valid++;sum+=km;bands[km<=near?0:km<=far?1:2].count++;
  }
  return {origin,located,valid,total:deliveries.length,average:valid?sum/valid:null,bands:bands.map(band=>({...band,share:valid?band.count/valid*100:0}))};
}
function formatKm(value){
  return value===null?'—':value.toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})+' km';
}
function distancePercent(count,total){
  return (total?count/total*100:0).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})+'%';
}
// Recuperação em lotes no intervalo selecionado das estatísticas (inclusive entregas antigas).
const recoveryBatchSize=15,recoveryRequestDelay=3000,recoveryBatchDelay=30000,recoveryMissTTL=7*86400000;
const recoveryAttempted=new Map();
let distanceRecoveryRunning=false,distanceRecoveryStop=false,distanceRecoveryMessage='',distanceRecoveryUser='';
function completedInStatsRange(range=driverStatsRange()){
  return range?state.deliveries.filter(d=>d.driverId&&d.departure&&d.arrival&&new Date(d.arrival)>=range.start&&new Date(d.arrival)<range.end):[];
}
function recoveryAddressCandidate(delivery,city=state.city){
  if(deliveryMapPoint(delivery))return false;
  const address=String(delivery.address||'').trim(),parts=address.split(',').map(x=>x.trim()).filter(Boolean);
  const last=locationAddressKey(parts.at(-1)||''),cityKey=locationAddressKey(city);
  return parts.length>=2&&cityKey&&((last===cityKey)||last.startsWith(cityKey+' - '));
}
function recoveryMisses(user){
  if(recoveryAttempted.has(user))return recoveryAttempted.get(user);
  let misses=new Map();
  try{misses=new Map(JSON.parse(localStorage.getItem('entrega-recovery-misses-v2:'+user)||'[]').filter(([,at])=>Date.now()-at<recoveryMissTTL))}catch{}
  recoveryAttempted.set(user,misses);
  return misses;
}
function saveRecoveryMisses(user){
  try{localStorage.setItem('entrega-recovery-misses-v2:'+user,JSON.stringify([...recoveryMisses(user)]))}catch{}
}
function verifiedRecoveryIndex(deliveries){
  const index=new Map();
  for(const d of deliveries){
    const point=deliveryMapPoint(d);
    if(!point)continue;
    const key=locationAddressKey(point.address);
    if(!index.has(key))index.set(key,point);
    else if(index.get(key)&&distanceKm(index.get(key),point)>.1)index.set(key,null);
  }
  return index;
}
function recoverableAddressGroups(deliveries){
  const groups=new Map(),misses=recoveryMisses(state.cityUser),verified=verifiedRecoveryIndex(state.deliveries);
  for(const d of deliveries){
    if(!recoveryAddressCandidate(d))continue;
    const key=locationAddressKey(d.address);
    if(misses.has(key)&&Date.now()-misses.get(key)<recoveryMissTTL&&!verified.get(key))continue;
    if(!groups.has(key))groups.set(key,{address:d.address,ids:[],cached:verified.get(key)||null,ambiguous:verified.has(key)&&!verified.get(key)});
    groups.get(key).ids.push(d.id);
  }
  return groups;
}
function exactRecoveryPoint(features,address,location){
  const key=locationAddressKey(address),matches=[];
  for(const feature of features||[]){
    if(!isSelectedCityFeature(feature,location)||!(feature.properties?.street||feature.properties?.type==='street'||feature.properties?.osm_key==='highway'))continue;
    const item=photonAddress(feature);
    if(!validMapPoint(item.point))continue;
    const labels=item.number&&!item.business?[]:[item.full];
    // O botão Adicionar número podia gerar uma variação do rótulo. Só recupere
    // essa variante quando o próprio mapa também reconhecer aquele número.
    if(item.number){
      if(item.business&&item.street){const tail=item.subtitle.startsWith(item.streetLine)?item.subtitle.slice(item.streetLine.length).replace(/^,\s*/,''):item.subtitle;labels.push([item.title,item.street,item.number,tail].filter(Boolean).join(', '))}
      else {const base=item.title.replace(/,\s*\d+[a-z]?\s*$/i,''),context=item.subtitle.split(',').map(x=>x.trim());if(/^\d+[a-z]?$/.test(context[0]||''))context.shift();labels.push([base,item.number,...context].filter(Boolean).join(', '))}
    }
    if(labels.some(label=>locationAddressKey(label)===key))matches.push(item.point);
  }
  if(!matches.length)return null;
  // Duplicados do mesmo ponto são aceitáveis; resultados separados por mais
  // de 100 m são ambíguos e não entram nas estatísticas.
  if(matches.some(point=>distanceKm(matches[0],point)>.1))return null;
  return matches[0];
}
function updateDistanceRecovery(deliveries,origin){
  const button=$('#recoverDistanceLocations'),status=$('#distanceRecoveryStatus');
  if(!button||!status)return;
  const groups=recoverableAddressGroups(deliveries);
  const active=distanceRecoveryRunning&&distanceRecoveryUser===state.cityUser;
  const message=distanceRecoveryUser===state.cityUser?distanceRecoveryMessage:'';
  button.hidden=!origin||(!groups.size&&!active);
  button.disabled=distanceRecoveryRunning&&(!active||distanceRecoveryStop);
  button.textContent=active?(distanceRecoveryStop?'Pausando…':'Pausar recuperação'):'Recuperar localizações ('+groups.size+')';
  status.textContent=message;
  status.hidden=!message;
}
function recoveryQuery(address,location){
  const parts=address.split(',').map(x=>x.trim()).filter(Boolean);
  const context=parts.slice(0,-1);
  // Manter a rua/nome e, quando houver, o número. Nunca enviar dados de pagamento ou entregador.
  const numberIndex=context.findIndex((part,i)=>i>0&&/^\d+[a-z]?$/i.test(part));
  return (numberIndex>0?context.slice(0,numberIndex+1).join(', '):context[0])+', '+location;
}
function applyRecoveredPoints(results,user){
  if(state.cityUser!==user)return 0;
  let count=0;
  const pointsById=new Map();
  for(const [key,{point,ids}] of results){
    for(const id of ids)pointsById.set(id,{key,point});
  }
  for(const delivery of state.deliveries){
    const found=pointsById.get(delivery.id);
    if(!found||deliveryMapPoint(delivery)||locationAddressKey(delivery.address)!==found.key||!delivery.departure||!delivery.arrival)continue;
    delivery.addressPoint={lat:found.point.lat,lon:found.point.lon,source:'photon',address:delivery.address,recovered:true};
    count++;
  }
  if(count){
    persist();
    window.dispatchEvent(new Event('delivery-cloud-update'));
    // Não redesenhar a tabela no meio da digitação de uma nova entrega.
    for(const row of $$('#deliveryRows [data-id]')){
      const d=getDelivery(row);
      if(d&&pointsById.has(d.id))refreshAddressPointBadge(row,d);
    }
  }
  return count;
}
const recoveryDelay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function runDistanceRecovery(groups,range,user,location,origin){
  const entries=[...groups.entries()].sort((a,b)=>Number(!!b[1].cached)-Number(!!a[1].cached)||b[1].ids.length-a[1].ids.length);
  let done=0,recovered=0,unmatched=0,batches=0,reason='';
  const prefix=()=>done+' de '+entries.length+' endereços · '+recovered+' entrega(s) recuperada(s) · '+unmatched+' sem correspondência segura';
  const paint=()=>{if(state.cityUser===user&&$('#driverStatsDialog').open)updateDistanceRecovery(completedInStatsRange(),origin)};
  const interrupted=()=>distanceRecoveryStop||state.cityUser!==user||!navigator.onLine;
  for(let start=0;start<entries.length&&!interrupted();start+=recoveryBatchSize){
    const batch=entries.slice(start,start+recoveryBatchSize),results=new Map();
    batches++;
    for(const [key,group] of batch){
      if(interrupted())break;
      let point=group.cached;
      try{
        if(!point&&!group.ambiguous){
          const params=new URLSearchParams({q:recoveryQuery(group.address,location),limit:'10'}),controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);
          try{
            const response=await fetch('https://photon.komoot.io/api/?'+params,{signal:controller.signal});
            if(!response.ok){reason=response.status===429||response.status===403?'Limite do serviço de mapas. Aguarde antes de retomar.':'Serviço de mapas indisponível. Retome mais tarde.';break}
            const data=await response.json();
            if(!Array.isArray(data.features))throw Error('Resposta inválida');
            if(state.cityUser!==user)break;
            point=exactRecoveryPoint(data.features,group.address,location);
          }finally{clearTimeout(timeout)}
          if(!interrupted())await recoveryDelay(recoveryRequestDelay);
        }
        if(state.cityUser!==user)break;
        if(point)results.set(key,{point,ids:group.ids});
        else{unmatched++;recoveryMisses(user).set(key,Date.now())}
        done++;
        distanceRecoveryMessage='Lote '+batches+' · '+prefix();
        paint();
      }catch{
        reason='Consulta interrompida. Retome quando a conexão estiver estável.';
        break;
      }
    }
    if(state.cityUser===user){
      recovered+=applyRecoveredPoints(results,user);
      saveRecoveryMisses(user);
      distanceRecoveryMessage='Lote '+batches+' salvo · '+prefix();
      if($('#driverStatsDialog').open)renderDriverStatistics();
    }
    if(reason||interrupted()||done===entries.length)break;
    // Intervalo entre lotes; a pausa solicitada é verificada a cada segundo.
    for(let left=recoveryBatchDelay/1000;left>0&&!interrupted();left--){
      distanceRecoveryMessage=prefix()+' · Próximo lote em '+left+'s.';
      paint();
      await recoveryDelay(1000);
    }
  }
  if(state.cityUser===user){
    const stopped=done<entries.length;
    distanceRecoveryMessage=(stopped?'Recuperação pausada. ':'Recuperação concluída. ')+prefix()+'.'+(reason?' '+reason:(!navigator.onLine?' Sem conexão com a internet.':''));
    if(stopped&&!reason)distanceRecoveryMessage+=' Use o botão para continuar.';
  }
}
async function recoverDistanceLocations(){
  if(distanceRecoveryRunning){
    if(distanceRecoveryUser===state.cityUser){distanceRecoveryStop=true;distanceRecoveryMessage='Pausando; os resultados do lote atual serão salvos.';updateDistanceRecovery(completedInStatsRange(),normalizedDistanceConfig(state.distanceConfig)?.origin)}
    return;
  }
  const range=driverStatsRange(),deliveries=completedInStatsRange(range),groups=recoverableAddressGroups(deliveries),origin=normalizedDistanceConfig(state.distanceConfig)?.origin;
  if(!groups.size||!origin||!range)return;
  distanceRecoveryUser=state.cityUser;
  if(!navigator.onLine){distanceRecoveryMessage='Conecte-se à internet para validar endereços.';renderDriverStatistics();return}
  const user=state.cityUser,location=addressSearchLocation(),label=driverStatsRangeLabel(range);
  const total=[...groups.values()].reduce((n,g)=>n+g.ids.length,0);
  if(!await appConfirm('Validar '+groups.size+' endereços distintos de '+label+' ('+total+' entregas), em lotes de '+recoveryBatchSize+'? As consultas são sequenciais, com 30 segundos entre lotes. Apenas correspondências exatas serão salvas. Utilize somente um computador por vez. Você pode pausar e retomar sem perder o progresso.','Recuperar localizações'))return;
  if(state.cityUser!==user)return;
  distanceRecoveryRunning=true;distanceRecoveryStop=false;distanceRecoveryMessage='Iniciando recuperação em lotes…';renderDriverStatistics();
  try{
    if(navigator.locks?.request){
      await navigator.locks.request('entrega-distance-recovery',{ifAvailable:true},async lock=>{
        if(!lock){distanceRecoveryMessage='Já existe uma recuperação em andamento neste navegador.';return}
        await runDistanceRecovery(groups,range,user,location,origin);
      });
    }else await runDistanceRecovery(groups,range,user,location,origin);
  }catch{
    distanceRecoveryMessage='Recuperação interrompida. Os lotes já salvos foram preservados. Tente novamente.';
  }finally{
    distanceRecoveryRunning=false;distanceRecoveryStop=false;
    if(state.cityUser===user&&$('#driverStatsDialog').open)renderDriverStatistics();
  }
}

function renderDistanceStatistics(deliveries){
  const stats=distanceStatistics(deliveries);
  $('#distanceStatsAverage').textContent=formatKm(stats.average);
  $('#distanceStatsCoverage').textContent=stats.located+' de '+stats.total+' · '+distancePercent(stats.located,stats.total);
  $('#distanceStatsOrigin').textContent=stats.origin?'Ponto de partida: '+stats.origin.address:'Cadastre o ponto de partida em Administrador › Cidades.';
  $('#distanceStatsBands').innerHTML=stats.bands.map(band=>'<div class="distance-stat-row"><div class="distance-stat-line"><span><b>'+escapeHtml(band.label)+'</b><small>'+escapeHtml(band.range)+'</small></span><strong>'+(stats.origin?band.count+' · '+distancePercent(band.count,stats.valid):'—')+'</strong></div><div class="payment-stat-track" aria-hidden="true"><span style="width:'+band.share+'%;background:'+band.color+'"></span></div></div>').join('');
  $('#distanceStatsNote').textContent=!stats.origin?'As distâncias ficarão disponíveis após configurar a origem.':(stats.total-stats.valid)+' entrega(s) sem localização válida ficaram fora da média e das faixas.';
  updateDistanceRecovery(deliveries,stats.origin);
}

// Medalhas do período: 40% entregas, 35% eficiência de tempo comparada à faixa
// de distância da cidade e 25% distância média validada. Não usa velocidade nas ruas.
function rankMedian(values){
  if(!values.length)return null;
  const sorted=[...values].sort((a,b)=>a-b),middle=Math.floor(sorted.length/2);
  return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
}
function driverPerformanceRanking(groups,period,config){
  const settings=normalizedDistanceConfig(config),origin=settings?.origin;
  const minimum=period==='day'?3:period==='week'?5:10;
  const medals=new Map();
  if(!origin)return medals;
  const band=km=>km<=settings.near?0:km<=settings.far?1:2;
  const bandTimes=[[],[],[]],samples=new Map();
  let total=0,matched=0;
  for(const [id,deliveries] of groups){
    const rows=[];
    total+=deliveries.length;
    for(const d of deliveries){
      const point=deliveryMapPoint(d);
      if(!point||!d.departure||!d.arrival)continue;
      const km=distanceKm(origin,point),duration=(Date.parse(d.arrival)-Date.parse(d.departure))/1000;
      if(km===null||!Number.isFinite(duration)||duration<=0)continue;
      const distanceBand=band(km);
      rows.push({km,duration,distanceBand});
      bandTimes[distanceBand].push(duration);
      matched++;
    }
    samples.set(id,rows);
  }
  // A referência é a mediana das entregas da mesma faixa; faixas com poucos
  // casos não são usadas para pontuar o tempo. Não premie tempo abaixo da referência.
  const benchmarks=bandTimes.map(values=>values.length>=3?rankMedian(values):null);
  const eligible=[];
  for(const [id,deliveries] of groups){
    const rows=samples.get(id).filter(row=>benchmarks[row.distanceBand]>0);
    if(rows.length<minimum)continue;
    const count=deliveries.length,coverage=rows.length/count;
    const efficiency=rankMedian(rows.map(row=>Math.min(1,benchmarks[row.distanceBand]/row.duration)));
    const avgDistance=rows.reduce((sum,row)=>sum+row.km,0)/rows.length;
    eligible.push({id,count,coverage,valid:rows.length,efficiency,avgDistance});
  }
  if(eligible.length<2)return medals;
  const maxCount=Math.max(...eligible.map(row=>row.count)),maxDistance=Math.max(...eligible.map(row=>row.avgDistance));
  const ranked=eligible.map(row=>({...row,score:40*row.count/maxCount+35*row.efficiency+25*(maxDistance?row.avgDistance/maxDistance:0)}))
    .sort((a,b)=>b.score-a.score||b.count-a.count||b.efficiency-a.efficiency||b.avgDistance-a.avgDistance||String(a.id).localeCompare(String(b.id)));
  ranked.forEach((row,i)=>{
    const provisional=row.coverage<.7||matched/total<.7;
    medals.set(row.id,{...row,rank:i+1,emoji:['🥇','🥈','🥉'][i]||'',provisional});
  });
  return medals;
}
// Posição exibida na lista, isolada por cidade e intervalo de referência.
const DRIVER_RANK_HISTORY_KEY='entrega-ranking-movement-v1';
let driverRankHistoryFallback=[],driverRankStorageUnavailable=false;
function driverRankingMovement(rows,city,period,range){
  const key=JSON.stringify([city,period,range.start.getTime(),range.end.getTime()]);
  const order=rows.map(row=>String(row.id));
  let history=driverRankHistoryFallback;
  if(!driverRankStorageUnavailable)try{
    const raw=localStorage.getItem(DRIVER_RANK_HISTORY_KEY);
    if(raw!==null){
      const saved=JSON.parse(raw);
      if(Array.isArray(saved))history=saved;
    }
  }catch{}
  const previous=history.find(entry=>entry?.key===key&&Array.isArray(entry.order));
  if(previous&&previous.order.length===order.length&&previous.order.every((id,i)=>id===order[i])){
    // Atualizações sem alteração da ordem não apagam o último movimento.
    return new Map((Array.isArray(previous.movements)?previous.movements:[])
      .filter(m=>m&&typeof m.id==='string'&&Number.isInteger(m.from)&&Number.isInteger(m.to)&&m.from>0&&m.to>0&&m.from!==m.to)
      .map(m=>[m.id,m]));
  }
  const oldRanks=new Map((previous?.order||[]).map((id,i)=>[id,i+1]));
  const movements=order.flatMap((id,i)=>{
    const from=oldRanks.get(id),to=i+1;
    return from&&from!==to?[{id,from,to}]:[];
  });
  const entry={key,order,movements};
  driverRankHistoryFallback=[entry,...history.filter(item=>item?.key!==key)].slice(0,100);
  if(!driverRankStorageUnavailable)try{localStorage.setItem(DRIVER_RANK_HISTORY_KEY,JSON.stringify(driverRankHistoryFallback))}catch{driverRankStorageUnavailable=true}
  return new Map(movements.map(m=>[m.id,m]));
}
function driverMovementMarker(movement){
  if(!movement||movement.from===movement.to)return '';
  const up=movement.from>movement.to;
  const title=(up?'Subiu':'Desceu')+' de '+movement.from+'º para '+movement.to+'º lugar na classificação deste período.';
  return '<span class="driver-stat-movement '+(up?'rank-up':'rank-down')+'" role="img" aria-label="'+escapeHtml(title)+'" title="'+escapeHtml(title)+'"></span>';
}
function driverPerformanceName(row,medal,movement){
  const name=escapeHtml(row.name),marker=driverMovementMarker(movement);
  if(!medal?.emoji)return '<strong class="driver-stat-name"><span class="driver-stat-name-text">'+name+'</span>'+marker+'</strong>';
  const score=medal.score.toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1});
  const title=medal.rank+'º lugar · '+score+'/100'+(medal.provisional?' · Ranking provisório':'')+' · '+medal.valid+'/'+medal.count+' entregas com tempo e localização válidos. Pesos: entregas 40%, tempo comparado à faixa de distância 35%, distância média 25%. Não considera horas trabalhadas.';
  return '<strong class="driver-stat-name"><span class="driver-stat-name-text">'+name+'</span><span class="driver-stat-medal" role="img" aria-label="'+escapeHtml(title)+'" title="'+escapeHtml(title)+'">'+medal.emoji+'</span>'+marker+'</strong>';
}

function renderDriverStatistics(){const range=driverStatsRange();if(!range)return;const completed=state.deliveries.filter(delivery=>delivery.driverId&&delivery.departure&&delivery.arrival&&new Date(delivery.arrival)>=range.start&&new Date(delivery.arrival)<range.end);renderPaymentStatistics(completed);renderDistanceStatistics(completed);const groups=new Map(state.drivers.map(driver=>[driver.id,[]]));completed.forEach(delivery=>{groups.get(delivery.driverId)?.push(delivery)});const ranking=driverPerformanceRanking(groups,driverStatsPeriod,state.distanceConfig);const heading=$('#driverStatsHeading');heading.title='Ordem por desempenho; sem amostra suficiente, por quantidade de entregas. Medalhas por desempenho (40% entregas, 35% tempo ajustado à distância, 25% distância). Mínimo de 3 entregas válidas no dia, 5 na semana, 10 no mês; pelo menos dois entregadores elegíveis.';const rows=state.drivers.map(driver=>({id:driver.id,name:driver.name,count:groups.get(driver.id).length,average:averageRouteDuration(groups.get(driver.id)),distance:distanceStatistics(groups.get(driver.id))})).sort((a,b)=>(ranking.get(a.id)?.rank??Infinity)-(ranking.get(b.id)?.rank??Infinity)||b.count-a.count||a.name.localeCompare(b.name,'pt-BR',{sensitivity:'base'}));const movements=driverRankingMovement(rows,state.cityUser,driverStatsPeriod,range);const total=completed.length;const share=count=>total?count/total*100:0;const percentage=count=>share(count).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})+'%';$('#driverStatsTotal').textContent=String(completed.length);$('#driverStatsAverage').textContent=averageRouteDuration(completed);$('#driverStatsRangeLabel').textContent=driverStatsRangeLabel(range);$('#driverStatsList').innerHTML=rows.length?rows.map(row=>'<div class="driver-stat-row"><div class="driver-stat-main">'+driverPerformanceName(row,ranking.get(row.id),movements.get(String(row.id)))+'<span>'+row.count+' '+(row.count===1?'entrega':'entregas')+' · '+percentage(row.count)+'</span></div><div class="driver-stat-track" aria-hidden="true"><span style="width:'+share(row.count)+'%"></span></div><div class="driver-stat-average"><span>Tempo médio em rota</span><strong>'+row.average+'</strong></div><div class="driver-stat-average driver-stat-distance"><span>Distância média <small>('+row.distance.valid+'/'+row.count+')</small></span><strong>'+formatKm(row.distance.average)+'</strong></div></div>').join(''):'<div class="driver-stat-empty">Nenhum entregador cadastrado nesta cidade.</div>'}
function setDriverStatsPeriod(period){driverStatsPeriod=period;const date=$('#driverStatsDate');date.type=period==='month'?'month':'date';date.value=period==='month'?todayKey().slice(0,7):todayKey();$$('.driver-stats-period').forEach(button=>{const selected=button.dataset.statsPeriod===period;button.classList.toggle('active',selected);button.setAttribute('aria-pressed',String(selected))});renderDriverStatistics()}
function openDriverStatistics(){setDriverStatsPeriod('month');$('#driverStatsDialog').showModal()}
function matchesStatFilter(d,key){const waiting=!d.departure,onRoute=!!d.departure&&!d.arrival,hasMethod=methods=>d.payments.some(p=>methods.includes(p.method));switch(key){case 'waiting':return waiting;case 'route':return onRoute;case 'cash-waiting':return waiting&&hasMethod(['Dinheiro']);case 'cash-route':return onRoute&&hasMethod(['Dinheiro']);case 'cardpix-waiting':return waiting&&hasMethod(['Cartão','Pix QR code']);case 'cardpix-route':return onRoute&&hasMethod(['Cartão','Pix QR code']);default:return true}}
function updateDriverSummary(){const box=$('#driverSummary');if(!box)return;const query=normalizeSearch(activeFilter);if(query.length<2){box.hidden=true;box.replaceChildren();return}const matches=state.drivers.filter(driver=>{const name=normalizeSearch(driver.name);return name.startsWith(query)||name.includes(' '+query)});if(matches.length!==1){box.hidden=true;box.replaceChildren();return}const driver=matches[0],range=selectedPeriodRange(),deliveries=state.deliveries.filter(d=>d.driverId===driver.id&&!!d.departure&&!d.arrival&&isInSelectedPeriod(d.createdAt,range)&&(!activeStatFilter||matchesStatFilter(d,activeStatFilter))),cash=deliveries.reduce((sum,d)=>sum+d.payments.filter(p=>p.method==='Dinheiro').reduce((part,p)=>part+num(p.changeFor),0),0),vouchers=deliveries.flatMap(d=>d.payments.filter(p=>['Cartão','Pix QR code'].includes(p.method)&&num(p.value)>0)),voucherTotal=vouchers.reduce((sum,p)=>sum+num(p.value),0);const cashInfo=cash>0?'<span>Dinheiro a entregar: <strong>'+money(cash)+'</strong></span>':'',voucherInfo=vouchers.length?'<span>Comprovantes Cartão/PIX QR: <strong>'+vouchers.length+'</strong> · Soma: <strong>'+money(voucherTotal)+'</strong></span>':'';box.innerHTML=(cashInfo||voucherInfo)?'<span class="driver-summary-name">'+escapeHtml(driver.name)+'</span>'+cashInfo+voucherInfo:'<span class="driver-summary-name">Sem registro de rota</span>';box.hidden=false} function render(){ hideAddressHoverTooltip();$('#cityName').textContent=state.city; $('#configCity').value=state.city; $('#cityUser').value=state.cityUser; $('#mapCity').value=state.mapCity;$('#cityMapLocation').value=state.mapCity;renderDistanceSettings();const deleteCityButton=$('#deleteCityProfile');if(deleteCityButton){deleteCityButton.disabled=state.cityUser===defaults.cityUser;deleteCityButton.title=deleteCityButton.disabled?'O perfil padrão Crateús não pode ser excluído.':'Excluir este usuário e os dados do perfil'} $('#mapToggle').checked=state.mapEnabled; const profiles=profileList();const cp=$('#cityProfile');cp.innerHTML='';[{user:state.cityUser,city:state.city},...profiles.filter(p=>p.user!==state.cityUser)].forEach(p=>{const o=document.createElement('option');o.value=p.user;o.textContent=`${p.city} · ${p.user}`;cp.append(o)});cp.value=state.cityUser; $('#todayLabel').textContent=new Intl.DateTimeFormat('pt-BR',{weekday:'long',day:'2-digit',month:'long'}).format(new Date());$('#deliveryPeriodLabel').textContent=periodViewLabel();
 $$('.stat-filter-button').forEach(button=>{const selected=button.dataset.statFilter===activeStatFilter;button.classList.toggle('selected',selected);button.setAttribute('aria-pressed',String(selected))});const tbody=$('#deliveryRows');$$('.delivery-row').forEach(closeAddressSuggestions);tbody.innerHTML=''; const range=selectedPeriodRange(); const items=[...state.deliveries].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).filter(d=>isInSelectedPeriod(d.createdAt,range)).filter(d=>!activeStatFilter||matchesStatFilter(d,activeStatFilter)).filter(d=>!activeFilter||`${d.address} ${driverLabel(d.driverId)}`.toLowerCase().includes(activeFilter));
 items.forEach(d=>tbody.append(renderRow(d))); $('#rowCount').textContent=items.length; $('#emptyState').style.display=items.length?'none':'block'; renderDrivers(); updateStats();updateDriverSummary();
}
// Atribuição local: o lembrete não aciona a sincronização na nuvem.
function assignDeliveryDriver(delivery,driverId){
  if(!delivery||delivery.departure||delivery.arrival||delivery.driverId===driverId)return;
  delivery.driverId=driverId;
  window.dispatchEvent(new CustomEvent('delivery-driver-assigned',{detail:{
    cityUser:state.cityUser,id:delivery.id,driverId,assignedAt:Date.now()
  }}));
}
function driverLabel(id){return state.drivers.find(x=>x.id===id)?.name||''}
function closeDriverMenus(){document.querySelectorAll('.driver-select-menu').forEach(menu=>menu.remove());document.querySelectorAll('.driver-select-trigger[aria-expanded="true"]').forEach(trigger=>trigger.setAttribute('aria-expanded','false'))}if(!document.documentElement.dataset.driverMenuHandlers){document.addEventListener('click',event=>{if(event.target.closest('.driver-select-trigger,.driver-select-menu'))return;closeDriverMenus()});document.addEventListener('keydown',event=>{if(event.key==='Escape')closeDriverMenus()});window.addEventListener('scroll',closeDriverMenus,true);window.addEventListener('resize',closeDriverMenus);document.documentElement.dataset.driverMenuHandlers='true'}
function renderRow(d){const row=$('#deliveryTemplate').content.firstElementChild.cloneNode(true);row.dataset.id=d.id;row.querySelector('.address-input').placeholder='Digite o endereço da entrega';row.querySelector('.date-primary').textContent=localDate(d.createdAt);row.querySelector('.date-time').textContent=new Date(d.createdAt).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});row.querySelector('.address-input').value=d.address||'';refreshAddressPointBadge(row,d);if(d.note){const n=row.querySelector('.note-button');n.textContent=`✎ ${d.note.slice(0,18)}${d.note.length>18?'…':''}`;n.title=d.note}
 const val=row.querySelector('.delivery-value');val.value=inputMoney(d.deliveryValue);attachCurrencyMask(val);
 const sel=row.querySelector('.driver-select'),sortDrivers=(a,b)=>a.name.localeCompare(b.name,'pt-BR',{sensitivity:'base'}),regularDrivers=state.drivers.filter(x=>!x.outsourced).sort(sortDrivers),outsourcedDrivers=state.drivers.filter(x=>x.outsourced).sort(sortDrivers);regularDrivers.forEach(x=>{const o=document.createElement('option');o.value=x.id;o.textContent=x.name;sel.append(o)});if(regularDrivers.length&&outsourcedDrivers.length){const divider=document.createElement('option');divider.disabled=true;divider.textContent='──────────────';sel.append(divider)}outsourcedDrivers.forEach(x=>{const o=document.createElement('option');o.value=x.id;o.textContent=x.name+' · terc.';sel.append(o)});sel.value=d.driverId||'';const driverWrap=document.createElement('div');driverWrap.className='driver-select-wrap';sel.parentNode.insertBefore(driverWrap,sel);driverWrap.append(sel);sel.classList.add('driver-select-native');sel.setAttribute('aria-hidden','true');sel.tabIndex=-1;const trigger=document.createElement('button');trigger.type='button';trigger.className='driver-select-trigger';trigger.setAttribute('aria-haspopup','menu');trigger.setAttribute('aria-expanded','false');const triggerLabel=document.createElement('span');const caret=document.createElement('span');caret.className='driver-select-caret';caret.textContent='▾';trigger.append(triggerLabel,caret);driverWrap.append(trigger);const menu=document.createElement('div');menu.className='driver-select-menu';menu.setAttribute('role','menu');const syncTrigger=()=>{const selected=state.drivers.find(x=>x.id===sel.value);triggerLabel.textContent=selected?selected.name+(selected.outsourced?' · terc.':''):'Selecionar';trigger.disabled=sel.disabled};const addDriverOption=driver=>{const line=document.createElement('div');line.className='driver-menu-row';const choose=document.createElement('button');choose.type='button';choose.className='driver-menu-option'+(driver.id===sel.value?' selected':'');choose.setAttribute('role','menuitem');choose.textContent=driver.name+(driver.outsourced?' · terc.':'');choose.onclick=event=>{event.stopPropagation();if(d.departure)return;sel.value=driver.id;sel.dispatchEvent(new Event('change',{bubbles:true}));syncTrigger();closeDriverMenus()};line.append(choose);if(driver.outsourced){const remove=document.createElement('button');remove.type='button';remove.className='driver-select-trash';remove.textContent='🗑';remove.title='Excluir '+driver.name;remove.setAttribute('aria-label','Excluir terceirizado '+driver.name);remove.onclick=async event=>{event.stopPropagation();closeDriverMenus();await removeOutsourcedDriver(driver.id)};line.append(remove)}menu.append(line)};regularDrivers.forEach(addDriverOption);if(regularDrivers.length&&outsourcedDrivers.length){const divider=document.createElement('div');divider.className='driver-menu-divider';divider.setAttribute('role','separator');menu.append(divider)}outsourcedDrivers.forEach(addDriverOption);const addDriver=document.createElement('button');addDriver.type='button';addDriver.className='driver-menu-add';addDriver.setAttribute('role','menuitem');addDriver.textContent='+ Add Terceirizado';addDriver.onclick=async event=>{event.stopPropagation();closeDriverMenus();await requestOutsourcedDriver(d.id)};menu.append(addDriver);syncTrigger();trigger.addEventListener('click',event=>{event.stopPropagation();if(menu.isConnected){closeDriverMenus();return}closeDriverMenus();document.body.append(menu);const rect=trigger.getBoundingClientRect();menu.style.minWidth=Math.max(rect.width,210)+'px';menu.style.left='0px';menu.style.top='0px';const height=Math.min(menu.scrollHeight,320),left=Math.max(8,Math.min(rect.left,window.innerWidth-menu.offsetWidth-8)),top=rect.bottom+4+height>window.innerHeight?Math.max(8,rect.top-height-4):rect.bottom+4;menu.style.left=left+'px';menu.style.top=top+'px';trigger.setAttribute('aria-expanded','true')});sel.addEventListener('change',syncTrigger);
 paintPayments(row,d); stampRow(row,d); return row;
}
const paymentMethods = ['Dinheiro','Cartão','Pix QR code','Pix pago','Pago'];

function paymentMethodUsed(payments, method, except) {
  return payments.some(payment => payment !== except && payment.method === method);
}

function paintPayments(row,d){const box=row.querySelector('.payment-lines');box.innerHTML='';d.payments.forEach((p,i)=>{const line=document.createElement('div');line.className='payment-line';line.innerHTML=`<select aria-label="Meio de pagamento">${paymentMethods.map(method=>'<option>'+method+'</option>').join('')}</select><input class="payment-amount" aria-label="Valor pago" inputmode="numeric"><span class="change-info"></span>${i>0?'<button class="remove-pay" title="Remover pagamento">×</button>':''}`;const methodSelect=line.querySelector('select');methodSelect.value=p.method;for(const option of methodSelect.options){option.disabled=option.value!==p.method&&paymentMethodUsed(d.payments,option.value,p)}const amount=line.querySelector('.payment-amount');amount.value=inputMoney(p.value);attachCurrencyMask(amount);updateChangeInfo(line,p);const fillPaymentFromDelivery=()=>{const otherPayments=d.payments.some((other,index)=>index!==i&&num(other.value)>0);if(num(d.deliveryValue)>0&&!otherPayments){p.value=num(d.deliveryValue);p.autoDeliveryValue=true;amount.value=inputMoney(p.value);if(p.method==='Dinheiro'&&(p.autoChangeFor||num(p.changeFor)===0)){p.changeFor=p.value;p.autoChangeFor=true;const changeInput=line.querySelector('.change-for');if(changeInput)changeInput.value=inputMoney(p.changeFor)}updateChangeInfo(line,p);updatePaymentTotalWarning(row,d);persist()}};amount.addEventListener('focus',fillPaymentFromDelivery);amount.addEventListener('click',fillPaymentFromDelivery);methodSelect.addEventListener('change',()=>{if(paymentMethodUsed(d.payments,methodSelect.value,p)){methodSelect.value=p.method;return}p.method=methodSelect.value;paintPayments(row,d);persist()});amount.addEventListener('input',()=>{p.value=num(amount.value);p.autoDeliveryValue=false;if(p.method==='Dinheiro'&&(p.autoChangeFor||num(p.changeFor)===0)){p.changeFor=p.value;p.autoChangeFor=true;const changeInput=line.querySelector('.change-for');if(changeInput)changeInput.value=inputMoney(p.changeFor)}updateChangeInfo(line,p);updatePaymentTotalWarning(row,d);persist()});amount.addEventListener('blur',()=>amount.value=inputMoney(p.value));line.querySelector('.remove-pay')?.addEventListener('click',()=>{d.payments.splice(i,1);paintPayments(row,d);persist()});if(p.method==='Dinheiro'){const change=document.createElement('input');change.className='change-for';change.setAttribute('aria-label','Valor entregue para troco');change.inputMode='numeric';if(num(p.changeFor)===0&&num(p.value)>0){p.changeFor=num(p.value);p.autoChangeFor=true}change.value=inputMoney(p.changeFor);change.title='Digite quanto o cliente entregou';attachCurrencyMask(change);line.append(change);const fillChangeFromPayment=()=>{if(num(p.changeFor)===0&&num(p.value)>0){p.changeFor=num(p.value);change.value=inputMoney(p.value);change.setSelectionRange(0,change.value.length);updateChangeInfo(line,p);persist()}};change.addEventListener('focus',fillChangeFromPayment);change.addEventListener('click',fillChangeFromPayment);change.addEventListener('input',()=>{p.changeFor=num(change.value);p.autoChangeFor=false;updateChangeInfo(line,p);persist()});change.addEventListener('blur',()=>change.value=inputMoney(p.changeFor))};box.append(line)});updatePaymentTotalWarning(row,d)}
function stampRow(row,d){const ds=row.querySelector('.departure-stamp'),as=row.querySelector('.arrival-stamp');ds.textContent=d.departure?localTime(d.departure):'';as.textContent=d.arrival?localTime(d.arrival):'';ds.hidden=!d.departure;as.hidden=!d.arrival;ds.classList.toggle('registered-time',!!d.departure);as.classList.toggle('registered-time',!!d.arrival);const dep=row.querySelector('.departure'),arr=row.querySelector('.arrival');dep.hidden=!!d.departure;arr.hidden=!!d.arrival;arr.disabled=!d.departure||!!d.arrival;const routeLocked=!!d.departure;if(routeLocked&&row.querySelector('.driver-select-trigger[aria-expanded="true"]'))closeDriverMenus();row.querySelectorAll('.address-input,.delivery-value,.payment-lines select,.payment-lines input,.payment-lines button,.add-payment,.driver-select,.driver-select-trigger').forEach(control=>{control.disabled=routeLocked});const suggestions=getAddressSuggestionBox(row);if(routeLocked&&suggestions){closeAddressSuggestions(row);suggestions.replaceChildren()}const badge=row.querySelector('.duration-badge');const mins=d.departure?(d.arrival?Math.floor((new Date(d.arrival)-new Date(d.departure))/60000):Math.floor((Date.now()-new Date(d.departure))/60000)):null;if(mins===null){badge.className='duration-badge waiting';badge.textContent='Aguardando'}else{const span=mins<=15?'green':mins<=30?'blue':mins<=45?'yellow':mins<60?'orange':'red';badge.className='duration-badge '+span;badge.textContent=formatDuration(mins)+(d.arrival?'':' · em rota')}}
function formatDuration(m){return m>=60?`${Math.floor(m/60)}h ${String(m%60).padStart(2,'0')}min`:`${m} min`}
function renderDrivers(){const box=$('#driverList');box.innerHTML='';state.drivers.slice().sort((a,b)=>a.name.localeCompare(b.name,'pt-BR',{sensitivity:'base'})).forEach(d=>{const el=document.createElement('div');el.className='driver-item';el.innerHTML=`<span>${escapeHtml(d.name)}<span class="driver-kind">${d.outsourced?'Terceirizado':'Cadastrado'}</span></span><button class="driver-remove">Remover</button>`;el.querySelector('button').onclick=()=>{state.drivers=state.drivers.filter(x=>x.id!==d.id);persist();render()};box.append(el)});if(!state.drivers.length)box.innerHTML='<div class="driver-item" style="color:#91a097">Nenhum entregador cadastrado ainda.</div>'}
function renderLogin(){$('#cityPicker').open=false;const box=$('#cityChoices'),profiles=profileList();if(!profiles.some(p=>p.user===defaults.cityUser))profiles.unshift({user:defaults.cityUser,city:defaults.city});box.innerHTML='';profiles.forEach(p=>{const b=document.createElement('button');b.className='city-choice';b.innerHTML=`<span>${escapeHtml(p.city)}</span><span>→</span>`;b.onclick=()=>enterCity(p.user);box.append(b)});if(!profiles.length)box.innerHTML='<p class="login-hint">Nenhuma cidade cadastrada. Entre como administrador.</p>'}
function enterCity(user){state=loadState(user);rememberLocalDeliveries();tabRefreshPending=false;saveActiveSession('city',user);$('#loginScreen').hidden=true;$('#appWorkspace').hidden=false;render();setConnectivity()}
async function passwordHash(value){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('')}

const sharedAdminKey = 'entrega-admin-drive-verifier';
const localAdminKey = 'entrega-admin-pass-hash';

function isSharedAdminVerifier(value) {
  return value?.version === 1 && /^[0-9a-f]{32}$/.test(value.salt) && /^[0-9a-f]{64}$/.test(value.hash);
}

function sharedAdminVerifier() {
  try {
    const value = JSON.parse(localStorage.getItem(sharedAdminKey));
    return isSharedAdminVerifier(value) ? value : null;
  } catch {
    return null;
  }
}

async function deriveAdminVerifier(password, salt) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  const bytes = Uint8Array.from(salt.match(/../g), pair => parseInt(pair,16));
  const bits = await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:bytes,iterations:600000},key,256);
  return Array.from(new Uint8Array(bits),byte => byte.toString(16).padStart(2,'0')).join('');
}

function configureAdminLogin() {
  const shared = sharedAdminVerifier();
  const configured = shared || localStorage.getItem(localAdminKey);
  $('#adminPassLabel').firstChild.textContent = configured ? 'Senha do administrador' : 'Crie uma senha de administrador neste navegador';
  $('#confirmPassLabel').hidden = Boolean(configured);
  $('#submitAdminLogin').textContent = configured ? 'Entrar' : 'Definir senha e entrar';
  $('#resetAdminPassword').hidden = !configured || Boolean(shared);
  $('#adminLoginHint').textContent = shared ? 'Use a mesma senha de administrador configurada no Drive.' : '';
}

















function appMessage(options){return new Promise(resolve=>{const kind=options.kind||'alert',dialog=$('#messageDialog'),title=$('#messageTitle'),text=$('#messageText'),inputWrap=$('#messageInputWrap'),inputLabel=$('#messageInputLabel'),textInput=$('#messageInput'),passwordWrap=$('#messagePasswordWrap'),passwordInput=$('#messagePasswordInput'),cancel=$('#messageCancel'),confirm=$('#messageConfirm'),close=$('#messageClose');if(!dialog){resolve(kind==='prompt'?null:kind==='confirm'?false:true);return}const isPrompt=kind==='prompt',isPassword=isPrompt&&options.inputType==='password',activeInput=isPassword?passwordInput:textInput;let settled=false;const finish=value=>{if(settled)return;settled=true;textInput.value='';passwordInput.value='';dialog.classList.remove('password-dialog');dialog.close();resolve(value)};dialog.classList.toggle('password-dialog',isPassword);title.textContent=options.title||({alert:'Aviso',confirm:'Confirmação',prompt:'Observação'}[kind]);text.textContent=String(options.message||'');inputWrap.hidden=!isPrompt||isPassword;passwordWrap.hidden=!isPassword;inputLabel.textContent=options.inputLabel||'Observação';textInput.value=isPrompt&&!isPassword?(options.value||''):'';textInput.placeholder=options.inputPlaceholder||'Digite sua observação';passwordInput.value=isPassword?(options.value||''):'';passwordInput.placeholder=options.inputPlaceholder||'Digite sua senha';passwordInput.autocomplete=options.autocomplete||'current-password';cancel.hidden=kind==='alert';cancel.textContent=options.cancelLabel||'Cancelar';confirm.textContent=options.confirmLabel||(kind==='alert'?'Entendi':kind==='prompt'?'Salvar':'Confirmar');close.onclick=()=>finish(kind==='alert'?true:kind==='confirm'?false:null);cancel.onclick=()=>finish(kind==='confirm'?false:null);confirm.onclick=()=>finish(isPrompt?activeInput.value:true);dialog.oncancel=event=>{event.preventDefault();finish(kind==='alert'?true:kind==='confirm'?false:null)};activeInput.onkeydown=event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();confirm.click()}};dialog.showModal();(isPrompt?activeInput:confirm).focus()})}
function appAlert(message,title){return appMessage({kind:'alert',title:title||'Aviso',message:String(message)})}
function appConfirm(message,title){return appMessage({kind:'confirm',title:title||'Confirmar',message:String(message)})}
function appPrompt(message,value,title,options={}){return appMessage({kind:'prompt',title:title||'Observação',message:String(message),value:value||'',...options})}
function updateStats(){if($('#driverStatsDialog')?.open)renderDriverStatistics();const range=selectedPeriodRange(),day=state.deliveries.filter(d=>isInSelectedPeriod(d.createdAt,range)),waiting=day.filter(d=>!d.departure),onRoute=day.filter(d=>d.departure&&!d.arrival),paymentSum=(deliveries,methods)=>deliveries.reduce((sum,d)=>sum+d.payments.filter(p=>methods.includes(p.method)).reduce((subtotal,p)=>subtotal+num(p.value),0),0),cashToBring=deliveries=>deliveries.reduce((sum,d)=>sum+d.payments.filter(p=>p.method==='Dinheiro').reduce((part,p)=>part+(num(p.changeFor)||num(p.value)),0),0);$('#statCount').textContent=waiting.length;$('#statOnRoute').textContent=onRoute.length;$('#statCashWaiting').textContent=money(cashToBring(waiting));$('#statCardPixWaiting').textContent=money(paymentSum(waiting,['Cartão','Pix QR code']));$('#statCashRoute').textContent=money(cashToBring(onRoute));$('#statCardPixRoute').textContent=money(paymentSum(onRoute,['Cartão','Pix QR code']));$('#reportCount').textContent=state.deliveries.length;$('#reportTotal').textContent=money(state.deliveries.reduce((a,d)=>a+num(d.deliveryValue),0));const fin=state.deliveries.filter(d=>d.departure&&d.arrival);$('#reportAverage').textContent=fin.length?formatDuration(Math.round(fin.reduce((a,d)=>a+(new Date(d.arrival)-new Date(d.departure))/60000,0)/fin.length)):'—';const by={};state.deliveries.forEach(d=>d.payments.forEach(p=>by[p.method]=(by[p.method]||0)+num(p.value)));$('#paymentBreakdown').innerHTML=Object.entries(by).map(([k,v])=>`<span style="display:inline-block;margin:0 18px 10px 0">${escapeHtml(k)}: <b>${money(v)}</b></span>`).join('')||'Sem pagamentos registrados.'}
function addDelivery(){activeFilter='';activeStatFilter='';viewPeriod='day';const search=$('#filterInput');if(search)search.value='';const d={id:crypto.randomUUID(),createdAt:new Date().toISOString(),address:'',addressPoint:null,deliveryValue:0,payments:[],driverId:'',departure:null,arrival:null,note:'',city:state.city};state.deliveries.unshift(d);persist();render();const row=$(`[data-id="${d.id}"]`);row?.classList.add('new-row');row?.querySelector('.address-input').focus()}
function getDelivery(row){return state.deliveries.find(d=>d.id===row.dataset.id)}
function saveInput(row){const d=getDelivery(row);if(!d)return;d.address=row.querySelector('.address-input').value.trim();if(d.addressPoint&&!deliveryMapPoint(d))d.addressPoint=null;if(!d.addressPoint&&row._selectedAddressPoint&&locationAddressKey(row._selectedAddressPoint.address)===locationAddressKey(d.address))d.addressPoint=row._selectedAddressPoint;refreshAddressPointBadge(row,d);d.deliveryValue=num(row.querySelector('.delivery-value').value);if(d.payments.length===0&&d.deliveryValue>0){d.payments.push({method:'Dinheiro',value:d.deliveryValue,changeFor:0,autoDeliveryValue:true});paintPayments(row,d)}else if(d.payments.length===1&&(d.payments[0].autoDeliveryValue||d.payments[0].value===0)&&d.deliveryValue>0){d.payments[0].value=d.deliveryValue;d.payments[0].autoDeliveryValue=true;paintPayments(row,d)}updatePaymentTotalWarning(row,d);persist()}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
const statFilterKeys=['waiting','route','cash-waiting','cash-route','cardpix-waiting','cardpix-route'];$$('.stat-filter-button').forEach((button,index)=>{button.dataset.statFilter=statFilterKeys[index];button.addEventListener('click',()=>{activeStatFilter=activeStatFilter===button.dataset.statFilter?'':button.dataset.statFilter;render()})});
const routeStatusCard=$('#statOnRoute')?.closest('.stat-filter-button');let routeStatusTimer=null;let routeStatusPanel=null;if(routeStatusCard){routeStatusPanel=document.createElement('div');routeStatusPanel.id='routeDriverStatus';routeStatusPanel.className='route-driver-status';routeStatusPanel.setAttribute('role','status');routeStatusPanel.hidden=true;document.body.append(routeStatusPanel);const hideRouteStatus=()=>{clearTimeout(routeStatusTimer);routeStatusPanel.hidden=true};const showRouteStatus=()=>{clearTimeout(routeStatusTimer);routeStatusTimer=setTimeout(()=>{const range=selectedPeriodRange(),counts=new Map();state.deliveries.filter(d=>d.departure&&!d.arrival&&isInSelectedPeriod(d.createdAt,range)).forEach(d=>counts.set(d.driverId,(counts.get(d.driverId)||0)+1));const drivers=state.drivers.filter(driver=>(counts.get(driver.id)||0)>0).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));routeStatusPanel.innerHTML='<strong>Entregas em rota por entregador</strong>'+(drivers.length?'<ul>'+drivers.map(driver=>{const count=counts.get(driver.id)||0;return '<li><span>'+escapeHtml(driver.name)+'</span><b>'+count+' '+(count===1?'entrega':'entregas')+'</b></li>'}).join('')+'</ul>':'<p>Nenhuma entrega em rota.</p>');routeStatusPanel.hidden=false;const rect=routeStatusCard.getBoundingClientRect(),width=Math.min(300,window.innerWidth-24),left=Math.max(12,Math.min(rect.left,window.innerWidth-width-12));routeStatusPanel.style.width=width+'px';routeStatusPanel.style.left=left+'px';const height=routeStatusPanel.offsetHeight,below=rect.bottom+8,top=below+height<=window.innerHeight-12?below:Math.max(12,rect.top-height-8);routeStatusPanel.style.top=top+'px'},1000)};routeStatusCard.addEventListener('mouseenter',showRouteStatus);routeStatusCard.addEventListener('mouseleave',hideRouteStatus);routeStatusCard.addEventListener('focus',showRouteStatus);routeStatusCard.addEventListener('blur',hideRouteStatus);window.addEventListener('resize',hideRouteStatus)}
$('#addDelivery').onclick=addDelivery;
let addressHoverTimer=null,addressTooltip=null;
function hideAddressHoverTooltip(){
  clearTimeout(addressHoverTimer);addressHoverTimer=null;
  if(addressTooltip){addressTooltip.remove();addressTooltip=null}
}
function positionAddressTooltip(tip,anchor,center=false){
  document.body.append(tip);
  const fieldRect=anchor.getBoundingClientRect(),tipRect=tip.getBoundingClientRect();
  const preferredLeft=center?fieldRect.left+(fieldRect.width-tipRect.width)/2:fieldRect.left;
  const left=Math.max(8,Math.min(preferredLeft,window.innerWidth-tipRect.width-8));
  const top=fieldRect.top-tipRect.height-8>=8?fieldRect.top-tipRect.height-8:Math.min(window.innerHeight-tipRect.height-8,fieldRect.bottom+8);
  tip.style.left=left+'px';tip.style.top=Math.max(8,top)+'px';
  addressTooltip=tip;
}
function showAddressHoverTooltip(input){
  hideAddressHoverTooltip();
  addressHoverTimer=setTimeout(()=>{
    const row=input.closest('tr'),full=String(getDelivery(row)?.address||input.value||'').trim();
    if(!full||!input.isConnected||document.activeElement===input||document.querySelector('.suggestions.show'))return;
    const tip=document.createElement('div');tip.className='address-hover-tooltip';tip.textContent=full;
    positionAddressTooltip(tip,input);
  },500);
}
function showAddressStatusTooltip(marker){
  hideAddressHoverTooltip();
  if(!marker.isConnected||marker.hidden||!['valid','unverified'].includes(marker.dataset.status))return;
  const valid=marker.dataset.status==='valid';
  const tip=document.createElement('div');
  tip.className='address-hover-tooltip address-status-tooltip';
  tip.dataset.status=marker.dataset.status;tip.setAttribute('role','tooltip');
  const heading=document.createElement('strong');
  heading.textContent=valid?'Endereço válido para as estatísticas':'Endereço não válido para as estatísticas';
  const description=document.createElement('small');
  description.textContent=valid?'Localização confirmada no mapa. Entra no cálculo de distância.':'Localização não confirmada. Não entra no cálculo de distância.';
  tip.append(heading,description);
  positionAddressTooltip(tip,marker,true);
}
const addressHoverTarget=target=>target?.closest?.('.address-location-status,.address-input');
$('#deliveryRows').addEventListener('focusin',e=>{if(e.target.matches('.address-input'))hideAddressHoverTooltip()});
$('#deliveryRows').addEventListener('pointerover',e=>{
  const target=addressHoverTarget(e.target);
  if(!target||addressHoverTarget(e.relatedTarget)===target)return;
  if(target.matches('.address-location-status'))showAddressStatusTooltip(target);
  else showAddressHoverTooltip(target);
});
$('#deliveryRows').addEventListener('pointerout',e=>{
  const target=addressHoverTarget(e.target);
  if(target&&addressHoverTarget(e.relatedTarget)!==target)hideAddressHoverTooltip();
});
window.addEventListener('scroll',hideAddressHoverTooltip,true);
window.addEventListener('resize',hideAddressHoverTooltip);
$('#deliveryRows').addEventListener('input',e=>{const row=e.target.closest('tr');if(!row)return;const d=getDelivery(row);if(e.target.matches('.address-input')){hideAddressHoverTooltip();d.address=e.target.value;if(row._selectedAddressPoint&&locationAddressKey(row._selectedAddressPoint.address)!==locationAddressKey(d.address))row._selectedAddressPoint=null;if(d.addressPoint&&!deliveryMapPoint(d))d.addressPoint=null;refreshAddressPointBadge(row,d);persist();showAddressSuggestions(row,e.target.value)}if(e.target.matches('.delivery-value')){formatCurrencyInput(e.target);d.deliveryValue=num(e.target.value);if(d.payments.length===0&&d.deliveryValue>0){d.payments.push({method:'Dinheiro',value:d.deliveryValue,changeFor:0,autoDeliveryValue:true});paintPayments(row,d)}else if(d.payments.length===1&&(d.payments[0].autoDeliveryValue||d.payments[0].value===0)){d.payments[0].value=d.deliveryValue;d.payments[0].autoDeliveryValue=true;const pay=row.querySelector('.payment-amount');if(pay)pay.value=inputMoney(d.deliveryValue);if(d.payments[0].method==='Dinheiro'&&(d.payments[0].autoChangeFor||num(d.payments[0].changeFor)===0)){d.payments[0].changeFor=d.deliveryValue;d.payments[0].autoChangeFor=true;const received=row.querySelector('.change-for');if(received)received.value=inputMoney(d.payments[0].changeFor)}updateChangeInfo(row.querySelector('.payment-line'),d.payments[0])}updatePaymentTotalWarning(row,d);persist()} });
$('#deliveryRows').addEventListener('change',e=>{const row=e.target.closest('tr');if(!row)return;const d=getDelivery(row);if(e.target.matches('.driver-select')){if(d.departure){e.target.value=d.driverId||'';return}assignDeliveryDriver(d,e.target.value);persist()}if(e.target.matches('.address-input'))saveInput(row)});
$('#deliveryRows').addEventListener('focusout',e=>{if(e.target.matches('.address-input')){const row=e.target.closest('tr');if(row){saveInput(row);setTimeout(()=>{const box=getAddressSuggestionBox(row);if(!box.contains(document.activeElement))closeAddressSuggestions(row)},220)}}if(e.target.matches('.delivery-value'))e.target.value=inputMoney(num(e.target.value))});
async function registerDeliveryDeparture(d,row){
  if(!d||d.departure||d.arrival)return;

  const addressInput = row?.querySelector('.address-input');
  const address = String(addressInput?.value ?? d.address ?? '').trim();
  if (!address) {
    await appAlert('Digite o endereço da entrega antes de registrar a saída.');
    addressInput?.focus();
    return;
  }
  if(d.payments.some(payment=>paymentMethodUsed(d.payments,payment.method,payment))){await appAlert('Selecione formas de pagamento diferentes para registrar a saída.');return}if(!d.driverId){await appAlert('Selecione um entregador antes de registrar a saída.');return}if(!d.payments.length||d.payments.some(p=>num(p.value)<=0)){await appAlert('Preencha o valor de todas as opções de pagamento antes de registrar a saída.');return}const paymentError=row?.querySelector('.payment-total-warning:not([hidden]),.change-info.change-error:not([hidden])'),receivedLessThanPaid=d.payments.some(p=>p.method==='Dinheiro'&&Math.round(num(p.changeFor)*100)<Math.round(num(p.value)*100));if(paymentError||receivedLessThanPaid){await appAlert('Corrija os erros de pagamento antes de registrar a saída.');return}const deliveryCents=Math.round(num(d.deliveryValue)*100),paymentCents=Math.round(d.payments.reduce((sum,p)=>sum+num(p.value),0)*100);if(paymentCents!==deliveryCents){const difference=deliveryCents-paymentCents;await appAlert(`Não é possível registrar a saída: a soma dos pagamentos não corresponde ao valor da entrega. Entrega: ${money(deliveryCents/100)} · Pagamentos: ${money(paymentCents/100)} · ${difference>0?`faltam ${money(difference/100)}`:`excedem em ${money(-difference/100)}`}.`);return}d.address=address;if(!deliveryMapPoint(d)&&row?._selectedAddressPoint&&locationAddressKey(row?._selectedAddressPoint.address)===locationAddressKey(d.address))d.addressPoint=row?._selectedAddressPoint;if(row)refreshAddressPointBadge(row,d);d.departure=new Date().toISOString();if(row)stampRow(row,d);persist();window.dispatchEvent(new Event('delivery-cloud-update'))
}
$('#deliveryRows').addEventListener('click',async e=>{const row=e.target.closest('tr');if(!row)return;const d=getDelivery(row);if (e.target.matches('.address-input')) {
  if (d && !d.departure && !e.target.disabled && e.target.value.trim()) e.target.select();
  return;
}
if(e.target.matches('.add-payment')){if(d.payments.length>=2){await appAlert('É possível registrar até dois meios de pagamento nesta entrega.');return}d.payments.forEach(p=>p.autoDeliveryValue=false);const lastMethod = d.payments.at(-1)?.method;const nextIndex = (paymentMethods.indexOf(lastMethod)+1)%paymentMethods.length;const method = paymentMethods[nextIndex];d.payments.push({method,value:Math.max(0,d.deliveryValue-d.payments.reduce((a,p)=>a+num(p.value),0)),changeFor:0,autoDeliveryValue:false});paintPayments(row,d);persist()}if(e.target.matches('.departure')){await registerDeliveryDeparture(d,row)}if(e.target.matches('.arrival')){d.arrival=new Date().toISOString();stampRow(row,d);persist();window.dispatchEvent(new Event('delivery-cloud-update'))}if(e.target.matches('.note-button')){const v=await appPrompt('Observação da entrega:',d.note||'','Observação da entrega');if(v!==null){d.note=v;e.target.textContent=v?`✎ ${v.slice(0,18)}${v.length>18?'…':''}`:'＋ Observação';e.target.title=v;persist()}}if(e.target.matches('.row-menu')){if(await appConfirm('Excluir este registro de entrega?')){state.deliveries=state.deliveries.filter(x=>x.id!==d.id);persist();render();window.dispatchEvent(new Event('delivery-cloud-update'))}}});
const geoTimers=new WeakMap(),geoRequests=new WeakMap(),geoCache=new Map();function normalizeSearch(value){return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()}
















function getAddressSuggestionBox(row){return row._suggestionBox||(row._suggestionBox=row.querySelector('.suggestions'))}
function positionAddressSuggestions(row, reveal = false) {
  const box = getAddressSuggestionBox(row);
  const input = row.querySelector('.address-input');
  if (!box || !input || !row.isConnected) return;
  let rect = input.getBoundingClientRect();
  const width = Math.min(Math.max(320, rect.width), window.innerWidth-20);
  const maxHeight = Math.min(520, window.innerHeight-24);
  box.style.width = width+'px';
  if (reveal) {
    const desiredHeight = Math.min(box.scrollHeight+2, maxHeight, 200);
    const shortfall = rect.bottom+16+desiredHeight-window.innerHeight;
    const scroll = Math.ceil(Math.min(shortfall, rect.top-80));
    if (scroll > 0) {
      window.scrollBy({top:scroll, behavior:'instant'});
      rect = input.getBoundingClientRect();
    }
  }
  box.style.left = Math.max(10,Math.min(rect.left,window.innerWidth-width-10))+'px';
  box.style.top = (rect.bottom+6)+'px';
  box.style.maxHeight = Math.max(0,Math.min(maxHeight,window.innerHeight-rect.bottom-16))+'px';
}

function openAddressSuggestions(row) {
  const box = getAddressSuggestionBox(row);
  if (!box || !box.childElementCount) return;
  if (box.parentElement !== document.body) document.body.append(box);
  box.classList.add('show');
  if (!row._suggestionPosition) {
    row._suggestionPosition = () => positionAddressSuggestions(row);
    window.addEventListener('resize',row._suggestionPosition);
    window.addEventListener('scroll',row._suggestionPosition,true);
  }
  requestAnimationFrame(() => {
    if (box.classList.contains('show')) positionAddressSuggestions(row,true);
  });
}
function closeAddressSuggestions(row){const box=getAddressSuggestionBox(row);if(!box)return;box.classList.remove('show');if(row._suggestionPosition){window.removeEventListener('resize',row._suggestionPosition);window.removeEventListener('scroll',row._suggestionPosition,true);delete row._suggestionPosition}if(box.parentElement===document.body)row.querySelector('.address-wrap')?.append(box);box.style.position='';box.style.zIndex='';box.style.width='';box.style.maxHeight='';box.style.left='';box.style.top=''}
function showAddressSuggestions(row, value) {
  const query = value.trim();
  clearTimeout(geoTimers.get(row));
  geoRequests.get(row)?.abort();
  getAddressSuggestionBox(row).replaceChildren();
  closeAddressSuggestions(row);
  if (query.length < 2) return;
  if (state.mapEnabled && navigator.onLine) geocodeSuggestions(row,query);
  else showAddressSearchMessage(row,
    state.mapEnabled ? 'Sem internet para buscar endereços no mapa.' : 'Busca online desativada para este perfil.');
}

function showAddressSearchMessage(row, message) {
  const box = getAddressSuggestionBox(row);
  if (box.childElementCount) return;
  const status = document.createElement('div');
  status.className = 'suggestion';
  status.setAttribute('role','status');
  status.textContent = message;
  box.append(status);
  openAddressSuggestions(row);
}
function selectAddress(row, suggestion, point) {
  const delivery=getDelivery(row);
  if(!delivery||delivery.departure)return;
  const address = suggestion.toLocaleUpperCase('pt-BR');
  clearTimeout(geoTimers.get(row));
  geoRequests.get(row)?.abort();
  row.querySelector('.address-input').value = address;
  closeAddressSuggestions(row);
  delivery.address = address;
  delivery.addressPoint=validMapPoint(point)?{lat:point.lat,lon:point.lon,source:'photon',address}:null;
  row._selectedAddressPoint=delivery.addressPoint;
  refreshAddressPointBadge(row,delivery);
  persist();
}
function highlightAddressMatch(node,text,query){const index=text.toLowerCase().indexOf(query.toLowerCase());if(index<0){node.textContent=text;return}node.append(document.createTextNode(text.slice(0,index)));const mark=document.createElement('mark');mark.textContent=text.slice(index,index+query.length);node.append(mark,document.createTextNode(text.slice(index+query.length)))}
function addressSuggestionRelevant(result,query){const haystack=normalizeSearch([result.title,result.subtitle,result.full].join(' ')),terms=normalizeSearch(query).split(/\s+/).filter(Boolean);return terms.every(term=>haystack.includes(term))}function addressSuggestionScore(result){const full=String(result.full||''),parts=full.split(',').map(part=>part.trim()).filter(Boolean),street=!!result.streetLine||/\b(?:rua|avenida|av\.?|travessa|praça|praca|rodovia|alameda|estrada|largo)\b/i.test(full),number=!!result.number||/(?:,\s*)\d+[a-z]?(?:\s*,|$)/i.test(full),details=String(result.subtitle||'').split(',').filter(part=>part.trim()).length;return (result.business?100:0)+(street?55:0)+(number?18:0)+Math.min(parts.length,6)*10+details*4+(result.fromMap?4:0)}
function sortAddressSuggestions(row){const box=getAddressSuggestionBox(row);[...box.querySelectorAll('.suggestion-location')].sort((a,b)=>Number(b.dataset.score||0)-Number(a.dataset.score||0)).forEach(item=>box.append(item))}
function appendAddressSuggestion(row,result,query){const box=getAddressSuggestionBox(row);if(!result.full||!addressSuggestionRelevant(result,query)||[...box.querySelectorAll('.suggestion-location')].some(el=>el.dataset.full.toLowerCase()===result.full.toLowerCase()))return;const item=document.createElement('div');item.className='suggestion suggestion-location';item.dataset.full=result.full;item._mapPoint=result.point;item.dataset.mapPoint=validMapPoint(result.point)?'valid':'missing';item.dataset.score=String(addressSuggestionScore(result));item.setAttribute('role','option');item.tabIndex=-1;const pin=document.createElement('span');pin.className='suggestion-pin';pin.textContent='⌖';const copy=document.createElement('span');copy.className='suggestion-copy';const title=document.createElement('strong');title.className='suggestion-title';highlightAddressMatch(title,result.title,query);copy.append(title);if(result.subtitle){const subtitle=document.createElement('small');subtitle.className='suggestion-subtitle';highlightAddressMatch(subtitle,result.subtitle,query);copy.append(subtitle)}item.append(pin,copy);item.onclick=()=>selectAddress(row,result.full,result.point);if(true){const add=document.createElement('button');add.type='button';add.className='suggestion-add-number';add.textContent='＋ Adicionar número';add.onclick=e=>{e.stopPropagation();const form=document.createElement('div');form.className='suggestion-number-entry';const number=document.createElement('input');number.className='suggestion-number-input';number.placeholder='Número';number.setAttribute('aria-label','Número do endereço');number.inputMode='numeric';const use=document.createElement('button');use.type='button';use.textContent='Usar';use.onclick=e=>{e.stopPropagation();const n=number.value.trim();if(!n){number.focus();return}if(result.business&&result.street){const tail=result.subtitle.startsWith(result.streetLine)?result.subtitle.slice(result.streetLine.length).replace(/^,\s*/,''):result.subtitle;selectAddress(row,[result.title,result.street,n,tail].filter(Boolean).join(', '),result.point)}else{const baseTitle=result.title.replace(/,\s*\d+[a-z]?\s*$/i,'');const context=result.subtitle.split(',').map(part=>part.trim());if(/^\d+[a-z]?$/.test(context[0]||''))context.shift();selectAddress(row,[baseTitle,n,...context].filter(Boolean).join(', '),result.point)}};number.addEventListener('keydown',key=>{if(key.key==='Enter'){key.preventDefault();use.click()}if(key.key==='Escape'){closeAddressSuggestions(row)}});form.append(number,use);item.append(form);add.remove();number.focus()};item.append(add)}box.append(item);sortAddressSuggestions(row)}
function addressSearchLocation() {
  const parts = String(state.mapCity || state.city).split(',').map(part => part.trim()).filter(Boolean);
  const city = parts[0] || state.city;
  const canonical = locationCities.find(name => normalizeSearch(name) === normalizeSearch(city));
  const region = normalizeSearch(parts[1]);
  return canonical && (!region || ['ce','ceara','brasil'].includes(region))
    ? canonical+', Ceará, Brasil'
    : parts.join(', ') || state.city;
}

function isSelectedCityFeature(feature, location) {
  const properties = feature.properties ?? {};
  const [city, region] = location.split(',').map(part => normalizeSearch(part.trim()));
  const inCity = [properties.city, properties.county, properties.municipality].some(
    value => normalizeSearch(value).trim() === city
  );
  return inCity && (region !== 'ceara' || normalizeSearch(properties.state) === 'ceara');
}

function photonAddress(feature){const p=feature.properties||{},name=(p.name||'').trim(),street=(p.street||'').trim(),number=(p.housenumber||'').trim(),region=p.district||p.locality||p.suburb||'',stateCode=p.state==='Ceará'?'CE':p.state,cityLine=[p.city||state.city,stateCode].filter(Boolean).join(' - '),business=!!(name&&street&&name.toLocaleLowerCase()!==street.toLocaleLowerCase()&&p.osm_key!=='place'),title=business?name:(street||name),streetLine=street?(number&&!street.includes(number)?street+', '+number:street):'',subtitle=[business?streetLine:'',region,cityLine].filter(Boolean).join(', ');const point=mapPointFromFeature(feature);return {title,subtitle,full:[title,subtitle].filter(Boolean).join(', '),street,streetLine,number,business,fromMap:true,point}}
function appendGeoSuggestions(row,q,results){const input=row.querySelector('.address-input'),box=getAddressSuggestionBox(row);if(!row.isConnected||input.value.trim()!==q)return;results.forEach(result=>appendAddressSuggestion(row,result,q));if(box.childElementCount)openAddressSuggestions(row);else showAddressSearchMessage(row,'Nenhum endereço encontrado nesta cidade.') }
function geocodeSuggestions(row,q,mapQuery=q){const input=row.querySelector('.address-input');clearTimeout(geoTimers.get(row));geoRequests.get(row)?.abort();const location=addressSearchLocation(),cacheKey=(location+'|'+mapQuery).toLowerCase(),cached=geoCache.get(cacheKey);if(cached){appendGeoSuggestions(row,q,cached);return}geoTimers.set(row,setTimeout(async()=>{if(!row.isConnected||input.value.trim()!==q||!navigator.onLine)return;const controller=new AbortController();geoRequests.set(row,controller);try{const params=new URLSearchParams({limit:'10'});params.set('q',mapQuery+', '+location);const res=await fetch('https://photon.komoot.io/api/?'+params.toString(),{signal:controller.signal});if(!res.ok)throw Error('Busca indisponível');const data=await res.json(),results=(data.features||[]).filter(feature=>isSelectedCityFeature(feature,location) && (feature.properties.street || feature.properties.type==='street' || feature.properties.osm_key==='highway')).map(photonAddress).filter(result=>result.title);if(geoCache.size>=40)geoCache.delete(geoCache.keys().next().value);geoCache.set(cacheKey,results);appendGeoSuggestions(row,q,results)}catch(error){if(error.name!=='AbortError' && row.isConnected && input.value.trim()===q)showAddressSearchMessage(row,'Busca online indisponível no momento.') }finally{if(geoRequests.get(row)===controller)geoRequests.delete(row)}},350))}
$('#deliveryRows').addEventListener('keydown',e=>{const row=e.target.closest('tr');if(!row)return;const box=getAddressSuggestionBox(row);if(e.target.matches('.suggestion-number-input'))return;if(!e.target.matches('.address-input'))return;const options=[...box.querySelectorAll('.suggestion-location')];if(e.key==='ArrowDown'&&options.length){e.preventDefault();const active=options.findIndex(option=>option.classList.contains('active'));options.forEach(option=>option.classList.remove('active'));options[(active+1)%options.length].classList.add('active')}else if(e.key==='ArrowUp'&&options.length){e.preventDefault();const active=options.findIndex(option=>option.classList.contains('active'));options.forEach(option=>option.classList.remove('active'));options[(active<=0?options.length:active)-1].classList.add('active')}else if(e.key==='Enter'){const active=options.find(option=>option.classList.contains('active'));if(active){e.preventDefault();selectAddress(row,active.dataset.full,active._mapPoint)}}else if(e.key==='Escape')closeAddressSuggestions(row)});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || $('#appWorkspace').hidden || document.querySelector('dialog[open]')) return;
  const search = $('#filterInput');
  const focusedOnFilter = document.activeElement?.matches('.stat-filter-button');
  const hasFilters = Boolean(search.value || activeFilter || activeStatFilter);
  if (!hasFilters && !focusedOnFilter) return;
  event.preventDefault();
  if (hasFilters) {
    search.value = '';
    activeFilter = '';
    activeStatFilter = '';
    render();
  }
  if (focusedOnFilter) search.focus({preventScroll:true});
});
const backToTop = $('#backToTop');
function updateBackToTop() {
  backToTop.hidden = window.scrollY <= 0;
}
window.addEventListener('scroll', updateBackToTop, {passive:true});
window.addEventListener('pageshow', updateBackToTop);
backToTop.addEventListener('click', () => {
  $('#appWorkspace .topbar .brand').focus({preventScroll:true});
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({top:0, behavior:reduceMotion ? 'instant' : 'smooth'});
});
updateBackToTop();
$('#filterInput').addEventListener('input',e=>{activeFilter=e.target.value.toLowerCase().trim();render()});$('#historyToggle').onclick=()=>{const periods=['day','week','month'];viewPeriod=periods[(periods.indexOf(viewPeriod)+1)%periods.length];render()};$('#openDriverStats').onclick=openDriverStatistics;$('#recoverDistanceLocations').onclick=recoverDistanceLocations;$$('.driver-stats-period').forEach(button=>button.onclick=()=>setDriverStatsPeriod(button.dataset.statsPeriod));$('#driverStatsDate').addEventListener('change',renderDriverStatistics);$('#openDeliveryReport').onclick=()=>{const today=todayKey(),select=$('#reportDriver'),selected=select.value;select.innerHTML='<option value="">Todos os entregadores</option>'+state.drivers.slice().sort((a,b)=>a.name.localeCompare(b.name,'pt-BR')).map(d=>'<option value="'+escapeHtml(d.id)+'">'+escapeHtml(d.name)+'</option>').join('');if(state.drivers.some(d=>d.id===selected))select.value=selected;$('#reportStartDate').value=today;$('#reportEndDate').value=today;$('#deliveryReportDialog').showModal()};$('#generateDeliveryReport').onclick=async()=>{const start=$('#reportStartDate').value,end=$('#reportEndDate').value,driverId=$('#reportDriver').value;if(!start||!end||start>end){await appAlert('Informe um intervalo válido.');return}const list=state.deliveries.filter(d=>d.departure&&d.arrival&&todayKey(d.createdAt)>=start&&todayKey(d.createdAt)<=end&&(!driverId||d.driverId===driverId));if(!list.length){await appAlert('Não há entregas finalizadas nesse intervalo.');return}const groups={};list.forEach(d=>{const n=driverLabel(d.driverId)||'Entregador não identificado';(groups[n]||(groups[n]=[])).push(d)});const sections=Object.keys(groups).sort((a,b)=>a.localeCompare(b,'pt-BR')).map(n=>{const items=groups[n];const entries=items.map(d=>{const payments=d.payments.map(p=>escapeHtml(p.method)+': '+money(p.value)).join(' · ');const duration=formatDuration(Math.max(0,Math.floor((new Date(d.arrival)-new Date(d.departure))/60000)));return '<li class="report-delivery-item"><div class="report-delivery-title"><strong>'+escapeHtml(d.address||'Endereço não informado')+'</strong><b>'+money(d.deliveryValue)+'</b></div><div class="report-delivery-details"><span>Data: '+new Date(d.createdAt).toLocaleDateString('pt-BR')+'</span><span>Pagamentos: '+(payments||'—')+'</span><span>Saída: '+localTime(d.departure)+'</span><span>Chegada: '+localTime(d.arrival)+'</span><span>Tempo em rota: '+duration+'</span>'+(d.note?'<span>Observação: '+escapeHtml(d.note)+'</span>':'')+'</div></li>'}).join('');return '<section class="report-driver-section"><div class="report-driver-heading"><h2>'+escapeHtml(n)+'</h2><span>'+items.length+' '+(items.length===1?'entrega':'entregas')+' · '+money(items.reduce((s,d)=>s+num(d.deliveryValue),0))+'</span></div><ul class="report-delivery-list">'+entries+'</ul></section>'}).join('');const period=new Date(start+'T12:00:00').toLocaleDateString('pt-BR')+' a '+new Date(end+'T12:00:00').toLocaleDateString('pt-BR');const reportHeader=title=>'<header class="report-preview-header"><p class="eyebrow">REGISTRO DE ENTREGAS</p><h1>'+title+'</h1><p>'+escapeHtml(state.city)+' · '+period+'</p><strong>'+list.length+' '+(list.length===1?'entrega':'entregas')+' · '+Object.keys(groups).length+' '+(Object.keys(groups).length===1?'entregador':'entregadores')+' · Total: '+money(list.reduce((s,d)=>s+num(d.deliveryValue),0))+'</strong></header>';const formatShare=count=>(list.length?count/list.length*100:0).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})+'%';const statsRows=Object.entries(groups).sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0],'pt-BR',{sensitivity:'base'})).map(([name,deliveries])=>'<tr><th scope="row">'+escapeHtml(name)+'</th><td>'+deliveries.length+'</td><td>'+formatShare(deliveries.length)+'</td><td>'+averageRouteDuration(deliveries)+'</td><td>'+formatKm(distanceStatistics(deliveries).average)+'</td></tr>').join('');const statsTable='<table class="report-statistics-table" aria-label="Estatísticas dos entregadores"><thead><tr><th scope="col">Entregador</th><th scope="col">Entregas concluídas</th><th scope="col">Participação</th><th scope="col">Tempo médio em rota</th><th scope="col">Distância média</th></tr></thead><tbody>'+statsRows+'</tbody><tfoot><tr><th scope="row">Total</th><td>'+list.length+'</td><td>'+formatShare(list.length)+'</td><td>'+averageRouteDuration(list)+'</td><td>'+formatKm(distanceStatistics(list).average)+'</td></tr></tfoot></table><p class="report-statistics-note">Percentual e tempo médio calculados sobre as entregas finalizadas incluídas neste relatório. A média considera somente tempos de rota válidos.</p>';const distanceReport=distanceStatistics(list);const distanceReportNote='<p class="report-statistics-note">Distância em linha reta · Endereços com coordenadas: '+distanceReport.located+'/'+distanceReport.total+' ('+distancePercent(distanceReport.located,distanceReport.total)+'). '+(distanceReport.origin?'Faixas: '+distanceReport.bands.map(b=>escapeHtml(b.label)+' '+b.count+' ('+distancePercent(b.count,distanceReport.valid)+')').join(' · '):'Ponto de partida não cadastrado.')+'</p>';$('#deliveryReportContent').innerHTML='<section class="report-statistics-page">'+reportHeader('Estatísticas dos entregadores')+statsTable+distanceReportNote+reportPaymentStatistics(list)+'</section><div class="report-detail-pages">'+reportHeader('Entregas finalizadas')+sections+'</div>';$('#deliveryReportDialog').close();$('#deliveryReportPreviewDialog').showModal()};$('#printDeliveryReport').onclick=()=>window.print();
$('#showAdminLogin').onclick = () => {
  const panel = $('#adminLogin');
  panel.hidden = !panel.hidden;
  if (panel.hidden) return;
  configureAdminLogin();
  $('#adminPassword').value = '';
  $('#confirmAdminPassword').value = '';
  $('#adminPassword').focus();
};

$('#resetAdminPassword').onclick = async () => {
  if (sharedAdminVerifier() || !localStorage.getItem(localAdminKey)) return;
  if (!await appConfirm('A redefinição removerá somente a senha de administrador deste navegador. Os registros serão preservados. Deseja continuar?', 'Redefinir senha')) return;
  if (sharedAdminVerifier()) return;
  localStorage.removeItem(localAdminKey);
  configureAdminLogin();
  $('#adminPassword').value = '';
  $('#confirmAdminPassword').value = '';
  $('#adminLoginHint').textContent = 'A senha foi removida. Cadastre e confirme uma nova senha.';
  $('#adminPassword').focus();
};

$('#submitAdminLogin').onclick = async () => {
  const input = $('#adminPassword');
  const password = input.value;
  if (!password) {
    input.focus();
    return;
  }
  const shared = sharedAdminVerifier();
  const stored = localStorage.getItem(localAdminKey);
  if (shared || stored) {
    const valid = shared ? await deriveAdminVerifier(password,shared.salt) === shared.hash : await passwordHash(password) === stored;
    if (!valid) {
      $('#adminLoginHint').textContent = 'Senha incorreta.';
      return;
    }
  } else {
    if (password.length < 8 || password !== $('#confirmAdminPassword').value) {
      $('#adminLoginHint').textContent = password.length < 8 ? 'Use pelo menos 8 caracteres.' : 'As senhas não conferem.';
      return;
    }
    localStorage.setItem(localAdminKey,await passwordHash(password));
  }
  input.value = '';
  $('#confirmAdminPassword').value = '';
  state = loadState(state.cityUser);
  saveActiveSession('admin',state.cityUser);
  render();
  updateStats();
  renderDrivers();
  $('#loginScreen').hidden = true;
  $('#adminDialog').showModal();
};

$('#adminDialog').addEventListener('close',()=>{if($('#appWorkspace').hidden){clearActiveSession();$('#loginScreen').hidden=false;renderLogin();$('#adminPassword').value=''}});
$('#leaveWorkspace').onclick=async()=>{
  if (!await appConfirm('Deseja sair do perfil de '+state.city+'?', 'Confirmar saída')) return;
  persist();
  clearActiveSession();
  $('#appWorkspace').hidden=true;
  $('#loginScreen').hidden=false;
  renderLogin();
};$$('[data-close]').forEach(b=>b.onclick=()=>$('#'+b.dataset.close).close());$$('.tab').forEach(b=>b.onclick=()=>{$$('.tab').forEach(t=>t.classList.toggle('active',t===b));$$('.tab-panel').forEach(p=>p.classList.toggle('active',p.id===`panel-${b.dataset.tab}`))});
$('#addDriver').onclick=()=>{$('#newDriverName').value='';$('#driverOutsourced').checked=false;$('#driverDialog').showModal();$('#newDriverName').focus()};
$('#saveDriver').onclick=()=>{const name=$('#newDriverName').value.trim();if(!name){$('#newDriverName').focus();return}state.drivers.push({id:crypto.randomUUID(),name,outsourced:$('#driverOutsourced').checked});persist();render();$('#driverDialog').close()};
$('#cityProfile').onchange=()=>{persist();const user=$('#cityProfile').value;state=loadState(user);let savedSession;try{savedSession=JSON.parse(localStorage.getItem(ACTIVE_SESSION_KEY)||'null')}catch{}if(savedSession?.type==='admin')saveActiveSession('admin',user);render()};
function normalizeCityUser(value){return String(value||'').trim().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR').replace(/[^a-z0-9_-]/g,'')}
const locationCities = [
  'Abaiara', 'Acarape', 'Acaraú', 'Acopiara', 'Aiuaba', 'Alcântaras', 'Altaneira', 'Alto Santo',
  'Amontada', 'Antonina do Norte', 'Apuiarés', 'Aquiraz', 'Aracati', 'Aracoiaba', 'Ararendá', 'Araripe',
  'Aratuba', 'Arneiroz', 'Assaré', 'Aurora', 'Baixio', 'Banabuiú', 'Barbalha', 'Barreira',
  'Barro', 'Barroquinha', 'Baturité', 'Beberibe', 'Bela Cruz', 'Boa Viagem', 'Brejo Santo', 'Camocim',
  'Campos Sales', 'Canindé', 'Capistrano', 'Caridade', 'Cariré', 'Caririaçu', 'Cariús', 'Carnaubal',
  'Cascavel', 'Catarina', 'Catunda', 'Caucaia', 'Cedro', 'Chaval', 'Choró', 'Chorozinho',
  'Coreaú', 'Crateús', 'Crato', 'Croatá', 'Cruz', 'Deputado Irapuan Pinheiro', 'Ereré', 'Eusébio',
  'Farias Brito', 'Forquilha', 'Fortaleza', 'Fortim', 'Frecheirinha', 'General Sampaio', 'Graça', 'Granja',
  'Granjeiro', 'Groaíras', 'Guaiúba', 'Guaraciaba do Norte', 'Guaramiranga', 'Hidrolândia', 'Horizonte', 'Ibaretama',
  'Ibiapina', 'Ibicuitinga', 'Icapuí', 'Icó', 'Iguatu', 'Independência', 'Ipaporanga', 'Ipaumirim',
  'Ipu', 'Ipueiras', 'Iracema', 'Irauçuba', 'Itaiçaba', 'Itaitinga', 'Itapajé', 'Itapipoca',
  'Itapiúna', 'Itarema', 'Itatira', 'Jaguaretama', 'Jaguaribara', 'Jaguaribe', 'Jaguaruana', 'Jardim',
  'Jati', 'Jijoca de Jericoacoara', 'Juazeiro do Norte', 'Jucás', 'Lavras da Mangabeira', 'Limoeiro do Norte', 'Madalena', 'Maracanaú',
  'Maranguape', 'Marco', 'Martinópole', 'Massapê', 'Mauriti', 'Meruoca', 'Milagres', 'Milhã',
  'Miraíma', 'Missão Velha', 'Mombaça', 'Monsenhor Tabosa', 'Morada Nova', 'Moraújo', 'Morrinhos', 'Mucambo',
  'Mulungu', 'Nova Olinda', 'Nova Russas', 'Novo Oriente', 'Ocara', 'Orós', 'Pacajus', 'Pacatuba',
  'Pacoti', 'Pacujá', 'Palhano', 'Palmácia', 'Paracuru', 'Paraipaba', 'Parambu', 'Paramoti',
  'Pedra Branca', 'Penaforte', 'Pentecoste', 'Pereiro', 'Pindoretama', 'Piquet Carneiro', 'Pires Ferreira', 'Poranga',
  'Porteiras', 'Potengi', 'Potiretama', 'Quiterianópolis', 'Quixadá', 'Quixelô', 'Quixeramobim', 'Quixeré',
  'Redenção', 'Reriutaba', 'Russas', 'Saboeiro', 'Salitre', 'Santana do Acaraú', 'Santana do Cariri', 'Santa Quitéria',
  'São Benedito', 'São Gonçalo do Amarante', 'São João do Jaguaribe', 'São Luís do Curu', 'Senador Pompeu', 'Senador Sá', 'Sobral', 'Solonópole',
  'Tabuleiro do Norte', 'Tamboril', 'Tarrafas', 'Tauá', 'Tejuçuoca', 'Tianguá', 'Trairi', 'Tururu',
  'Ubajara', 'Umari', 'Umirim', 'Uruburetama', 'Uruoca', 'Varjota', 'Várzea Alegre', 'Viçosa do Ceará',
];

function cityLocationSuggestions(value) {
  const query = normalizeSearch(value.split(',')[0]).trim();
  if (query.length < 2) return [];
  return locationCities.filter(city => normalizeSearch(city).startsWith(query)).slice(0, 6)
    .map(city => city+', Ceará, Brasil');
}

function setupCityLocationSuggestions() {
  const input = $('#cityMapLocation');
  const list = $('#cityLocationSuggestions');
  const field = input.closest('.city-location-field');

  function close() {
    list.hidden = true;
  }

  function show() {
    const suggestions = cityLocationSuggestions(input.value);
    list.replaceChildren(...suggestions.map(location => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = location;
      button.onclick = () => {
        input.value = location;
        input.focus();
        close();
      };
      return button;
    }));
    list.hidden = !suggestions.length;
  }

  input.addEventListener('input', show);
  input.addEventListener('focus', show);
  field.addEventListener('focusout', event => {
    if (!field.contains(event.relatedTarget)) close();
  });
  field.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      input.focus();
      close();
    } else if (event.key === 'ArrowDown' && event.target === input && !list.hidden) {
      event.preventDefault();
      list.firstElementChild.focus();
    }
  });
}

setupCityLocationSuggestions();
// A origem e as faixas pertencem exclusivamente ao perfil de cidade aberto.
let distanceFormUser=null,distanceFormSaved=null,distanceOriginRequest=null,distanceFormDirty=false;
function renderDistanceSettings(){
  const config=normalizedDistanceConfig(state.distanceConfig),saved=JSON.stringify(config);
  $('#distanceConfigCity').textContent=state.city;
  if(distanceFormUser===state.cityUser && (distanceFormDirty || distanceFormSaved===saved))return;
  distanceOriginRequest?.abort();
  distanceFormUser=state.cityUser;distanceFormSaved=saved;distanceFormDirty=false;
  $('#distanceOriginAddress').value=config?.origin?.address||'';
  $('#distanceOriginLat').value=config?.origin?.lat??'';
  $('#distanceOriginLon').value=config?.origin?.lon??'';
  $('#distanceNear').value=config?.near??2;$('#distanceFar').value=config?.far??4;
  $('#distanceOriginResults').replaceChildren();$('#distanceOriginResults').hidden=true;
  $('#distanceConfigStatus').textContent=config?.origin?'Ponto de partida cadastrado.':'Nenhum ponto de partida cadastrado.';
}
function setupDistanceSettings(){
  const address=$('#distanceOriginAddress'),lat=$('#distanceOriginLat'),lon=$('#distanceOriginLon');
  const list=$('#distanceOriginResults'),status=$('#distanceConfigStatus');
  function clearResults(){list.replaceChildren();list.hidden=true}
  function dirty(){distanceFormDirty=true;status.textContent='Alterações ainda não salvas.'}
  address.addEventListener('input',()=>{distanceOriginRequest?.abort();lat.value='';lon.value='';clearResults();dirty()});
  [lat,lon,$('#distanceNear'),$('#distanceFar')].forEach(input=>input.addEventListener('input',dirty));
  $('#searchDistanceOrigin').onclick=async()=>{
    const query=address.value.trim(),location=addressSearchLocation(),user=state.cityUser;
    if(query.length<3){status.textContent='Digite o endereço ou nome da farmácia.';address.focus();return}
    if(!navigator.onLine){status.textContent='Sem internet. Você pode informar as coordenadas manualmente.';return}
    distanceOriginRequest?.abort();const controller=new AbortController();distanceOriginRequest=controller;
    clearResults();status.textContent='Buscando no mapa…';
    try{
      const params=new URLSearchParams({q:query+', '+location,limit:'10'});
      const response=await fetch('https://photon.komoot.io/api/?'+params,{signal:controller.signal});
      if(!response.ok)throw Error();
      const data=await response.json();
      if(state.cityUser!==user||distanceOriginRequest!==controller||address.value.trim()!==query)return;
      const results=(data.features||[]).filter(feature=>isSelectedCityFeature(feature,location))
        .map(photonAddress).filter(item=>item.full&&validMapPoint(item.point));
      for(const item of results){
        const button=document.createElement('button');button.type='button';button.textContent=item.full;
        button.onclick=()=>{address.value=item.full;lat.value=item.point.lat;lon.value=item.point.lon;clearResults();dirty();status.textContent='Localização selecionada. Confira antes de salvar.'};
        list.append(button);
      }
      list.hidden=!results.length;
      status.textContent=results.length?'Selecione o ponto correto abaixo.':'Nenhum resultado nesta cidade. Informe as coordenadas, se necessário.';
    }catch(error){if(error.name!=='AbortError'&&distanceOriginRequest===controller)status.textContent='Não foi possível buscar agora. Tente novamente ou informe as coordenadas.'}
    finally{if(distanceOriginRequest===controller)distanceOriginRequest=null}
  };
  $('#clearDistanceOrigin').onclick=()=>{distanceOriginRequest?.abort();address.value='';lat.value='';lon.value='';clearResults();dirty();};
  $('#saveDistanceConfig').onclick=async()=>{
    if(distanceFormUser!==state.cityUser)return;
    if(normalizeCityUser($('#cityUser').value)!==state.cityUser){status.textContent='Salve ou abra o perfil da cidade primeiro.';return}
    const near=$('#distanceNear').valueAsNumber,far=$('#distanceFar').valueAsNumber;
    if(!Number.isFinite(near)||!Number.isFinite(far)||near<=0||far<=near){status.textContent='As faixas precisam ser positivas, e o limite distante deve ser maior.';return}
    const name=address.value.trim();
    const point={address:name,lat:lat.valueAsNumber,lon:lon.valueAsNumber};
    if((name||lat.value||lon.value)&&(!name||!validMapPoint(point))){status.textContent='Selecione um resultado do mapa ou informe endereço e coordenadas válidas.';return}
    const config={origin:name?point:null,near,far};
    distanceFormDirty=false;distanceFormSaved=JSON.stringify(config);
    state.distanceConfig=config;
    persist();
    window.dispatchEvent(new Event('delivery-cloud-update'));
    status.textContent=name?'Ponto de partida e faixas salvos.':'Faixas salvas; ponto de partida removido.';
  };
}
setupDistanceSettings();

function suggestCityMapLocation(){const city=$('#configCity').value.trim(),user=normalizeCityUser($('#cityUser').value),newUser=user&&user!==state.cityUser&&!profileList().some(profile=>profile.user===user),cityChanged=city&&city!==state.city;if((newUser||cityChanged)&&$('#cityMapLocation').value.trim()===state.mapCity)$('#cityMapLocation').value=city?city+', Brasil':''}
$('#configCity').addEventListener('input',suggestCityMapLocation);$('#cityUser').addEventListener('input',suggestCityMapLocation);
$('#saveCity').onclick=async()=>{const city=$('#configCity').value.trim()||'Minha cidade',user=normalizeCityUser($('#cityUser').value);if(!user){await appAlert('Informe um nome válido para o usuário da cidade.');$('#cityUser').focus();return}const existing=profileList().find(profile=>profile.user===user);if(user!==state.cityUser&&existing){if(!await appConfirm('O usuário “'+user+'” já existe. Abrir esse perfil sem sobrescrever os dados?','Abrir perfil'))return;state=loadState(user);saveActiveSession('admin',user);render();await appAlert('Perfil aberto. Os dados existentes foram mantidos.');return}const location=$('#cityMapLocation').value.trim()||city+', Brasil';if(user!==state.cityUser)state={...defaults,city,cityUser:user,mapCity:location,drivers:[],deliveries:[],addresses:[]};state.city=city;state.cityUser=user;state.mapCity=location;$('#cityUser').value=user;persist();saveActiveSession('admin',user);render();renderLogin();await appAlert('Perfil local salvo com sua localização. Os dados ficam separados por usuário neste dispositivo.')};
$('#deleteCityProfile').onclick=async()=>{const user=$('#cityProfile').value,profile=profileList().find(item=>item.user===user);if(!profile||user===defaults.cityUser){await appAlert('O perfil padrão Crateús não pode ser excluído.');return}if(!await appConfirm('Excluir o usuário “'+profile.user+'” de '+profile.city+'? Os entregadores e registros desse perfil serão apagados deste navegador. Essa ação não pode ser desfeita.','Excluir usuário'))return;localStorage.removeItem(STORE+':'+user);localStorage.setItem(STORE+':profiles',JSON.stringify(profileList().filter(item=>item.user!==user)));state=loadState(defaults.cityUser);saveActiveSession('admin',defaults.cityUser);render();renderLogin();await appAlert('Usuário e dados do perfil excluídos. Os demais perfis foram preservados.')};
$('#mapToggle').onchange=()=>{state.mapEnabled=$('#mapToggle').checked;persist()};$('#mapCity').onchange=()=>{state.mapCity=$('#mapCity').value.trim()||state.city;persist()};
function download(name,data,type='application/json'){const blob=new Blob([data],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url)}
$('#downloadBackup').onclick=()=>download(`entregas-${state.cityUser}-${todayKey()}.json`,JSON.stringify(state,null,2));
$('#importBackup').onchange=async e=>{const file=e.target.files[0];if(!file)return;try{const data=JSON.parse(await file.text());if(!Array.isArray(data.deliveries)||!Array.isArray(data.drivers))throw Error('Arquivo inválido');if(!await appConfirm(`Importar ${data.deliveries.length} registros? Os dados atuais desta cidade serão substituídos.`))return;state={...defaults,...data};persist();render();await appAlert('Backup importado.')}catch{await appAlert('Não foi possível ler esse arquivo JSON.')}e.target.value=''};
$('#exportCsv').onclick=()=>{const q=v=>'"'+String(v??'').replaceAll('"','""')+'"';const rows=[['Data','Endereço','Valor entrega','Pagamento','Valor pago','Entregador','Saída','Chegada','Tempo (min)','Observação'],...state.deliveries.map(d=>d.payments.length?d.payments.map(p=>[localDate(d.createdAt),d.address,d.deliveryValue,p.method,p.value,driverLabel(d.driverId),localTime(d.departure),localTime(d.arrival),d.departure&&d.arrival?Math.round((new Date(d.arrival)-new Date(d.departure))/60000):'',d.note]):[[localDate(d.createdAt),d.address,d.deliveryValue,'','','',localTime(d.departure),localTime(d.arrival),'',d.note]]).flat()];download(`relatorio-entregas-${todayKey()}.csv`,'\ufeff'+rows.map(r=>r.map(q).join(';')).join('\r\n'),'text/csv;charset=utf-8')};
function setConnectivity() {
  const online = navigator.onLine;
  const status = $('#syncStatus');
  status.dataset.online = String(online);
  $('#syncStatusLabel').textContent = online ? 'Online' : 'Offline pronto';
}
window.addEventListener('online',setConnectivity);window.addEventListener('offline',setConnectivity);window.addEventListener('storage', event => {
  if (event.storageArea !== localStorage) return;
  if (event.key === STORE+':profiles' && !$('#loginScreen').hidden) renderLogin();
  if (event.key === STORE+':'+state.cityUser && !$('#appWorkspace').hidden) {
    tabRefreshPending = true;
    refreshFromAnotherTab();
  }
});
renderLogin();render();setConnectivity();restoreActiveSession();
setInterval(()=>{$$('.delivery-row').forEach(row=>{const d=getDelivery(row);if(d?.departure&&!d.arrival)stampRow(row,d)});updateStats()},15000);
if('serviceWorker'in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
















const installButton=$('#installApp');let installPromptEvent=null;const standaloneMode=window.matchMedia('(display-mode: standalone)').matches||window.navigator.standalone===true;if(installButton&&!standaloneMode){installButton.hidden=false;window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPromptEvent=event;installButton.hidden=false});window.addEventListener('appinstalled',()=>{installPromptEvent=null;installButton.hidden=true});installButton.addEventListener('click',async()=>{if(!installPromptEvent){await appAlert('Para instalar pelo Chrome, abra o menu ⋮ e escolha “Instalar página como app” ou “Instalar Registro de Entregas”.');return}installPromptEvent.prompt();await installPromptEvent.userChoice;installPromptEvent=null})}


/* Cadastro público de entregadores terceirizados */
function addOutsourcedDriver(name){const normalized=String(name||'').trim().replace(/\s+/g,' ').toLocaleUpperCase('pt-BR');if(!normalized)return null;const existing=state.drivers.find(driver=>driver.outsourced&&driver.name.toLocaleUpperCase('pt-BR')===normalized);if(existing)return existing;const driver={id:crypto.randomUUID(),name:normalized,outsourced:true};state.drivers.push(driver);return driver}
async function requestOutsourcedDriver(deliveryId=''){const entered=await appPrompt('Digite o nome do entregador terceirizado:','','Adicionar terceirizado');if(!entered||!entered.trim()){render();return}const driver=addOutsourcedDriver(entered);if(!driver){render();return}if(deliveryId){const delivery=state.deliveries.find(item=>item.id===deliveryId);if(delivery&&!delivery.departure)assignDeliveryDriver(delivery,driver.id)}persist();render()}
async function removeOutsourcedDriver(id){const driver=state.drivers.find(item=>item.id===id&&item.outsourced);if(!driver)return;if(!await appConfirm('Excluir o entregador terceirizado '+driver.name+'? As entregas já registradas ficarão sem entregador.','Excluir terceirizado'))return;state.drivers=state.drivers.filter(item=>item.id!==id);state.deliveries.forEach(delivery=>{if(delivery.driverId===id)delivery.driverId=''});persist();render()}
function renderDrivers(){const box=$('#driverList');if(!box)return;box.innerHTML='';state.drivers.forEach(driver=>{const item=document.createElement('div');item.className='driver-item';const label=document.createElement('span');label.textContent=driver.name;const kind=document.createElement('span');kind.className='driver-kind';kind.textContent=driver.outsourced?'Terceirizado':'Cadastrado';label.append(kind);item.append(label);const remove=document.createElement('button');remove.className='driver-remove'+(driver.outsourced?' trash':'');remove.type='button';remove.title=driver.outsourced?'Excluir terceirizado':'Remover entregador';remove.setAttribute('aria-label',remove.title+' '+driver.name);remove.textContent=driver.outsourced?'🗑':'Remover';remove.onclick=()=>driver.outsourced?removeOutsourcedDriver(driver.id):(state.drivers=state.drivers.filter(x=>x.id!==driver.id),state.deliveries.forEach(delivery=>{if(delivery.driverId===driver.id)delivery.driverId=''}),persist(),render());item.append(remove);box.append(item)});if(!state.drivers.length){const empty=document.createElement('div');empty.className='driver-item';empty.style.color='#91a097';empty.textContent='Nenhum entregador cadastrado ainda.';box.append(empty)}const add=document.createElement('button');add.type='button';add.className='driver-add-outsourced';add.textContent='+ Add Terceirizado';add.onclick=()=>requestOutsourcedDriver();box.append(add)}
function addDriverActionsToSelect(select){if(!select||select.querySelector('[data-driver-action]'))return;const add=document.createElement('option');add.value='__add_outsourced__';add.textContent='+ Add Terceirizado';add.dataset.driverAction='add';select.append(add)}
(function enableOutsourcedDriverActions(){const tbody=$('#deliveryRows');if(!tbody)return;const decorate=()=>tbody.querySelectorAll('.driver-select').forEach(addDriverActionsToSelect);decorate();new MutationObserver(decorate).observe(tbody,{childList:true,subtree:true});tbody.addEventListener('change',async event=>{const select=event.target;if(!select.matches('.driver-select'))return;const action=select.value;if(action!=='__add_outsourced__')return;event.preventDefault();event.stopImmediatePropagation();const row=select.closest('tr'),delivery=row&&getDelivery(row);select.value=delivery?.driverId||'';await requestOutsourcedDriver(delivery?.id||'')},true)})();
// Exige a validação administrativa antes de encerrar um perfil de cidade.
$('#leaveWorkspace').onclick=async()=>{
  if (!await appConfirm('Deseja sair do perfil de '+state.city+'?', 'Confirmar saída')) return;
  const shared=sharedAdminVerifier();
  const stored=localStorage.getItem(localAdminKey);
  if (!shared && !stored) {
    await appAlert('A senha do administrador ainda não foi configurada. Entre como administrador, defina a senha e tente sair novamente.');
    return;
  }
  const password=await appPrompt(
    'Digite a senha do administrador para autorizar a saída do perfil de '+state.city+'.',
    '',
    'Autorizar saída',
    {inputType:'password',inputLabel:'Senha do administrador',inputPlaceholder:'Digite sua senha',confirmLabel:'Autorizar saída',autocomplete:'current-password'}
  );
  if (password===null || password==='') return;
  const valid=shared
    ? await deriveAdminVerifier(password,shared.salt)===shared.hash
    : await passwordHash(password)===stored;
  if (!valid) {
    await appAlert('Senha de administrador incorreta. A saída foi cancelada.');
    return;
  }
  persist();
  clearActiveSession();
  $('#appWorkspace').hidden=true;
  $('#loginScreen').hidden=false;
  renderLogin();
};


// Alternância de tema com preferência salva neste navegador.
(()=>{const button=document.getElementById('themeToggle');if(!button)return;const root=document.documentElement;const key='entrega-theme';const render=dark=>{root.dataset.theme=dark?'dark':'light';button.setAttribute('aria-pressed',String(dark));button.setAttribute('aria-label',dark?'Ativar modo claro':'Ativar modo escuro');button.title=dark?'Ativar modo claro':'Ativar modo escuro';button.innerHTML='<span aria-hidden="true">'+(dark?'☀':'☾')+'</span>'};let dark=false;try{dark=localStorage.getItem(key)==='dark'}catch{}render(dark);button.addEventListener('click',()=>{dark=root.dataset.theme!=='dark';render(dark);try{localStorage.setItem(key,dark?'dark':'light')}catch{}})})();




