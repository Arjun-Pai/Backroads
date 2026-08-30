// game-core.js  (ChatGPT's engine — kept as-generated, no changes needed)
// Backroads world + player driving core.
// Three.js is loaded by index.html before this file.
//
// API:
//   initWorld(cityAnchors) -> world object
//   update(dt)             -> advances the simulation
//
// cityAnchors: [{ x: Number, z: Number, name: String }, ...]

const THREE = window.THREE;

const WORLD = {
  scene: null,
  renderer: null,
  camera: null,
  clock: null,
  player: null,
  roadSegments: [],
  roadPath: [],
  cities: [],
  keys: Object.create(null),
  initialized: false,
  elapsed: 0,
  settings: {
    cityRadius: 520,
    highwayWidth: 14,
    shoulderWidth: 4,
    terrainSize: 5200,
    terrainStep: 40,
    segmentLength: 26,
    maxSpeed: 82,       // world units/sec
    acceleration: 32,
    brake: 55,
    drag: 7,
    steering: 1.65,
    driftGrip: 5.0,
    lateralGrip: 7.5,
    cameraHeight: 6.2,
    cameraDistance: 12.5
  }
};

function initWorld(cityAnchors = []) {
  if (!THREE) throw new Error("Three.js must be loaded before game-core.js");

  WORLD.cities = cityAnchors.map((c, i) => ({
    x: Number(c.x) || 0,
    z: Number(c.z) || 0,
    name: c.name || `City ${i + 1}`,
    radius: WORLD.settings.cityRadius
  }));

  createScene();
  createLighting();
  createTerrain();
  createCityGrids();
  createHighways();
  createPlayer();
  installInput();

  WORLD.initialized = true;
  return {
    scene: WORLD.scene,
    renderer: WORLD.renderer,
    camera: WORLD.camera,
    player: WORLD.player,
    roadPath: WORLD.roadPath,
    roadSegments: WORLD.roadSegments,
    cities: WORLD.cities
  };
}

function createScene() {
  WORLD.scene = new THREE.Scene();
  WORLD.scene.background = new THREE.Color(0x9fc7df);
  WORLD.scene.fog = new THREE.Fog(0x9fc7df, 280, 1800);

  WORLD.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  WORLD.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  WORLD.renderer.setSize(window.innerWidth, window.innerHeight);
  WORLD.renderer.shadowMap.enabled = true;
  WORLD.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  WORLD.renderer.outputColorSpace = THREE.SRGBColorSpace;
  WORLD.renderer.toneMapping = THREE.ACESFilmicToneMapping;
  WORLD.renderer.toneMappingExposure = 1.05;

  const canvasHost = document.getElementById("game");
  (canvasHost || document.body).appendChild(WORLD.renderer.domElement);

  WORLD.camera = new THREE.PerspectiveCamera(
    68,
    window.innerWidth / window.innerHeight,
    0.1,
    2500
  );
  WORLD.camera.position.set(0, WORLD.settings.cameraHeight, WORLD.settings.cameraDistance);

  WORLD.clock = new THREE.Clock();

  window.addEventListener("resize", () => {
    WORLD.camera.aspect = window.innerWidth / window.innerHeight;
    WORLD.camera.updateProjectionMatrix();
    WORLD.renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

function createLighting() {
  const hemi = new THREE.HemisphereLight(0xddeeff, 0x60704c, 2.0);
  WORLD.scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffffff, 2.8);
  sun.position.set(-250, 400, 150);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -500;
  sun.shadow.camera.right = 500;
  sun.shadow.camera.top = 500;
  sun.shadow.camera.bottom = -500;
  WORLD.scene.add(sun);
}

function terrainHeight(x, z) {
  // Broad rolling terrain. Near city centers it fades to a flat plateau.
  let h =
    Math.sin(x * 0.0022) * 16 +
    Math.cos(z * 0.0028) * 13 +
    Math.sin((x + z) * 0.005) * 5;

  for (const city of WORLD.cities) {
    const d = Math.hypot(x - city.x, z - city.z);
    const t = THREE.MathUtils.clamp((d - city.radius * 0.65) / (city.radius * 0.35), 0, 1);
    h *= t;
  }
  return h;
}

function createTerrain() {
  const size = WORLD.settings.terrainSize;
  const segs = Math.floor(size / WORLD.settings.terrainStep);
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, terrainHeight(x, z));
  }
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    color: 0x557a46,
    roughness: 1,
    metalness: 0
  });

  const terrain = new THREE.Mesh(geo, mat);
  terrain.receiveShadow = true;
  WORLD.scene.add(terrain);
}

function isInsideCity(x, z) {
  return WORLD.cities.some(c => Math.hypot(x - c.x, z - c.z) < c.radius);
}

function nearestCityPair() {
  const result = [];
  for (let i = 0; i < WORLD.cities.length - 1; i++) {
    result.push([WORLD.cities[i], WORLD.cities[i + 1]]);
  }
  return result;
}

