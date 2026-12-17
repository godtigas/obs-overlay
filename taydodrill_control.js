/* ============================================================
   TAYDODRILL — CONTROLADOR (sincronização entre o controlador e as overlays)
   Precisa de taydodrill_logos.js carregado ANTES (lista de logos + canal).

   CANAIS (usa os que estiverem disponíveis, ao mesmo tempo):
     1) OBS WebSocket (principal, local, sem limites)
        OBS -> Ferramentas/Tools -> WebSocket Server Settings -> "Enable WebSocket server"
        Sem password: desliga "Enable Authentication".
        Com password: acrescenta ?obspw=APASSWORD ao link (overlay e controlador),
        ou escreve-a no controlador (fica guardada no dock).
        Outra porta/PC: ?obsws=ws://127.0.0.1:4455
     2) Memória do browser (mesmo browser / mesmas fontes do OBS)
     3) ntfy.sh (internet, para o telemóvel) — reserva, com espera crescente entre tentativas

   Estado sincronizado (cada chave tem a sua hora de alteração):
     scene     -> overlay mostrada em taydodrill_overlay_live.html ('original' | 'natal' | 'none')
     brand     -> id do logo da marca
     wager     -> 'wager' | 'raw'
     timer     -> { run: true/false, base: ms acumulados, at: hora em que arrancou }
     bar       -> true/false  (barra do topo)
     ticker    -> true/false  (cotações)
     countdown -> true/false  (contagem de Natal)
     notice    -> { on: true/false, text: '...' }  (aviso no ecrã)
   ============================================================ */
