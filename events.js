// events.js  (Gemini's output, unmodified)
//
// NOTE: this file expects window.gameState.player = { x, y, currentCheckpoint }
// and a mapData object with { paths: [...], events: [...] }. Neither of those
// existed elsewhere in the original hand-off — integration.js creates and
// keeps gameState.player in sync every frame, and passes world.js's new
// paths/events into initEvents(). Nothing in this file needed to change.

// Global references expected: 
// window.gameState.player (needs x, y, speed, currentCheckpoint)
// window.gameState.cash (number)

const EventSystem = (function() {
    // --- Internal State ---
    let map = null;
    let trafficCars = [];
    let aiRacers = [];
    let activeEventMarker = null;
    
    // Race State Machine: 'inactive' -> 'countdown' -> 'racing' -> 'finished'
    let race = {
        state: 'inactive',
        timer: 0,
        checkpoints: [],
        playerFinished: false,
        standings: []
    };

    // --- Configuration ---
    const CONFIG = {
        triggerDistance: 50,      // Distance to trigger race
        trafficCount: 15,
        aiBaseSpeed: 100,         // Base pixels/sec
        rubberBandMax: 1.4,       // Max speed boost when losing
        rubberBandMin: 0.7,       // Max speed penalty when winning
        payouts: [1000, 500, 250, 50] // 1st, 2nd, 3rd, 4th
    };

    // --- Helper Functions ---
    function getDistance(p1, p2) {
        return Math.hypot(p2.x - p1.x, p2.y - p1.y);
    }

    function spawnEventMarker() {
        if (!map || !map.events || map.events.length === 0) return;
        const randomIndex = Math.floor(Math.random() * map.events.length);
        activeEventMarker = map.events[randomIndex];
        console.log("New live event spawned at:", activeEventMarker);
    }

    // --- Classes ---

    class TrafficCar {
        constructor(path) {
            this.path = path;
            this.targetNodeIndex = 0;
            this.x = path[0].x;
            this.y = path[0].y;
            this.speed = 40 + Math.random() * 20; // Wander speed
        }

        update(dt) {
            let target = this.path[this.targetNodeIndex];
            let dist = getDistance(this, target);

            // Basic lane-following / node-seeking
            if (dist < 10) {
                this.targetNodeIndex++;
                if (this.targetNodeIndex >= this.path.length) {
                    this.targetNodeIndex = 0; // Loop path
                }
                target = this.path[this.targetNodeIndex];
            }

            // Move towards target
            let angle = Math.atan2(target.y - this.y, target.x - this.x);
            this.x += Math.cos(angle) * this.speed * dt;
            this.y += Math.sin(angle) * this.speed * dt;
        }
    }

    class AIRacer {
        constructor(x, y, id) {
            this.id = id;
            this.x = x;
            this.y = y;
            this.currentCheckpoint = 0;
            this.finished = false;
            this.finishTime = 0;
        }

        update(dt, player) {
            if (this.finished || race.state !== 'racing') return;

            let target = race.checkpoints[this.currentCheckpoint];
            let distToTarget = getDistance(this, target);

            // Checkpoint cleared
            if (distToTarget < 30) {
                this.currentCheckpoint++;
                if (this.currentCheckpoint >= race.checkpoints.length) {
                    this.finished = true;
                    this.finishTime = Date.now();
                    race.standings.push({ id: this.id, isPlayer: false });
                    return;
                }
                target = race.checkpoints[this.currentCheckpoint];
            }

            // --- Rubber-Banding AI ---
            let speedMod = 1.0;
            let playerCheckpoint = player.currentCheckpoint || 0;
            
            if (this.currentCheckpoint < playerCheckpoint) {
                // AI is behind, speed up
                speedMod = CONFIG.rubberBandMax;
            } else if (this.currentCheckpoint > playerCheckpoint) {
                // AI is ahead, slow down
                speedMod = CONFIG.rubberBandMin;
            } else {
                // Same checkpoint, base on physical distance
                let aiDist = getDistance(this, target);
                let playerDist = getDistance(player, target);
                if (aiDist > playerDist + 50) speedMod = 1.2; // AI slightly behind
                if (aiDist < playerDist - 50) speedMod = 0.8; // AI slightly ahead
            }

            let currentSpeed = CONFIG.aiBaseSpeed * speedMod;

            // Move towards target
            let angle = Math.atan2(target.y - this.y, target.x - this.x);
            this.x += Math.cos(angle) * currentSpeed * dt;
            this.y += Math.sin(angle) * currentSpeed * dt;
        }
    }

    // --- Core API ---

    function initEvents(mapData) {
        map = mapData;
        
        // 1. Spawn Traffic
        if (map.paths) {
            for (let i = 0; i < CONFIG.trafficCount; i++) {
                // Pick a random path array from mapData.paths
                let randomPath = map.paths[Math.floor(Math.random() * map.paths.length)];
                trafficCars.push(new TrafficCar(randomPath));
            }
        }

        // 2. Spawn first event marker
        spawnEventMarker();
    }

    function update(dt) {
        const player = window.gameState.player;
        if (!player) return;

        // 1. Update ambient traffic
        trafficCars.forEach(car => car.update(dt));

        // 2. Race State Machine
        switch(race.state) {
            case 'inactive':
                if (activeEventMarker) {
                    let distToEvent = getDistance(player, activeEventMarker);
                    if (distToEvent <= CONFIG.triggerDistance) {
                        startRaceSetup();
                    }
                }
                break;

            case 'countdown':
                race.timer -= dt;
                // UI should read race.timer to show 3.. 2.. 1.. GO
                if (race.timer <= 0) {
                    race.state = 'racing';
                }
                break;

            case 'racing':
                // Update AI
                aiRacers.forEach(ai => ai.update(dt, player));

                // Check Player Finish
                if (player.currentCheckpoint >= race.checkpoints.length && !race.playerFinished) {
                    race.playerFinished = true;
                    race.standings.push({ id: 'Player', isPlayer: true });
                }

                // Check if everyone is finished
                let allFinished = race.playerFinished && aiRacers.every(ai => ai.finished);
                if (allFinished) {
                    endRace();
                }
                break;
                
            case 'finished':
                // Cool down before next event
                race.timer -= dt;
                if (race.timer <= 0) {
                    race.state = 'inactive';
                    spawnEventMarker();
                }
                break;
        }
    }

    // --- Race Logic ---

    function startRaceSetup() {
        console.log("Race Triggered!");
        race.state = 'countdown';
        race.timer = 3.0; // 3 second countdown
        race.playerFinished = false;
        race.standings = [];
        
        // Generate a random path from map data for checkpoints
        race.checkpoints = map.paths[Math.floor(Math.random() * map.paths.length)];
        
        // Spawn 3-4 AI racers around the start line
        aiRacers = [];
        let numRacers = Math.floor(Math.random() * 2) + 3; // 3 or 4
        for (let i = 0; i < numRacers; i++) {
            // Jitter starting positions slightly
            let offsetX = (Math.random() - 0.5) * 40;
            let offsetY = (Math.random() - 0.5) * 40;
            aiRacers.push(new AIRacer(activeEventMarker.x + offsetX, activeEventMarker.y + offsetY, `AI_${i+1}`));
        }

        // Reset player checkpoint
        window.gameState.player.currentCheckpoint = 0;
        
        // Hide the marker
        activeEventMarker = null; 
    }

    function endRace() {
        race.state = 'finished';
        race.timer = 5.0; // Wait 5 seconds before spawning a new event
        
        // Find player position (1-indexed)
        let playerPos = race.standings.findIndex(racer => racer.isPlayer) + 1;
        
        // Payout
        let payoutIndex = Math.min(playerPos - 1, CONFIG.payouts.length - 1);
        let cashEarned = CONFIG.payouts[payoutIndex] || 0;
        
        window.gameState.cash = (window.gameState.cash || 0) + cashEarned;
        
        console.log(`Race Finished! You placed ${playerPos}. Earned $${cashEarned}`);
    }

    return {
        initEvents,
        update,
        // Expose data for your rendering engine
        getTraffic: () => trafficCars,
        getAiRacers: () => aiRacers,
        getRaceState: () => race,
        getActiveEvent: () => activeEventMarker
    };

})();

window.EventSystem = EventSystem;