function makeRoadStrip(points, width, materialColor = 0x303236) {
  const vertices = [];
  const indices = [];

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    const tangent = new THREE.Vector3(next.x - prev.x, 0, next.z - prev.z).normalize();
    const side = new THREE.Vector3(-tangent.z, 0, tangent.x);

    vertices.push(
      p.x + side.x * width * 0.5, 0.055, p.z + side.z * width * 0.5,
      p.x - side.x * width * 0.5, 0.055, p.z - side.z * width * 0.5
    );
  }

  for (let i = 0; i < points.length - 1; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ color: materialColor, roughness: 0.95 })
  );
  mesh.receiveShadow = true;
  WORLD.scene.add(mesh);
  return mesh;
}

function addRoadMarkings(points, width) {
  const dashGeo = new THREE.BoxGeometry(0.18, 0.025, 5);
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xf4e6a0 });

  for (let i = 0; i < points.length - 1; i += 3) {
    const p = points[i];
    const q = points[Math.min(i + 1, points.length - 1)];
    const dash = new THREE.Mesh(dashGeo, dashMat);
    dash.position.set(p.x, 0.085, p.z);
    dash.rotation.y = Math.atan2(q.x - p.x, q.z - p.z);
    WORLD.scene.add(dash);
  }
}

function createHighwayBetween(a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const distance = Math.hypot(dx, dz);
  const count = Math.max(2, Math.ceil(distance / WORLD.settings.segmentLength));

  // A deterministic lateral curve gives a scenic, long-form highway instead
  // of an infinitely random road. Cities remain the fixed endpoints.
  const dir = new THREE.Vector3(dx, 0, dz).normalize();
  const side = new THREE.Vector3(-dir.z, 0, dir.x);
  const points = [];

  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const baseX = THREE.MathUtils.lerp(a.x, b.x, t);
    const baseZ = THREE.MathUtils.lerp(a.z, b.z, t);
    const curve =
      Math.sin(t * Math.PI) * (
        Math.sin(t * 4.8 + a.x * 0.001) * 75 +
        Math.sin(t * 9.2 + b.z * 0.0007) * 24
      );

    const p = {
      x: baseX + side.x * curve,
      z: baseZ + side.z * curve
    };
    points.push(p);
  }

  makeRoadStrip(points, WORLD.settings.highwayWidth);
  addRoadMarkings(points, WORLD.settings.highwayWidth);

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[Math.min(i + 1, points.length - 1)];
    const heading = Math.atan2(q.x - p.x, q.z - p.z);
    WORLD.roadPath.push({ x: p.x, z: p.z, heading, city: null, type: "highway" });
  }

  // Store segment metadata for traffic/event systems.
  WORLD.roadSegments.push({
    type: "highway",
    from: a,
    to: b,
    points
  });
}

function createHighways() {
  for (const [a, b] of nearestCityPair()) {
    createHighwayBetween(a, b);
  }
}

function createCityGrids() {
  const streetMat = new THREE.MeshStandardMaterial({ color: 0x35383b, roughness: 0.95 });
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xd9d9bd });

  for (const city of WORLD.cities) {
    const spacing = 85;
    const half = city.radius * 0.82;

    // Two perpendicular street families. The city area is visually flattened
    // by terrainHeight() and the streets form a simple drivable grid.
    for (let x = -half; x <= half; x += spacing) {
      const len = half * 2;
      const road = new THREE.Mesh(
        new THREE.BoxGeometry(10, 0.08, len),
        streetMat
      );
      road.position.set(city.x + x, 0.06, city.z);
      road.receiveShadow = true;
      WORLD.scene.add(road);

      const line = new THREE.Mesh(
        new THREE.BoxGeometry(0.15, 0.025, len),
        lineMat
      );
      line.position.set(city.x + x, 0.11, city.z);
      WORLD.scene.add(line);

      WORLD.roadSegments.push({
        type: "city",
        city: city.name,
        axis: "z",
        center: { x: city.x + x, z: city.z },
        half,
        width: 10
      });
    }

    for (let z = -half; z <= half; z += spacing) {
      const len = half * 2;
      const road = new THREE.Mesh(
        new THREE.BoxGeometry(len, 0.08, 10),
        streetMat
      );
      road.position.set(city.x, 0.06, city.z + z);
      road.receiveShadow = true;
      WORLD.scene.add(road);

      const line = new THREE.Mesh(
        new THREE.BoxGeometry(len, 0.025, 0.15),
        lineMat
      );
      line.position.set(city.x, 0.11, city.z + z);
      WORLD.scene.add(line);

      WORLD.roadSegments.push({
        type: "city",
        city: city.name,
        axis: "x",
        center: { x: city.x, z: city.z + z },
        half,
        width: 10
      });
    }
  }
}

