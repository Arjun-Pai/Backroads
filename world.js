// world.js  (Copilot's output — patched for integration)
//
// FIXES vs the original file Copilot gave us:
//   1. It called initWorld(cityAnchors) a SECOND time (game-core.js already
//      calls it). That would have built two overlapping scenes/roads.
//      -> renamed to initWorldExtras(scene, cities, roadPath) and it now
//         just ADDS buildings + gas stations onto game-core's existing scene.
//   2. Its gas stations were { type, x, z } — garage.js needs
//      { id, position:{x,y,z}, pricePerUnit }. Now emits both shapes so
//      garage.js AND minimap.js are happy without touching either file.
//   3. getMapData() read window.gameState.position, which didn't exist yet
//      at the time this ran. Now reads the live player position straight
//      off game-core's WORLD object, which always exists once booted.
//   4. Added `paths` (closed loops around each city) and `events` (loop
//      start markers) — events.js needs both and neither existed before.

(function () {
  const CITY_HALF = 260;          // stay inside game-core's flattened city area
  const CITY_BLOCK_SIZE = 90;
  const GAS_INTERVAL = 900;       // meters between gas stations along the highway

  let gasStations = []; // { id, x, z, position:{x,y,z}, pricePerUnit }

  function createBuilding(x, z) {
    const h = 30 + Math.random() * 90;
    const geometry = new THREE.BoxGeometry(34, h, 34);
    const material = new THREE.MeshStandardMaterial({ color: 0x7c8a94, roughness: 0.85 });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, h / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  function populateCity(scene, anchor) {
    for (let dx = -CITY_HALF; dx <= CITY_HALF; dx += CITY_BLOCK_SIZE) {
      for (let dz = -CITY_HALF; dz <= CITY_HALF; dz += CITY_BLOCK_SIZE) {
        if (Math.abs(dx) < 20 || Math.abs(dz) < 20) continue; // leave the street grid clear
        if (Math.random() < 0.25) continue;                    // open lots / variety
        scene.add(createBuilding(anchor.x + dx, anchor.z + dz));
      }
    }
  }

  function placeGasStations(scene, roadPath) {
    let distAccum = 0;
    let idCounter = 0;
    for (let i = 1; i < roadPath.length; i++) {
      const p0 = roadPath[i - 1];
      const p1 = roadPath[i];
      distAccum += Math.hypot(p1.x - p0.x, p1.z - p0.z);
      if (distAccum >= GAS_INTERVAL) {
        distAccum = 0;
        const gx = p1.x, gz = p1.z;

        const mesh = new THREE.Mesh(
          new THREE.CylinderGeometry(9, 9, 18, 12),
          new THREE.MeshStandardMaterial({ color: 0xd83b3b, roughness: 0.5 })
        );
        mesh.position.set(gx, 9, gz);
        mesh.castShadow = true;
        scene.add(mesh);

        gasStations.push({
          id: 'gas-' + (idCounter++),
          x: gx, z: gz,                                    // flat coords for minimap.js
          position: { x: gx, y: 0, z: gz },                 // shape garage.js expects
          pricePerUnit: 0.35 + Math.random() * 0.3
        });
      }
    }
  }

  function buildCityLoop(city, radius, points) {
    const loop = [];
    for (let i = 0; i <= points; i++) {
      const t = (i / points) * Math.PI * 2;
      // Note: these use {x, y} where "y" is actually world Z (ground plane).
      // events.js only ever does planar math on whatever two fields it's given,
      // so this keeps events.js completely untouched.
      loop.push({ x: city.x + Math.cos(t) * radius, y: city.z + Math.sin(t) * radius });
    }
    return loop;
  }

  // Call once, right after window.initWorld(cityAnchors) from game-core.js.
  window.initWorldExtras = function (scene, cities, roadPath) {
    cities.forEach(c => populateCity(scene, c));
    placeGasStations(scene, roadPath);

    window.gameState = window.gameState || {};
    window.gameState.gasStations = gasStations;

    const paths = cities.map(c => buildCityLoop(c, 140 + Math.random() * 60, 28));
    const events = cities.map((c, i) => ({
      x: paths[i][0].x,
      y: paths[i][0].y,
      name: c.name + ' Circuit'
    }));

    return { paths, events };
  };

  // Live map data for the minimap. Safe to call every frame.
  window.getMapData = function () {
    const W = window.BackroadsWorld ? window.BackroadsWorld.WORLD : null;
    const playerPos = (W && W.player) ? { x: W.player.mesh.position.x, z: W.player.mesh.position.z } : { x: 0, z: 0 };
    return {
      roadPath: W ? W.roadPath : [],
      cities: W ? W.cities : [],
      gasStations,
      playerPos
    };
  };
})();
