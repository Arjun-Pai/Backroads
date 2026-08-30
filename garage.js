/**
 * garage.js — Backroads (Grok's output, unmodified)
 * Car catalog, garage UI, HUD (speed / cash / fuel), fuel drain + refuel mechanic.
 * Reads/writes only window.gameState.
 *
 * Expected gameState shape (extend as needed):
 * {
 *   cash: number,
 *   fuelLevel: number,          // 0–100
 *   currentCarId: string,
 *   ownedCarIds: string[],
 *   position: { x: number, y: number, z: number },
 *   speed: number,              // current speed in units (set by driving module)
 *   unlockedCities: string[],
 *   isRefueling: boolean,       // set by this module
 *   canAccelerate: boolean,     // false when fuel === 0
 *   gasStations: Array<{ id, position: {x,y,z}, pricePerUnit: number }>
 * }
 */

(function () {
  'use strict';

  // ────────────────────────────────────────────────
  // Car Catalog
  // ────────────────────────────────────────────────
  const CAR_CATALOG = [
    {
      id: 'beater',
      name: 'Rusty Beater',
      price: 0,
      stats: { speed: 60, accel: 40, handling: 45 },
      description: 'Free starter. Barely runs.'
    },
    {
      id: 'hatch',
      name: 'City Hatch',
      price: 2500,
      stats: { speed: 85, accel: 70, handling: 75 },
      description: 'Nimble around town.'
    },
    {
      id: 'sedan',
      name: 'Highway Sedan',
      price: 6500,
      stats: { speed: 110, accel: 65, handling: 60 },
      description: 'Comfortable cruiser.'
    },
    {
      id: 'muscle',
      name: 'Road Muscle',
      price: 12000,
      stats: { speed: 145, accel: 90, handling: 55 },
      description: 'Straight-line king.'
    },
    {
      id: 'sport',
      name: 'Track Sport',
      price: 28000,
      stats: { speed: 165, accel: 95, handling: 90 },
      description: 'Balanced high performer.'
    },
    {
      id: 'supercar',
      name: 'Apex Supercar',
      price: 75000,
      stats: { speed: 210, accel: 100, handling: 85 },
      description: 'Insane top end. Thirsty.'
    }
  ];

  // ────────────────────────────────────────────────
  // Constants
  // ────────────────────────────────────────────────
  const FUEL_CAPACITY = 100;
  const FUEL_DRAIN_RATE = 0.8;          // % per second at full throttle feel
  const REFUEL_DURATION_MS = 3500;      // real seconds player is vulnerable
  const REFUEL_RANGE = 12;              // distance units to gas station
  const BASE_PRICE_PER_UNIT = 0.45;     // cash per fuel %
  const PRICE_FLUCTUATION = 0.35;       // ±35 %

  // ────────────────────────────────────────────────
  // Internal state (not on gameState)
  // ────────────────────────────────────────────────
  let garageOpen = false;
  let refuelTimer = null;
  let refuelStart = 0;
  let lastFuelTick = performance.now();
  let hudEls = {};
  let garageEls = {};
  let refuelPromptEl = null;

  // ────────────────────────────────────────────────
  // Ensure gameState defaults
  // ────────────────────────────────────────────────
  function ensureState() {
    const gs = window.gameState;
    if (!gs) {
      console.error('[garage] window.gameState missing');
      return null;
    }
    if (typeof gs.cash !== 'number') gs.cash = 1500;
    if (typeof gs.fuelLevel !== 'number') gs.fuelLevel = 75;
    if (!gs.currentCarId) gs.currentCarId = 'beater';
    if (!Array.isArray(gs.ownedCarIds)) gs.ownedCarIds = ['beater'];
    if (!gs.position) gs.position = { x: 0, y: 0, z: 0 };
    if (typeof gs.speed !== 'number') gs.speed = 0;
    if (typeof gs.isRefueling !== 'boolean') gs.isRefueling = false;
    if (typeof gs.canAccelerate !== 'boolean') gs.canAccelerate = true;
    if (!Array.isArray(gs.gasStations)) gs.gasStations = [];
    return gs;
  }

  // ────────────────────────────────────────────────
  // DOM Helpers
  // ────────────────────────────────────────────────
  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => {
      if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
      else if (k === 'className') node.className = v;
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      else node.setAttribute(k, v);
    });
    children.forEach(c => {
      if (typeof c === 'string') node.appendChild(document.createTextNode(c));
      else if (c) node.appendChild(c);
    });
    return node;
  }

  // ────────────────────────────────────────────────
  // Styles (injected once)
  // ────────────────────────────────────────────────
  function injectStyles() {
    if (document.getElementById('backroads-garage-styles')) return;
    const css = `
      #br-hud {
        position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
        display: flex; gap: 28px; align-items: flex-end;
        font-family: 'Segoe UI', system-ui, sans-serif;
        color: #e8f0ff; pointer-events: none; z-index: 100;
        text-shadow: 0 2px 8px rgba(0,0,0,0.7);
      }
      #br-hud .gauge {
        background: rgba(8,12,24,0.72); border: 1px solid rgba(120,160,255,0.25);
        border-radius: 12px; padding: 10px 16px; min-width: 110px; text-align: center;
        backdrop-filter: blur(6px);
      }
      #br-hud .label { font-size: 11px; letter-spacing: 0.12em; opacity: 0.65; text-transform: uppercase; }
      #br-hud .value { font-size: 22px; font-weight: 600; margin-top: 2px; }
      #br-hud .bar {
        height: 6px; background: rgba(255,255,255,0.12); border-radius: 3px; margin-top: 6px; overflow: hidden;
      }
      #br-hud .bar > div { height: 100%; border-radius: 3px; transition: width 0.15s linear; }
      #br-hud .fuel-bar > div { background: linear-gradient(90deg, #ff4d4d, #ffcc00, #4dff88); }
      #br-hud .fuel-low .value { color: #ff6b6b; animation: pulse 0.9s infinite; }
      @keyframes pulse { 50% { opacity: 0.45; } }

      #br-garage-overlay {
        position: fixed; inset: 0; background: rgba(4,8,18,0.88);
        display: none; z-index: 200; overflow-y: auto;
        font-family: 'Segoe UI', system-ui, sans-serif; color: #eef3ff;
      }
      #br-garage-overlay.open { display: block; }
      #br-garage-inner {
        max-width: 960px; margin: 40px auto; padding: 0 20px 60px;
      }
      #br-garage-header {
        display: flex; justify-content: space-between; align-items: center;
        margin-bottom: 28px; border-bottom: 1px solid rgba(120,160,255,0.2); padding-bottom: 16px;
      }
      #br-garage-header h1 { margin: 0; font-size: 28px; font-weight: 600; letter-spacing: 0.04em; }
      #br-garage-close {
        background: transparent; border: 1px solid rgba(180,200,255,0.4); color: #c8d8ff;
        padding: 8px 18px; border-radius: 8px; cursor: pointer; font-size: 14px;
      }
      #br-garage-close:hover { background: rgba(120,160,255,0.15); }
      #br-car-grid {
        display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 18px;
      }
      .br-car-card {
        background: rgba(16,24,48,0.85); border: 1px solid rgba(100,140,220,0.25);
        border-radius: 14px; padding: 18px; transition: border-color 0.2s, transform 0.15s;
      }
      .br-car-card:hover { border-color: rgba(140,180,255,0.55); transform: translateY(-2px); }
      .br-car-card.owned { border-color: rgba(80,200,120,0.45); }
      .br-car-card.selected { border-color: #6af0ff; box-shadow: 0 0 0 1px #6af0ff; }
      .br-car-name { font-size: 18px; font-weight: 600; margin: 0 0 4px; }
      .br-car-price { font-size: 14px; opacity: 0.75; margin-bottom: 10px; }
      .br-car-desc { font-size: 13px; opacity: 0.6; margin-bottom: 12px; min-height: 32px; }
      .br-stats { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; margin-bottom: 14px; font-size: 12px; }
      .br-stat { background: rgba(0,0,0,0.25); border-radius: 6px; padding: 6px 4px; text-align: center; }
      .br-stat span { display: block; opacity: 0.55; font-size: 10px; letter-spacing: 0.06em; }
      .br-card-actions { display: flex; gap: 8px; }
      .br-btn {
        flex: 1; padding: 9px 0; border-radius: 8px; border: none; cursor: pointer;
        font-size: 13px; font-weight: 600; letter-spacing: 0.03em; transition: opacity 0.15s;
      }
      .br-btn:disabled { opacity: 0.35; cursor: not-allowed; }
      .br-btn-buy { background: #3a7cff; color: #fff; }
      .br-btn-buy:hover:not(:disabled) { background: #5a94ff; }
      .br-btn-select { background: #1a9e6a; color: #fff; }
      .br-btn-select:hover:not(:disabled) { background: #22c484; }
      .br-btn-selected { background: transparent; border: 1px solid #6af0ff; color: #6af0ff; cursor: default; }

      #br-refuel-prompt {
        position: fixed; bottom: 110px; left: 50%; transform: translateX(-50%);
        background: rgba(10,18,36,0.9); border: 1px solid rgba(255,200,80,0.5);
        color: #ffe8a0; padding: 12px 22px; border-radius: 10px; font-size: 15px;
        font-family: system-ui, sans-serif; z-index: 110; display: none;
        pointer-events: auto; text-align: center; min-width: 220px;
        box-shadow: 0 8px 24px rgba(0,0,0,0.4);
      }
      #br-refuel-prompt.visible { display: block; }
      #br-refuel-prompt button {
        margin-top: 8px; background: #e8a020; color: #1a1200; border: none;
        padding: 8px 20px; border-radius: 6px; font-weight: 600; cursor: pointer; font-size: 14px;
      }
      #br-refuel-prompt button:disabled { opacity: 0.4; cursor: not-allowed; }
      #br-refuel-progress {
        height: 4px; background: rgba(255,255,255,0.15); border-radius: 2px; margin-top: 10px; overflow: hidden;
      }
      #br-refuel-progress > div { height: 100%; background: #ffc040; width: 0%; transition: width 0.1s linear; }
    `;
    const style = el('style', { id: 'backroads-garage-styles' });
    style.textContent = css;
    document.head.appendChild(style);
  }

  // ────────────────────────────────────────────────
  // HUD
  // ────────────────────────────────────────────────
  function buildHUD() {
    if (document.getElementById('br-hud')) return;

    const speedVal = el('div', { className: 'value', id: 'br-speed-val' }, ['0']);
    const cashVal = el('div', { className: 'value', id: 'br-cash-val' }, ['$0']);
    const fuelVal = el('div', { className: 'value', id: 'br-fuel-val' }, ['100%']);
    const fuelFill = el('div', { style: { width: '100%' } });
    const fuelBar = el('div', { className: 'bar fuel-bar' }, [fuelFill]);

    const speedG = el('div', { className: 'gauge' }, [
      el('div', { className: 'label' }, ['Speed']),
      speedVal,
      el('div', { className: 'label', style: { marginTop: '2px', fontSize: '10px' } }, ['km/h'])
    ]);
    const cashG = el('div', { className: 'gauge' }, [
      el('div', { className: 'label' }, ['Cash']),
      cashVal
    ]);
    const fuelG = el('div', { className: 'gauge', id: 'br-fuel-gauge' }, [
      el('div', { className: 'label' }, ['Fuel']),
      fuelVal,
      fuelBar
    ]);

    const hud = el('div', { id: 'br-hud' }, [speedG, cashG, fuelG]);
    document.body.appendChild(hud);

    hudEls = { speedVal, cashVal, fuelVal, fuelFill, fuelG };
  }

  function updateHUD() {
    const gs = ensureState();
    if (!gs || !hudEls.speedVal) return;

    const spd = Math.max(0, Math.round(gs.speed || 0));
    hudEls.speedVal.textContent = String(spd);
    hudEls.cashVal.textContent = '$' + Math.floor(gs.cash).toLocaleString();
    const fuel = Math.max(0, Math.min(FUEL_CAPACITY, gs.fuelLevel));
    hudEls.fuelVal.textContent = Math.round(fuel) + '%';
    hudEls.fuelFill.style.width = fuel + '%';

    if (fuel <= 15) hudEls.fuelG.classList.add('fuel-low');
    else hudEls.fuelG.classList.remove('fuel-low');
  }

  // ────────────────────────────────────────────────
  // Garage UI
  // ────────────────────────────────────────────────
  function buildGarage() {
    if (document.getElementById('br-garage-overlay')) return;

    const closeBtn = el('button', {
      id: 'br-garage-close',
      onClick: () => closeGarage()
    }, ['Close (G)']);

    const header = el('div', { id: 'br-garage-header' }, [
      el('h1', {}, ['Garage']),
      closeBtn
    ]);

    const grid = el('div', { id: 'br-car-grid' });
    const inner = el('div', { id: 'br-garage-inner' }, [header, grid]);
    const overlay = el('div', { id: 'br-garage-overlay' }, [inner]);
    document.body.appendChild(overlay);

    garageEls = { overlay, grid };
    renderCarCards();
  }

  function renderCarCards() {
    const gs = ensureState();
    if (!gs || !garageEls.grid) return;

    garageEls.grid.innerHTML = '';
    CAR_CATALOG.forEach(car => {
      const owned = gs.ownedCarIds.includes(car.id);
      const selected = gs.currentCarId === car.id;
      const canAfford = gs.cash >= car.price;

      const stats = el('div', { className: 'br-stats' }, [
        el('div', { className: 'br-stat' }, [
          el('span', {}, ['SPD']), String(car.stats.speed)
        ]),
        el('div', { className: 'br-stat' }, [
          el('span', {}, ['ACC']), String(car.stats.accel)
        ]),
        el('div', { className: 'br-stat' }, [
          el('span', {}, ['HND']), String(car.stats.handling)
        ])
      ]);

      let actionBtn;
      if (selected) {
        actionBtn = el('button', { className: 'br-btn br-btn-selected', disabled: true }, ['Selected']);
      } else if (owned) {
        actionBtn = el('button', {
          className: 'br-btn br-btn-select',
          onClick: () => selectCar(car.id)
        }, ['Select']);
      } else {
        actionBtn = el('button', {
          className: 'br-btn br-btn-buy',
          disabled: !canAfford,
          onClick: () => buyCar(car.id)
        }, [canAfford ? 'Buy' : 'Too expensive']);
      }

      const card = el('div', {
        className: 'br-car-card' + (owned ? ' owned' : '') + (selected ? ' selected' : '')
      }, [
        el('div', { className: 'br-car-name' }, [car.name]),
        el('div', { className: 'br-car-price' }, [
          car.price === 0 ? 'Free' : '$' + car.price.toLocaleString()
        ]),
        el('div', { className: 'br-car-desc' }, [car.description]),
        stats,
        el('div', { className: 'br-card-actions' }, [actionBtn])
      ]);
      garageEls.grid.appendChild(card);
    });
  }

  function openGarage() {
    const gs = ensureState();
    if (!gs) return;
    garageOpen = true;
    if (garageEls.overlay) garageEls.overlay.classList.add('open');
    renderCarCards();
  }

  function closeGarage() {
    garageOpen = false;
    if (garageEls.overlay) garageEls.overlay.classList.remove('open');
  }

  function toggleGarage() {
    if (garageOpen) closeGarage();
    else openGarage();
  }

  function buyCar(id) {
    const gs = ensureState();
    if (!gs) return;
    const car = CAR_CATALOG.find(c => c.id === id);
    if (!car || gs.ownedCarIds.includes(id)) return;
    if (gs.cash < car.price) return;

    gs.cash -= car.price;
    gs.ownedCarIds.push(id);
    gs.currentCarId = id;
    updateHUD();
    renderCarCards();
    console.log(`[garage] Bought ${car.name}`);
  }

  function selectCar(id) {
    const gs = ensureState();
    if (!gs) return;
    if (!gs.ownedCarIds.includes(id)) return;
    gs.currentCarId = id;
    renderCarCards();
    console.log(`[garage] Selected ${id}`);
  }

  // ────────────────────────────────────────────────
  // Fuel system
  // ────────────────────────────────────────────────
  function getCurrentCar() {
    const gs = ensureState();
    if (!gs) return CAR_CATALOG[0];
    return CAR_CATALOG.find(c => c.id === gs.currentCarId) || CAR_CATALOG[0];
  }

  /** Call every frame (or from your game loop) with deltaTime in seconds */
  function updateFuel(dt) {
    const gs = ensureState();
    if (!gs) return;

    // Block acceleration when empty
    if (gs.fuelLevel <= 0) {
      gs.fuelLevel = 0;
      gs.canAccelerate = false;
      if (!gs.isRefueling) updateHUD();
      return;
    }

    gs.canAccelerate = true;

    // Drain only while moving and not refueling
    if (!gs.isRefueling && (gs.speed || 0) > 1) {
      const car = getCurrentCar();
      // Heavier / faster cars drink more
      const thirst = 0.6 + (car.stats.speed / 250);
      const drain = FUEL_DRAIN_RATE * thirst * (gs.speed / 80) * dt;
      gs.fuelLevel = Math.max(0, gs.fuelLevel - drain);
    }

    updateHUD();
  }

  function distanceTo(a, b) {
    const dx = a.x - b.x;
    const dy = (a.y || 0) - (b.y || 0);
    const dz = a.z - b.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }

  function findNearestStation() {
    const gs = ensureState();
    if (!gs || !gs.gasStations.length) return null;
    let best = null;
    let bestDist = Infinity;
    for (const st of gs.gasStations) {
      const d = distanceTo(gs.position, st.position);
      if (d < bestDist) {
        bestDist = d;
        best = st;
      }
    }
    return bestDist <= REFUEL_RANGE ? best : null;
  }

  function fluctuatingPrice(station) {
    // Simple time-based fluctuation so price feels alive
    const t = Date.now() / 10000;
    const wave = Math.sin(t + (station.id ? station.id.length : 0)) * PRICE_FLUCTUATION;
    const base = station.pricePerUnit != null ? station.pricePerUnit : BASE_PRICE_PER_UNIT;
    return Math.max(0.15, base * (1 + wave));
  }

  function buildRefuelPrompt() {
    if (document.getElementById('br-refuel-prompt')) return;
    const progressFill = el('div');
    const progress = el('div', { id: 'br-refuel-progress' }, [progressFill]);
    const btn = el('button', { id: 'br-refuel-btn' }, ['Hold to Refuel']);
    const text = el('div', { id: 'br-refuel-text' }, ['Gas Station']);
    const prompt = el('div', { id: 'br-refuel-prompt' }, [text, btn, progress]);
    document.body.appendChild(prompt);
    refuelPromptEl = { prompt, text, btn, progressFill };
  }

  function updateRefuelUI() {
    const gs = ensureState();
    if (!gs || !refuelPromptEl) return;

    const station = findNearestStation();
    if (!station) {
      refuelPromptEl.prompt.classList.remove('visible');
      if (gs.isRefueling) cancelRefuel();
      return;
    }

    const price = fluctuatingPrice(station);
    const needed = FUEL_CAPACITY - gs.fuelLevel;
    const cost = Math.ceil(needed * price);

    if (gs.isRefueling) {
      const elapsed = performance.now() - refuelStart;
      const pct = Math.min(100, (elapsed / REFUEL_DURATION_MS) * 100);
      refuelPromptEl.progressFill.style.width = pct + '%';
      refuelPromptEl.text.textContent = `Refueling… ${Math.round(pct)}%`;
      refuelPromptEl.btn.disabled = true;
      refuelPromptEl.btn.textContent = 'Stay still';
    } else {
      refuelPromptEl.progressFill.style.width = '0%';
      refuelPromptEl.text.textContent = `Fuel $${price.toFixed(2)}/unit · Fill ≈ $${cost}`;
      refuelPromptEl.btn.disabled = gs.cash < 5 || gs.fuelLevel >= FUEL_CAPACITY - 0.5;
      refuelPromptEl.btn.textContent = gs.fuelLevel >= FUEL_CAPACITY - 0.5 ? 'Tank Full' : 'Refuel';
      refuelPromptEl.btn.onclick = () => startRefuel(station);
    }

    refuelPromptEl.prompt.classList.add('visible');
  }

  function startRefuel(station) {
    const gs = ensureState();
    if (!gs || gs.isRefueling) return;
    if (gs.fuelLevel >= FUEL_CAPACITY - 0.5) return;

    const price = fluctuatingPrice(station);
    const needed = FUEL_CAPACITY - gs.fuelLevel;
    const cost = Math.ceil(needed * price);

    // Pay upfront (or partial if not enough cash)
    const affordable = Math.min(needed, gs.cash / price);
    if (affordable < 1) return;

    const actualCost = Math.ceil(affordable * price);
    gs.cash -= actualCost;
    gs.isRefueling = true;
    // Player must stay near station; driving module should check isRefueling and zero velocity
    refuelStart = performance.now();

    if (refuelTimer) clearTimeout(refuelTimer);
    refuelTimer = setTimeout(() => {
      finishRefuel(affordable);
    }, REFUEL_DURATION_MS);

    updateHUD();
    updateRefuelUI();
  }

  function finishRefuel(amount) {
    const gs = ensureState();
    if (!gs) return;
    gs.fuelLevel = Math.min(FUEL_CAPACITY, gs.fuelLevel + amount);
    gs.isRefueling = false;
    gs.canAccelerate = gs.fuelLevel > 0;
    refuelTimer = null;
    updateHUD();
    updateRefuelUI();
    console.log(`[garage] Refueled +${amount.toFixed(1)}%`);
  }

  function cancelRefuel() {
    const gs = ensureState();
    if (!gs || !gs.isRefueling) return;
    // Partial refund not implemented — player loses the money if they drive away
    if (refuelTimer) {
      clearTimeout(refuelTimer);
      refuelTimer = null;
    }
    gs.isRefueling = false;
    updateRefuelUI();
  }

  // ────────────────────────────────────────────────
  // Public API (attach to window for other modules)
  // ────────────────────────────────────────────────
  function init() {
    ensureState();
    injectStyles();
    buildHUD();
    buildGarage();
    buildRefuelPrompt();
    updateHUD();

    // Keyboard: G toggles garage
    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyG' && !e.repeat && !e.target.matches('input, textarea')) {
        toggleGarage();
      }
      // Escape closes garage
      if (e.code === 'Escape' && garageOpen) closeGarage();
    });

    console.log('[garage] Initialized. Press G to open garage.');
  }

  /**
   * Call this every frame from your main loop.
   * @param {number} dt  delta time in seconds
   */
  function update(dt) {
    updateFuel(dt);
    updateRefuelUI();

    // Cancel refuel if player left the station
    const gs = window.gameState;
    if (gs && gs.isRefueling) {
      const station = findNearestStation();
      if (!station) cancelRefuel();
    }
  }

  // Expose for other modules
  window.BackroadsGarage = {
    init,
    update,
    openGarage,
    closeGarage,
    toggleGarage,
    getCatalog: () => CAR_CATALOG.slice(),
    getCurrentCar,
    CAR_CATALOG
  };

  // Auto-init when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
