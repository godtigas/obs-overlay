/* ============================================================
   TAYDODRILL — LISTA DE LOGOS + SINCRONIZAÇÃO (painel <-> overlays)
   ------------------------------------------------------------
   Para ACRESCENTAR um logo: copia uma linha da lista "logos",
   muda id/name/src e ajusta:
     h = altura em px na barra (a barra tem 62px)
     y = deslocamento vertical (negativo = sobe)
   Depois envia este ficheiro + a imagem para o GitHub.
   ============================================================ */
window.TAYDO = (function(){
  const CFG = {
    // canal de sincronização (ntfy.sh). Não partilhes este nome.
    topic: 'taydodrill-logo-e20535ca0a29',
    defaultBrand: 'palmslots',
    logos: [
      {id:'none', name:'Sem logo', src:'', h:0, y:0},
      {id:'palmslots', name:'PalmSlots', src:'taydodrill_logo_palmslots.png', h:54, y:-6},
      {id:'ginjinha', name:'Ginjinha', src:'taydodrill_logo_ginjinha.png', h:58, y:-1},
      {id:'spartibet', name:'SpartiBet', src:'logo-light-CF2UwOSX.png', h:40, y:0},
      {id:'22bet', name:'22bet', src:'taydodrill_logo_22bet.png', h:46, y:0},
      {id:'coldbet', name:'ColdBet', src:'taydodrill_logo_coldbet.png', h:50, y:0},
      {id:'leon', name:'Leon', src:'taydodrill_logo_leon.png', h:44, y:-4},
      {id:'granawin', name:'GranaWin', src:'taydodrill_logo_granawin.png', h:48, y:0},
      {id:'spinko', name:'Spinko', src:'taydodrill_logo_new.png', h:40, y:0},
      {id:'better', name:'Better', src:'taydodrill_logo_better.png', h:50, y:0},
      {id:'cbbet', name:'CB Bet', src:'taydodrill_logo_cbbet.png', h:50, y:0},
      {id:'db', name:'DBbet', src:'taydodrill_logo_db.png', h:40, y:0},
      {id:'aetheria', name:'Aetheria', src:'taydodrill_logo_aetheria.png', h:40, y:0},
      {id:'pubs', name:'Pubs', src:'taydodrill_logo_pubs.png', h:46, y:0},
      {id:'jackquornex', name:'Jackquornex', src:'taydodrill_logo_jackquornex3.png', h:40, y:0},
      {id:'bettilt', name:'Bettilt', src:'bettilt_logo_small.png', h:56, y:0},
      {id:'azurslot', name:'AzurSlot', src:'logo_azurslot.svg', h:38, y:0}
    ]
  };

  const KEY = 'taydodrill_brand';
  const get = id => CFG.logos.find(l => l.id === id);
  const readLocal = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } };
  const writeLocal = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} };
  let bc = null; try { bc = new BroadcastChannel(KEY); } catch (e) {}

  function publish(id){
    const s = { id: id, t: Date.now() };
    writeLocal(s);
    if (bc) bc.postMessage(s);
    return fetch('https://ntfy.sh/' + CFG.topic, { method: 'POST', body: JSON.stringify(s) })
      .then(r => r.ok).catch(() => false);
  }

  // cb(id) é chamado sempre que o logo escolhido muda. onNet(true/false) = estado da ligação.
  function subscribe(cb, onNet){
    let cur = readLocal();
    if (!cur || !get(cur.id)) cur = { id: CFG.defaultBrand, t: 0 };
    cb(cur.id);
    const take = s => {
      if (!s || !s.id || !get(s.id) || typeof s.t !== 'number') return;
      if (s.t <= cur.t) return;
      cur = s; writeLocal(s); cb(s.id);
    };
    window.addEventListener('storage', e => { if (e.key === KEY) take(readLocal()); });
    if (bc) bc.onmessage = e => take(e.data);
    setInterval(() => take(readLocal()), 1000);

    // último valor guardado no canal (para quando a overlay recarrega)
    fetch('https://ntfy.sh/' + CFG.topic + '/json?poll=1&since=all')
      .then(r => r.text())
      .then(txt => {
        const msgs = txt.trim().split('\n').map(l => { try { return JSON.parse(l); } catch (e) { return null; } })
                        .filter(m => m && m.event === 'message');
        if (msgs.length){ try { take(JSON.parse(msgs[msgs.length - 1].message)); } catch (e) {} }
      }).catch(() => {});

    // mudanças em tempo real
    function connect(){
      let es;
      try { es = new EventSource('https://ntfy.sh/' + CFG.topic + '/sse'); } catch (e) { onNet && onNet(false); return; }
      es.onopen = () => onNet && onNet(true);
      es.onmessage = e => { try { const m = JSON.parse(e.data); if (m.event === 'message') take(JSON.parse(m.message)); } catch (err) {} };
      es.onerror = () => { onNet && onNet(false); };
    }
    connect();
  }

  return { CFG: CFG, get: get, publish: publish, subscribe: subscribe };
})();
