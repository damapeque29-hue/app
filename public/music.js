'use strict';
/* Música de fondo: una tonadita alegre estilo marimba, hecha en el navegador (sin archivo de audio).
   Los celulares no dejan sonar música sola: empieza con el primer toque del cliente.
   El botón de bocina la prende o la apaga, y la página recuerda la elección. */
(() => {
  const KEY = 'ma-music';
  const btn = document.getElementById('musicBtn');
  if (!btn || !(window.AudioContext || window.webkitAudioContext)) { if (btn) btn.hidden = true; return; }

  let pref = 'on';
  try { pref = localStorage.getItem(KEY) || 'on'; } catch (_) {}

  const BPM = 168, BEAT = 60 / BPM, STEP = BEAT / 2; // corcheas
  const N = n => 440 * Math.pow(2, (n - 69) / 12);
  // Melodía (notas MIDI, 0 = silencio), 16 corcheas por compás, 4 compases: C - F - G - C
  const MEL = [
    72, 0, 76, 79, 0, 76, 79, 0, 81, 79, 76, 0, 74, 76, 72, 0,
    77, 0, 81, 84, 0, 81, 79, 0, 77, 76, 74, 0, 72, 74, 77, 0,
    79, 0, 83, 86, 0, 83, 81, 0, 79, 77, 76, 0, 74, 76, 79, 0,
    84, 0, 79, 76, 0, 79, 76, 0, 72, 74, 76, 79, 72, 0, 0, 0
  ];
  // Bajo y acordes: una nota por tiempo (cada 2 corcheas)
  const CH = [[48, [60, 64, 67]], [53, [60, 65, 69]], [55, [59, 62, 67]], [48, [60, 64, 67]]];

  let ctx, master, timer = null, next = 0, step = 0, playing = false;

  function setup() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = 0.0001;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp); comp.connect(ctx.destination);
  }
  // Sonido de marimba: dos senos con caída rápida
  function mallet(t, freq, vol, len) {
    [[1, vol], [4, vol * 0.25]].forEach(([mult, v]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = freq * mult;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(v, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len / (mult > 1 ? 3 : 1));
      o.connect(g); g.connect(master); o.start(t); o.stop(t + len + 0.05);
    });
  }
  function tick() {
    while (next < ctx.currentTime + 0.15) {
      const bar = Math.floor(step / 16) % 4, pos = step % 16;
      const m = MEL[step % MEL.length];
      if (m) mallet(next, N(m), 0.22, 0.45);
      if (pos % 2 === 0) {
        const [bass, chord] = CH[bar];
        if (pos % 4 === 0) mallet(next, N(bass), 0.3, 0.6);
        else chord.forEach(c => mallet(next, N(c), 0.06, 0.25));
      }
      next += STEP; step++;
    }
  }
  function start() {
    if (!ctx) setup();
    ctx.resume();
    if (!timer) { next = ctx.currentTime + 0.05; timer = setInterval(tick, 40); }
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(0.5, ctx.currentTime, 0.3);
    playing = true; paint();
  }
  function stop() {
    playing = false; paint();
    if (!ctx) return;
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.15);
    setTimeout(() => { if (!playing && timer) { clearInterval(timer); timer = null; } }, 600);
  }
  function paint() {
    btn.setAttribute('aria-pressed', String(playing));
    btn.setAttribute('aria-label', playing ? 'Apagar música' : 'Prender música');
    btn.classList.toggle('on', playing);
  }
  const remember = v => { pref = v; try { localStorage.setItem(KEY, v); } catch (_) {} };

  btn.addEventListener('click', e => {
    e.stopPropagation();
    if (playing) { stop(); remember('off'); } else { start(); remember('on'); }
  });
  // Primer toque en cualquier parte: si el cliente no la apagó antes, empieza la música.
  const first = e => {
    if (e.target.closest && e.target.closest('#musicBtn')) return;
    ['pointerdown', 'keydown'].forEach(t => removeEventListener(t, first, true));
    if (pref !== 'off' && !playing) start();
  };
  ['pointerdown', 'keydown'].forEach(t => addEventListener(t, first, true));

  // Si el cliente activa el sonido de un video, la música se calla para no encimarse.
  const quiet = e => { const v = e.target; if (v && v.tagName === 'VIDEO' && !v.muted && !v.paused && playing) stop(); };
  document.addEventListener('play', quiet, true);
  document.addEventListener('volumechange', quiet, true);
  // Al salir de la página o bloquear el celular, se pausa.
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend(); else if (playing) ctx.resume();
  });
  paint();
})();