window.TCTL = (function(){
  // Dentro da overlay "live" (iframe): usa o controlo da página de fora (1 só ligação)
  try { if (window.parent !== window && window.parent.TCTL) return window.parent.TCTL; } catch (e) {}

  const T = window.TAYDO;
  if (!T) { console.error('taydodrill_logos.js em falta'); return null; }
  const TOPIC = T.CFG.topic;
  const PFX = 'taydodrill_ctl_';
  const LEGACY_BRAND = 'taydodrill_brand';
  const pageStart = Date.now();
  const Q = new URLSearchParams(location.search);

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

  const listeners = [], netListeners = [], obsListeners = [];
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
    for (let i = listeners.length - 1; i >= 0; i--){
      try { listeners[i](k, v); } catch (e) { listeners.splice(i, 1); }   // overlay que já saiu
    }
    return true;
  }
  // mensagem recebida (formato novo {k,v,t} ou antigo do painel de logos {id,t})
  function take(m){
    if (!m) return;
    if (m.id && typeof m.t === 'number') return apply('brand', m.id, m.t);
    if (m.k) return apply(m.k, m.v, m.t);
  }
  const allMsgs = () => Object.keys(DEF).filter(k => stamp[k] > 0).map(k => ({ k: k, v: state[k], t: stamp[k] }));

  // estado guardado neste browser
  Object.keys(DEF).forEach(k => { const s = rd(PFX + k); if (s) apply(k, s.v, s.t); });
  const lb = rd(LEGACY_BRAND); if (lb) take(lb);

  /* ---------------- 1) OBS WebSocket ---------------- */
  const OBS = {
    url: Q.get('obsws') || (rd('taydodrill_obsurl') || 'ws://127.0.0.1:4455'),
    pw: Q.get('obspw') || (rd('taydodrill_obspw') || ''),
    ws: null, ready: false, delay: 1000, status: 'off', timer: null, sentAuth: false, lastCode: 0
  };
  // estados: 'ok' | 'off' (OBS não responde) | 'password' (pede password) | 'wrongpw' (password errada)
  const obsStatus = s => { OBS.status = s; obsListeners.forEach(f => { try { f(s, { url: OBS.url, code: OBS.lastCode }); } catch (e) {} }); };
  async function sha256b64(s){
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return btoa(String.fromCharCode.apply(null, new Uint8Array(b)));
  }
  function obsSend(payload){
    if (!OBS.ready) return;
    try {
      OBS.ws.send(JSON.stringify({ op: 6, d: { requestType: 'BroadcastCustomEvent', requestId: 't' + Date.now() + Math.random(),
        requestData: { eventData: { taydo: payload } } } }));
    } catch (e) {}
  }
  function obsRetry(){
    clearTimeout(OBS.timer);
    OBS.timer = setTimeout(obsConnect, OBS.delay);
    OBS.delay = Math.min(OBS.delay * 2, 15000);
  }
  function obsConnect(){
    let ws;
    try { ws = new WebSocket(OBS.url, 'obswebsocket.json'); } catch (e) { obsStatus('off'); return obsRetry(); }
    OBS.ws = ws; OBS.sentAuth = false;
    ws.onmessage = async ev => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.op === 0){                                   // Hello
        const d = { rpcVersion: 1, eventSubscriptions: 1 };   // 1 = General (inclui CustomEvent)
        if (m.d && m.d.authentication){
          if (!OBS.pw){ obsStatus('password'); try { ws.close(); } catch (e) {} return; }
          const secret = await sha256b64(OBS.pw + m.d.authentication.salt);
          d.authentication = await sha256b64(secret + m.d.authentication.challenge);
          OBS.sentAuth = true;
        }
        ws.send(JSON.stringify({ op: 1, d: d }));
      } else if (m.op === 2){                            // Identified
        OBS.ready = true; OBS.delay = 1000; obsStatus('ok');
        obsSend({ hello: true });                        // pede o estado atual aos outros
        const all = allMsgs(); if (all.length) obsSend({ state: all });
      } else if (m.op === 5 && m.d && m.d.eventType === 'CustomEvent'){
        const p = m.d.eventData && m.d.eventData.taydo; if (!p) return;
        if (p.msg) take(p.msg);
        if (p.state) p.state.forEach(take);
        if (p.hello){ const all = allMsgs(); if (all.length) obsSend({ state: all }); }
      }
    };
    ws.onclose = ev => {
      if (ws !== OBS.ws) return;                          // ligação antiga
      OBS.ready = false; OBS.lastCode = ev ? ev.code : 0;
      if (ev && ev.code === 4009) obsStatus(OBS.sentAuth ? 'wrongpw' : 'password');
      else if (OBS.status !== 'password' && OBS.status !== 'wrongpw') obsStatus('off');
      obsRetry();
    };
    ws.onerror = () => {};
  }
  function setObsPassword(pw, port){
    OBS.pw = pw || ''; wr('taydodrill_obspw', OBS.pw);
    if (port){ OBS.url = 'ws://127.0.0.1:' + String(port).replace(/\D/g, ''); wr('taydodrill_obsurl', OBS.url); }
    const old = OBS.ws; OBS.ws = null;
    try { old && old.close(); } catch (e) {}
    OBS.ready = false; OBS.delay = 1000; OBS.status = 'connecting'; obsStatus('connecting');
    clearTimeout(OBS.timer); obsConnect();
  }

  /* ---------------- 3) ntfy.sh (internet) ---------------- */
  let ntfyFail = 0, ntfyPause = 0;
  function ntfyPublish(msg){
    if (Date.now() < ntfyPause) return;
    fetch('https://ntfy.sh/' + TOPIC, { method: 'POST', body: JSON.stringify(msg) })
      .then(r => { if (r.ok) ntfyFail = 0; else throw 0; })
      .catch(() => { ntfyFail++; if (ntfyFail >= 3) ntfyPause = Date.now() + 5 * 60000; });   // pára 5 min se falhar
  }
  function ntfySubscribe(){
    let delay = 3000;
    (function connect(){
      let es;
      try { es = new EventSource('https://ntfy.sh/' + TOPIC + '/sse'); } catch (e) { netListeners.forEach(f => f(false)); return; }
      es.onopen = () => { delay = 3000; netListeners.forEach(f => f(true)); };
      es.onmessage = e => { try { const m = JSON.parse(e.data); if (m.event === 'message') take(JSON.parse(m.message)); } catch (err) {} };
      es.onerror = () => {
        netListeners.forEach(f => f(false));
        es.close();                                         // sem tentativas em rajada
        setTimeout(connect, delay); delay = Math.min(delay * 2, 5 * 60000);
      };
    })();
    // últimas alterações guardadas no canal (para quando a página abre)
    fetch('https://ntfy.sh/' + TOPIC + '/json?poll=1&since=12h')
      .then(r => r.text())
      .then(txt => txt.trim().split('\n').forEach(l => { try { const m = JSON.parse(l); if (m.event === 'message') take(JSON.parse(m.message)); } catch (e) {} }))
      .catch(() => {});
  }

  /* ---------------- enviar / arrancar ---------------- */
  function set(k, v){
    const t = Math.max(Date.now(), stamp[k] + 1);
    if (!apply(k, v, t)) return;
    const msg = (k === 'brand') ? { id: v, t: t } : { k: k, v: v, t: t };
    if (bc) bc.postMessage(msg);
    obsSend({ msg: msg });
    ntfyPublish(msg);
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
    obsConnect();
    ntfySubscribe();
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
    on(fn){ listeners.push(fn); Object.keys(state).forEach(k => { try { fn(k, state[k]); } catch (e) {} }); if (!started){ started = true; start(); } },
    onNet(fn){ netListeners.push(fn); },
    onObs(fn){ obsListeners.push(fn); fn(OBS.status, { url: OBS.url, code: OBS.lastCode }); },
    obsUrl: () => OBS.url,
    obsPassword: setObsPassword,
    hasObsPassword: () => !!OBS.pw,
    timer: timer, elapsed: elapsed, fmt: fmt
  };
})();