function createPlayer() {
  const group = new THREE.Group();

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(2.0, 0.62, 4.0),
    new THREE.MeshStandardMaterial({ color: 0xc83a35, roughness: 0.65, metalness: 0.15 })
  );
  body.position.y = 0.62;
  body.castShadow = true;
  group.add(body);

  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.55, 0.58, 1.65),
    new THREE.MeshStandardMaterial({ color: 0x1b2730, roughness: 0.25, metalness: 0.1 })
  );
  cabin.position.set(0, 1.05, -0.15);
  cabin.castShadow = true;
  group.add(cabin);

  const start = WORLD.roadPath[0] || { x: 0, z: 0, heading: 0 };
  group.position.set(start.x, 0.08, start.z);
  group.rotation.y = start.heading;

  WORLD.scene.add(group);

  WORLD.player = {
    mesh: group,
    velocity: new THREE.Vector3(),
    speed: 0,
    steering: 0,
    yawVelocity: 0,
    drift: 0,
    gear: 1
  };
}

function installInput() {
  const down = e => { WORLD.keys[e.code] = true; };
  const up = e => { WORLD.keys[e.code] = false; };

  window.addEventListener("keydown", down);
  window.addEventListener("keyup", up);

  // Expose controls so an external HUD can add touch/gamepad input later.
  WORLD.controls = {
    get throttle() { return WORLD.keys.KeyW || WORLD.keys.ArrowUp ? 1 : 0; },
    get brake() { return WORLD.keys.KeyS || WORLD.keys.ArrowDown ? 1 : 0; },
    get steer() {
      return (WORLD.keys.KeyD || WORLD.keys.ArrowRight ? 1 : 0) -
             (WORLD.keys.KeyA || WORLD.keys.ArrowLeft ? 1 : 0);
    }
  };
}

function updatePhysics(dt) {
  const p = WORLD.player;
  if (!p) return;

  const throttle = WORLD.controls.throttle;
  const brake = WORLD.controls.brake;
  const steer = WORLD.controls.steer;

  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(p.mesh.quaternion);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(p.mesh.quaternion);

  // Longitudinal dynamics.
  if (throttle) p.speed += WORLD.settings.acceleration * throttle * dt;
  if (brake) p.speed -= WORLD.settings.brake * brake * dt;

  p.speed -= p.speed * WORLD.settings.drag * dt * 0.035;
  p.speed = THREE.MathUtils.clamp(p.speed, -18, WORLD.settings.maxSpeed);

  // Speed-sensitive steering, with extra yaw when sliding.
  const speedFactor = THREE.MathUtils.clamp(Math.abs(p.speed) / 35, 0, 1);
  const steeringResponse = WORLD.settings.steering * speedFactor;
  p.steering = THREE.MathUtils.damp(p.steering, steer, 9, dt);

  const handbrake = WORLD.keys.Space;
  p.drift = THREE.MathUtils.damp(
    p.drift,
    handbrake ? 1 : Math.abs(p.steering) * speedFactor,
    6,
    dt
  );

  const yaw = p.steering * steeringResponse * (0.55 + p.drift * 0.75);
  p.mesh.rotation.y += yaw * dt * Math.sign(p.speed || 1);

  // Forward + lateral velocity. Reduced lateral grip creates the Slow Roads-
  // style float/drift feeling without requiring a full rigid-body engine.
  const forwardVelocity = forward.multiplyScalar(p.speed);
  const lateral = p.velocity.dot(right);
  const lateralGrip = THREE.MathUtils.lerp(
    WORLD.settings.lateralGrip,
    WORLD.settings.driftGrip,
    p.drift
  );
  p.velocity.addScaledVector(right, -lateral * lateralGrip * dt);
  p.velocity.lerp(forwardVelocity, Math.min(1, dt * 7));

  p.mesh.position.addScaledVector(p.velocity, dt);
  p.mesh.position.y = 0.1;

  // Prevent runaway movement outside the generated world.
  const limit = WORLD.settings.terrainSize * 0.49;
  p.mesh.position.x = THREE.MathUtils.clamp(p.mesh.position.x, -limit, limit);
  p.mesh.position.z = THREE.MathUtils.clamp(p.mesh.position.z, -limit, limit);
}

function updateCamera(dt) {
  const p = WORLD.player;
  if (!p) return;

  const behind = new THREE.Vector3(0, WORLD.settings.cameraHeight, -WORLD.settings.cameraDistance)
    .applyQuaternion(p.mesh.quaternion);

  const desired = p.mesh.position.clone().add(behind);
  desired.y += Math.min(Math.abs(p.speed) * 0.035, 3);

  WORLD.camera.position.lerp(desired, 1 - Math.exp(-6 * dt));

  const lookAhead = new THREE.Vector3(0, 1.0, 12)
    .applyQuaternion(p.mesh.quaternion)
    .add(p.mesh.position);

  WORLD.camera.lookAt(lookAhead);
}

function update(dt) {
  if (!WORLD.initialized) return;

  dt = Math.min(Math.max(dt || 0, 0), 0.05);
  WORLD.elapsed += dt;

  updatePhysics(dt);
  updateCamera(dt);

  WORLD.renderer.render(WORLD.scene, WORLD.camera);
}

window.BackroadsWorld = { initWorld, update, WORLD };
window.initWorld = initWorld;
window.update = update;
