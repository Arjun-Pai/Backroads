// minimap.js  (unchanged logic from the original — only addition is an
// optional mapData.events array so live race markers show up as yellow
// diamonds. Nothing breaks if that array isn't passed in.)

(function() {
  window.minimapRenderer = function(canvasEl, mapData) {
    const ctx = canvasEl.getContext('2d');
    const w = canvasEl.width;
    const h = canvasEl.height;

    ctx.clearRect(0, 0, w, h);

    function transform(x, z) {
      const scale = 0.05;
      const offsetX = w / 2;
      const offsetY = h / 2;
      return {
        x: offsetX + x * scale,
        y: offsetY + z * scale
      };
    }

    // Road path
    ctx.strokeStyle = '#444';
    ctx.lineWidth = 2;
    ctx.beginPath();
    mapData.roadPath.forEach((p, i) => {
      const t = transform(p.x, p.z);
      if (i === 0) ctx.moveTo(t.x, t.y);
      else ctx.lineTo(t.x, t.y);
    });
    ctx.stroke();

    // Cities
    ctx.fillStyle = 'blue';
    mapData.cities.forEach(c => {
      const t = transform(c.x, c.z);
      ctx.beginPath();
      ctx.arc(t.x, t.y, 5, 0, Math.PI * 2);
      ctx.fill();
    });

    // Gas stations
    ctx.fillStyle = 'red';
    mapData.gasStations.forEach(gs => {
      const t = transform(gs.x, gs.z);
      ctx.beginPath();
      ctx.arc(t.x, t.y, 3, 0, Math.PI * 2);
      ctx.fill();
    });

    // Live race event markers (optional)
    if (Array.isArray(mapData.events)) {
      ctx.fillStyle = '#ffcc00';
      mapData.events.forEach(ev => {
        const t = transform(ev.x, ev.y);
        ctx.beginPath();
        ctx.moveTo(t.x, t.y - 5);
        ctx.lineTo(t.x + 5, t.y);
        ctx.lineTo(t.x, t.y + 5);
        ctx.lineTo(t.x - 5, t.y);
        ctx.closePath();
        ctx.fill();
      });
    }

    // Ambient traffic (optional)
    if (Array.isArray(mapData.traffic)) {
      ctx.fillStyle = '#bbbbbb';
      mapData.traffic.forEach(car => {
        const t = transform(car.x, car.y);
        ctx.beginPath();
        ctx.arc(t.x, t.y, 2, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Player arrow
    const pos = mapData.playerPos;
    const t = transform(pos.x, pos.z);
    ctx.fillStyle = 'green';
    ctx.beginPath();
    ctx.moveTo(t.x, t.y - 8);
    ctx.lineTo(t.x - 5, t.y + 5);
    ctx.lineTo(t.x + 5, t.y + 5);
    ctx.closePath();
    ctx.fill();
  };

  // Anchor bottom-center
  window.attachMinimap = function(canvasEl) {
    canvasEl.style.position = 'fixed';
    canvasEl.style.bottom = '10px';
    canvasEl.style.left = '50%';
    canvasEl.style.transform = 'translateX(-50%)';
    canvasEl.style.border = '1px solid #333';
    canvasEl.style.borderRadius = '10px';
    canvasEl.style.background = '#eee';
    canvasEl.style.zIndex = '90';
  };
})();
