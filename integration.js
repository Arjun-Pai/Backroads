// integration.js  (Claude's job — glue + fixes)
//
// What this wires together:
//   game-core.js  -> engine, physics, camera, roads          (ChatGPT)
//   world.js      -> buildings, gas stations, minimap data   (Copilot)
//   garage.js     -> car catalog, HUD, fuel/refuel           (Grok)
//   events.js     -> traffic + live race events              (Gemini)
//   minimap.js    -> bottom-center minimap rendering
//
// Mismatches fixed here (see comments inline in world.js / this file):
//   - garage.js reads gameState.position/.speed; game-core keeps the real
//     transform on WORLD.player.mesh. Synced every frame below.
//   - events.js reads gameState.player.{x,y,currentCheckpoint}; created and
//     kept in sync every frame below (x = world X, y = world Z).
//   - Selected car stats from garage.js never touched game-core's physics
//     settings. applyCarStats() below pushes them in whenever the car changes.
//   - Fuel/refuel state from garage.js never actually stopped the car.
//     installFuelGate() below wraps game-core's input getters.
//   - Traffic cars / AI racers from events.js were logic-only, nothing drew
//     them. This file gives each one a box mesh and keeps it synced.
//   - No save/load existed. localStorage persistence added below.

(function () {
  // ────────────────────────────────────────────────
  // CRITICAL: create the shared state object FIRST,
  // before any other script's DOMContentLoaded runs.
  // ────────────────────────────────────────────────
  window.gameState = {
    cash: 1500,
    fuelLevel: 75,
    currentCarId: 'beater',
    ownedCarIds: ['beater'],
    position: { x: 0, y: 0, z: 0 },
    speed: 0,
    unlockedCities: ['Pinecrest', 'Riverton', 'Redvale', 'Harbor Point'],
    isRefueling: false,
    canAccelerate: true,
    gasStations: [],          // filled later by world.js / initWorldExtras
    player: { x: 0, y: 0, currentCheckpoint: 0 }
  };

  const CITY_ANCHORS = [
    { x: -900, z: -300, name: 'Pinecrest' },
    { x: 0, z: 0, name: 'Riverton' },
    { x: 850, z: 420, name: 'Redvale' },
    { x: 1450, z: -260, name: 'Harbor Point' }
  ];

  const SPEED_DISPLAY_SCALE = 2.2; // world units/sec -> HUD "km/h"
  const SAVE_KEY = 'backroadsSave';

  let booted = false;
  let running = false;
  let lastAppliedCarId = null;
  let minimapCanvas = null;
  let raceHudEls = null;
  let trafficMeshes = new Map();
  let racerMeshes = [];

  // ── Save / load ──────────────────────────────────────────────
  function loadSave() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      // Merge saved data into the already-created gameState
      Object.assign(window.gameState, data);
    } catch (e) {
      console.warn('[integration] could not load save', e);
    }
  }

  function saveGame() {
    try {
      const gs = window.gameState || {};
      const data = {
        cash: gs.cash,
        fuelLevel: gs.fuelLevel,
        ownedCarIds: gs.ownedCarIds,
        currentCarId: gs.currentCarId,
        unlockedCities: gs.unlockedCities
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch (e) {
      console.warn('[integration] could not save game', e);
    }
  }

  // ── Car stats -> physics ─────────────────────────────────────
  function applyCarStats(car) {
    const WORLD = window.BackroadsWorld.WORLD;
    const s = car.stats;
    WORLD.settings.maxSpeed = 30 + s.speed * 0.6;
    WORLD.settings.acceleration = 10 + s.accel * 0.35;
    WORLD.settings.brake = 30 + s.accel * 0.3;
    WORLD.settings.steering = 0.9 + (s.handling / 100) * 1.3;
    WORLD.settings.lateralGrip = 3 + (s.handling / 100) * 7;
  }

  // ── Fuel gate: stop the car when empty or refueling ─────────
  function installFuelGate() {
    const WORLD = window.BackroadsWorld.WORLD;
    const raw = WORLD.controls;
    WORLD.controls = {
      get throttle() {
        const gs = window.gameState;
        if (gs.isRefueling || gs.canAccelerate === false) return 0;
        return raw.throttle;
      },
      get brake() {
        return window.gameState.isRefueling ? 1 : raw.brake;
      },
      get steer() {
        return window.gameState.isRefueling ? 0 : raw.steer;
      }
    };
  }

  // ── Traffic / AI racer 3D representation ─────────────────────
  function makeCarMesh(color) {
    const geo = new THREE.BoxGeometry(2, 1.2, 4);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    window.BackroadsWorld.WORLD.scene.add(mesh);
    return mesh;
  }

  function syncTrafficMeshes() {
    const traffic = EventSystem.getTraffic();
    traffic.forEach(car => {
      if (!trafficMeshes.has(car)) {
        trafficMeshes.set(car, makeCarMesh(0x9aa0a6));
      }
      const mesh = trafficMeshes.get(car);
      mesh.position.set(car.x, 0.6, car.y);
    });
  }

  function syncRacerMeshes() {
    const racers = EventSystem.getAiRacers();
    if (racerMeshes.length !== racers.length) {
      racerMeshes.forEach(m => window.BackroadsWorld.WORLD.scene.remove(m));
      racerMeshes = racers.map(() => makeCarMesh(0xff9a2e));
    }
    racers.forEach((car, i) => {
      racerMeshes[i].position.set(car.x, 0.6, car.y);
      racerMeshes[i].visible = !car.finished;
    });
  }

  // ── Race HUD (countdown / standings / payout) ────────────────
  function buildRaceHud() {
    const el = document.createElement('div');
    el.id = 'br-race-hud';
    Object.assign(el.style, {
      position: 'fixed', top: '18px', left: '50%', transform: 'translateX(-50%)',
      color: '#fff', fontFamily: 'system-ui, sans-serif', textAlign: 'center',
      zIndex: '95', pointerEvents: 'none', textShadow: '0 2px 8px rgba(0,0,0,0.8)',
      display: 'none'
    });
    document.body.appendChild(el);
    raceHudEls = el;
  }

  function updateRaceHud() {
    const race = EventSystem.getRaceState();
    if (!raceHudEls) return;

    if (race.state === 'countdown') {
      raceHudEls.style.display = 'block';
      raceHudEls.style.fontSize = '48px';
      raceHudEls.textContent = race.timer > 0.15 ? String(Math.ceil(race.timer)) : 'GO!';
    } else if (race.state === 'racing') {
      raceHudEls.style.display = 'block';
      raceHudEls.style.fontSize = '18px';
      raceHudEls.textContent = `Checkpoint ${window.gameState.player.currentCheckpoint} — hold on`;
    } else if (race.state === 'finished') {
      raceHudEls.style.display = 'block';
      raceHudEls.style.fontSize = '22px';
      const place = race.standings.findIndex(r => r.isPlayer) + 1;
      raceHudEls.textContent = place > 0 ? `Finished ${place}${ordinal(place)}!` : 'Race over';
    } else {
      raceHudEls.style.display = 'none';
    }
  }

  function ordinal(n) {
    if (n === 1) return 'st';
    if (n === 2) return 'nd';
    if (n === 3) return 'rd';
    return 'th';
  }

  // ── Player <-> gameState bridge ───────────────────────────────
  function syncGameState() {
    const gs = window.gameState;
    const WORLD = window.BackroadsWorld.WORLD;
    const p = WORLD.player;

    gs.position = { x: p.mesh.position.x, y: p.mesh.position.y, z: p.mesh.position.z };
    gs.speed = Math.abs(p.speed) * SPEED_DISPLAY_SCALE;

    if (!gs.player) gs.player = { x: 0, y: 0, currentCheckpoint: 0 };
    gs.player.x = p.mesh.position.x;
    gs.player.y = p.mesh.position.z; // events.js's "y" is our world Z
    gs.player.speed = gs.speed;

    // Car swapped in the garage? push its stats into the physics engine.
    if (gs.currentCarId !== lastAppliedCarId) {
      applyCarStats(window.BackroadsGarage.getCurrentCar());
      lastAppliedCarId = gs.currentCarId;
    }
  }

  function updateRaceProgress() {
    const race = EventSystem.getRaceState();
    if (race.state !== 'racing') return;
    const gs = window.gameState;
    const target = race.checkpoints[gs.player.currentCheckpoint];
    if (!target) return;
    if (Math.hypot(gs.player.x - target.x, gs.player.y - target.y) < 30) {
      gs.player.currentCheckpoint++;
    }
  }

  // ── Boot ──────────────────────────────────────────────────────
  function bootGame() {
    if (booted) return;
    booted = true;

    const world = window.initWorld(CITY_ANCHORS);
    const extras = window.initWorldExtras(world.scene, world.cities, world.roadPath);

    // world extras usually publish gas stations — keep gameState in sync
    if (extras && Array.isArray(extras.gasStations)) {
      window.gameState.gasStations = extras.gasStations;
    }

    window.gameState.unlockedCities = window.gameState.unlockedCities || CITY_ANCHORS.map(c => c.name);
    window.gameState.player = { x: 0, y: 0, currentCheckpoint: 0 };

    installFuelGate();
    applyCarStats(window.BackroadsGarage.getCurrentCar());
    lastAppliedCarId = window.gameState.currentCarId;

    EventSystem.initEvents(extras); // { paths, events }
    buildRaceHud();

    minimapCanvas = document.getElementById('minimap');
    window.attachMinimap(minimapCanvas);

    requestAnimationFrame(frame);
  }

  function frame(t) {
    requestAnimationFrame(frame);
    if (!running) return;

    const dt = window.BackroadsWorld.WORLD.clock.getDelta();

    window.update(dt);                    // game-core: physics + camera + render
    syncGameState();                      // bridge position/speed/player into gameState
    window.BackroadsGarage.update(dt);    // fuel drain / refuel prompt
    EventSystem.update(dt);               // traffic + race state machine
    updateRaceProgress();                 // player checkpoint detection

    syncTrafficMeshes();
    syncRacerMeshes();
    updateRaceHud();

    const mapData = window.getMapData();
    mapData.events = EventSystem.getActiveEvent() ? [EventSystem.getActiveEvent()] : [];
    mapData.traffic = EventSystem.getTraffic();
    window.minimapRenderer(minimapCanvas, mapData);
  }

  // ── Settings panel (minimal) ─────────────────────────────────
  function buildSettingsPanel() {
    const panel = document.createElement('div');
    panel.id = 'br-settings';
    Object.assign(panel.style, {
      position: 'fixed', inset: '0', display: 'none', placeItems: 'center',
      background: 'rgba(4,8,18,0.88)', zIndex: '210', fontFamily: 'system-ui, sans-serif'
    });
    panel.innerHTML = `
      <div style="width:min(360px,90vw);padding:28px;border-radius:16px;background:rgba(16,24,48,0.9);color:#eef3ff;text-align:center;">
        <h2 style="margin:0 0 18px;">Settings</h2>
        <p style="opacity:.7;font-size:13px;margin-bottom:22px;">WASD / Arrows to drive · Space to drift · G for garage</p>
        <button id="br-settings-resume" style="width:100%;padding:12px;margin-bottom:10px;border:none;border-radius:8px;background:#3a7cff;color:#fff;font-weight:600;cursor:pointer;">Resume</button>
        <button id="br-settings-menu" style="width:100%;padding:12px;border:none;border-radius:8px;background:transparent;border:1px solid rgba(180,200,255,.4);color:#c8d8ff;cursor:pointer;">Back to Menu</button>
      </div>`;
    document.body.appendChild(panel);

    panel.querySelector('#br-settings-resume').onclick = () => {
      panel.style.display = 'none';
      running = true;
    };
    panel.querySelector('#br-settings-menu').onclick = () => {
      panel.style.display = 'none';
      running = false;
      document.getElementById('menu').style.display = 'grid';
    };
    return panel;
  }

  // ── Wire up menu buttons + keyboard ──────────────────────────
  document.addEventListener('DOMContentLoaded', () => {
    loadSave();   // now safely merges into the already-existing gameState

    const menu = document.getElementById('menu');
    const settingsPanel = buildSettingsPanel();

    document.getElementById('play').onclick = () => {
      bootGame();
      running = true;
      menu.style.display = 'none';
    };

    document.getElementById('garage').onclick = () => {
      bootGame();
      window.BackroadsGarage.openGarage();
    };

    document.getElementById('settings').onclick = () => {
      settingsPanel.style.display = 'grid';
    };

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && booted && menu.style.display === 'none') {
        const garageIsOpen = document.getElementById('br-garage-overlay') &&
          document.getElementById('br-garage-overlay').classList.contains('open');
        if (!garageIsOpen) {
          const showing = settingsPanel.style.display === 'grid';
          settingsPanel.style.display = showing ? 'none' : 'grid';
          running = showing; // resume if we just closed it, pause if we opened it
        }
      }
    });

    setInterval(saveGame, 15000);
    window.addEventListener('beforeunload', saveGame);
  });
})();
