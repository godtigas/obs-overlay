/* ============================================================
   TAYDODRILL — CONTROLADOR (sincronização entre o controlador e as overlays)
   Precisa de taydodrill_logos.js carregado ANTES (lista de logos + canal).
   Estado sincronizado (cada chave tem a sua hora de alteração):
     scene     -> overlay mostrada em taydodrill_overlay_live.html ('original' | 'natal' | 'none')
     brand    -> id do logo da marca
     wager     -> 'wager' | 'raw'
     timer     -> { run: true/false, base: ms acumulados, at: hora em que arrancou }
     bar       -> true/false  (barra do topo)
     ticker    -> true/false  (cotações)
     countdown -> true/false  (contagem de Natal)
     notice    -> { on: true/false, text: '...' }  (aviso no ecrã)
   ============================================================ */
window.TCTL = (function(){
  const T = window.TAYDO;
  if (!T) { console.error('taydodrill_logos.js em falta'); return null; }
  const TOPIC = T.CFG.topic;
  const PFX = 'taydodrill_ctl_';
  const LEGACY_BRAND = 'taydodrill_brand';
  const pageStart = Date.now();

  // OVERLAYS que se podem escolher no controlador (usadas por taydodrill_overlay_live.html)
  const SCENES = [
    { id: 'original', name: 'Original', icon: '🟢', file: 'taydodrill_overlay_ctrl.html' },
    { id: 'natal',    name: 'Natal',    icon: '🎄', file: 'taydodrill_overlay_natal_v2_ctrl.html' },
    { id: 'none',     name: 'Nenhuma',  icon: '⛔', file: '' }
  ];
  const getScene = id => SCENES.find(s => s.id === id);

  const DEF = {
    scene: 'original',
    brand: T.CFG.defaultBrand,
    wager: 'raw',
    timer: { run: true, base: 0, at: pageStart },
    bar: true,
    ticker: true,
    countdown: true,
    notice: { on: false, text: '' }
  };
  const state = {}, stamp = {};
  Object.keys(DEF).forEach(k => { state[k] = DEF[k]; stamp[k] = 0; });

  const listeners = [], netListeners = [];
  const rd = key => { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } };
  const wr = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) {} };
  let bc = null; try { bc = new BroadcastChannel('taydodrill_ctl'); } catch (e) {}

  function valid(k, v){
    if (!(k in DEF)) return false;
    if (k === 'brand') return !!T.get(v);
    if (k === 'scene') return !!getScene(v);
    return true;
  }
  // aplica um valor se for mais recente do que o que temos
  function apply(k, v, t){
    if (!valid(k, v) || typeof t !== 'number' || t <= stamp[k]) return false;
    state[k] = v; stamp[k] = t;
    wr(PFX + k, { v: v, t: t });
    if (k === 'brand') wr(LEGACY_BRAND, { id: v, t: t });
    listeners.forEach(fn => { try { fn(k, v); } catch (e) { console.error(e); } });
    return true;
  }
  // mensagem recebida (formato novo {k,v,t} ou antigo do painel de logos {id,t})
  function take(m){
    if (!m) return;
    if (m.id && typeof m.t === 'number') return apply('brand', m.id, m.t);
    if (m.k) return apply(m.k, m.v, m.t);
  }

  // estado guardado neste browser
  Object.keys(DEF).forEach(k => { const s = rd(PFX + k); if (s) apply(k, s.v, s.t); });
  const lb = rd(LEGACY_BRAND); if (lb) take(lb);

  function set(k, v){
    const t = Math.max(Date.now(), stamp[k] + 1);
    if (!apply(k, v, t)) return;
    const msg = (k === 'brand') ? { id: v, t: t } : { k: k, v: v, t: t };
    if (bc) bc.postMessage(msg);
    fetch('https://ntfy.sh/' + TOPIC, { method: 'POST', body: JSON.stringify(msg) }).catch(() => {});
  }

  function start(){
    window.addEventListener('storage', e => {
      if (!e.key) return;
      if (e.key === LEGACY_BRAND) take(rd(LEGACY_BRAND));
      else if (e.key.indexOf(PFX) === 0){ const s = rd(e.key); if (s) apply(e.key.slice(PFX.length), s.v, s.t); }
    });
    if (bc) bc.onmessage = e => take(e.data);
    setInterval(() => {
      Object.keys(DEF).forEach(k => { const s = rd(PFX + k); if (s) apply(k, s.v, s.t); });
      const b = rd(LEGACY_BRAND); if (b) take(b);
    }, 1000);

    // últimas alterações guardadas no canal (para quando a overlay recarrega)
    fetch('https://ntfy.sh/' + TOPIC + '/json?poll=1&since=all')
      .then(r => r.text())
      .then(txt => {
        txt.trim().split('\n').forEach(l => {
          try { const m = JSON.parse(l); if (m.event === 'message') take(JSON.parse(m.message)); } catch (e) {}
        });
      }).catch(() => {});

    // alterações em tempo real
    try {
      const es = new EventSource('https://ntfy.sh/' + TOPIC + '/sse');
      es.onopen = () => netListeners.forEach(f => f(true));
      es.onerror = () => netListeners.forEach(f => f(false));
      es.onmessage = e => { try { const m = JSON.parse(e.data); if (m.event === 'message') take(JSON.parse(m.message)); } catch (err) {} };
    } catch (e) { netListeners.forEach(f => f(false)); }
  }

  // tempo do timer em ms
  function elapsed(){
    const s = state.timer || DEF.timer;
    return (s.base || 0) + (s.run ? Math.max(0, Date.now() - (s.at || pageStart)) : 0);
  }
  function fmt(ms){
    const x = Math.floor(ms / 1000), p = n => String(n).padStart(2, '0');
    return p(Math.floor(x / 3600)) + ':' + p(Math.floor((x % 3600) / 60)) + ':' + p(x % 60);
  }
  const timer = {
    play(){ const s = state.timer; if (!s.run) set('timer', { run: true, base: s.base || 0, at: Date.now() }); },
    pause(){ const s = state.timer; if (s.run) set('timer', { run: false, base: elapsed(), at: 0 }); },
    reset(){ const s = state.timer; set('timer', { run: !!s.run, base: 0, at: Date.now() }); }
  };

  let started = false;
  return {
    logos: T.CFG.logos, getLogo: T.get,
    scenes: SCENES, getScene: getScene,
    get: k => state[k],
    set: set,
    on(fn){ listeners.push(fn); Object.keys(state).forEach(k => fn(k, state[k])); if (!started){ started = true; start(); } },
    onNet(fn){ netListeners.push(fn); },
    timer: timer, elapsed: elapsed, fmt: fmt
  };
})();
