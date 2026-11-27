/* Skyline Runway — a pocket flight game.
   Pure canvas 2D pseudo-3D, zero dependencies, zero network.
   Fixed-timestep simulation (1/60 s) so replays are deterministic. */
(function () {
  "use strict";

  var canvas = document.getElementById("game");
  var ctx = canvas.getContext("2d");
  var W = 1280, H = 720, CX = W / 2;

  /* ---------- deterministic RNG ---------- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var rng = mulberry32(20261126);

  /* ---------- world data (seeded, fixed) ---------- */
  var RUNWAY_LEN = 3000, RUNWAY_HALF = 28;
  var RING_COUNT = 12, RING_R = 55;
  var rings = [];
  for (var i = 0; i < RING_COUNT; i++) {
    rings.push({
      z: 4500 + i * 1400,
      x: Math.round((rng() * 2 - 1) * 320),
      y: 120 + Math.round(rng() * 320),
      passed: false, missed: false
    });
  }
  var trees = [];
  for (var t = 0; t < 260; t++) {
    var side = rng() < 0.5 ? -1 : 1;
    trees.push({
      x: side * (90 + rng() * 700),
      z: 300 + Math.floor(rng() * 21000),
      h: 26 + rng() * 30,
      shade: rng()
    });
  }
  var fields = [];
  for (var f = 0; f < 90; f++) {
    fields.push({
      x: (rng() * 2 - 1) * 750,
      z: 200 + Math.floor(rng() * 21000),
      w: 120 + rng() * 260,
      d: 120 + rng() * 260,
      c: ["#7fae4e", "#a8b45a", "#c2a95e", "#8aa864", "#6f9e57"][Math.floor(rng() * 5)]
    });
  }
  var clouds = [];
  for (var c = 0; c < 26; c++) {
    clouds.push({
      x: (rng() * 2 - 1) * 1600,
      y: 620 + rng() * 420,
      z: 400 + Math.floor(rng() * 22000),
      r: 90 + rng() * 160
    });
  }
  // distant mountain ridge (heading-parallax silhouette)
  var ridge = [];
  for (var m = 0; m < 40; m++) ridge.push(120 + rng() * 260);

  /* ---------- state ---------- */
  var S = {
    mode: "start",          // start | flying | over | landed
    view: "cockpit",        // cockpit | chase
    paused: false,
    x: 0, z: -40, alt: 0,   // feet; z along runway direction
    heading: 0,             // degrees, 0 = runway heading
    pitch: 0,               // degrees, + = nose up
    bank: 0,                // degrees, + = right
    throttle: 0,
    speed: 0,               // knots
    vspeed: 0,              // ft/min
    score: 0, ringsHit: 0,
    time: 0, dist: 0,
    airborne: false,
    msg: "", msgT: 0,
    overReason: ""
  };

  var keys = {};
  var mouse = { active: false, x: CX, y: 360, t: 0 };
  var acc = 0, lastTs = 0;
  var STEP = 1 / 60;

  /* ---------- DOM ---------- */
  function $(id) { return document.getElementById(id); }
  var hud = $("hud"), startScreen = $("start-screen"), overScreen = $("over-screen"),
      pauseScreen = $("pause-screen");

  function show(el, on) { el.classList.toggle("hidden", !on); }

  function flashMsg(text, secs) {
    S.msg = text; S.msgT = secs || 2.2;
    $("hud-msg").textContent = text;
  }

  /* ---------- helpers ---------- */
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function rad(d) { return d * Math.PI / 180; }
  function fmtTime(s) {
    var m = Math.floor(s / 60), ss = Math.floor(s % 60);
    return m + ":" + (ss < 10 ? "0" : "") + ss;
  }

  /* ---------- projection ---------- */
  var FOCAL = 430;
  function project(wx, wy, wz) {
    var dz = wz - S.z;
    if (dz < 4) return null;
    var scale = FOCAL / dz;
    var horizon = 330 - S.pitch * 5;
    return {
      x: CX + (wx - S.x) * scale,
      y: horizon - (wy - S.alt - 8) * scale,
      s: scale, dz: dz
    };
  }

  /* ---------- simulation step ---------- */
  function step() {
    if (S.mode !== "flying" || S.paused) return;
    S.time += STEP;

    // --- controls ---
    var pitchIn = 0, bankIn = 0;
    if (keys["ArrowUp"] || keys["KeyW"]) pitchIn += 1;
    if (keys["ArrowDown"] || keys["KeyS"]) pitchIn -= 1;
    if (keys["ArrowLeft"] || keys["KeyA"]) bankIn -= 1;
    if (keys["ArrowRight"] || keys["KeyD"]) bankIn += 1;
    if (keys["ShiftLeft"] || keys["ShiftRight"]) S.throttle = clamp(S.throttle + 0.45 * STEP, 0, 1);
    if (keys["ControlLeft"] || keys["ControlRight"]) S.throttle = clamp(S.throttle - 0.6 * STEP, 0, 1);

    if (mouse.active && S.time - mouse.t < 2.5) {
      var mBank = clamp((mouse.x - CX) / CX, -1, 1) * 42;
      var mPitch = clamp(-(mouse.y - 360) / 360, -1, 1) * 14;
      S.bank = lerp(S.bank, mBank, 1 - Math.pow(0.02, STEP));
      S.pitch = lerp(S.pitch, mPitch, 1 - Math.pow(0.02, STEP));
    } else {
      S.pitch = clamp(S.pitch + pitchIn * 22 * STEP, -14, 20);
      var bankTarget = bankIn * 42;
      S.bank = lerp(S.bank, bankTarget, 1 - Math.pow(0.001, STEP));
    }

    // --- flight model ---
    var targetSpeed = 40 + S.throttle * 280;           // knots
    S.speed = lerp(S.speed, targetSpeed, 1 - Math.pow(0.35, STEP));
    var ktsToFps = 1.6878;
    var fps = S.speed * ktsToFps;

    // turn from bank
    S.heading += S.bank * 0.32 * STEP;
    if (S.heading > 180) S.heading -= 360;
    if (S.heading < -180) S.heading += 360;

    // climb / sink: pitch lifts, low speed sinks
    var lift = S.speed > 95 ? 1 : (S.speed - 55) / 40;
    lift = clamp(lift, 0, 1);
    var climbFps = Math.sin(rad(S.pitch)) * fps * lift - (1 - lift) * 22;
    S.vspeed = climbFps * 60;

    var onGround = S.alt <= 0;
    if (onGround && S.speed < 95) {
      // rolling on the runway
      S.alt = 0;
      S.pitch = Math.max(0, S.pitch);
      S.vspeed = 0;
    } else {
      S.alt += climbFps * STEP;
    }

    S.x += Math.sin(rad(S.heading)) * fps * STEP;
    S.z += Math.cos(rad(S.heading)) * fps * STEP;
    S.dist = Math.max(0, S.z) / 6076;

    // --- rings ---
    for (var i = 0; i < rings.length; i++) {
      var r = rings[i];
      if (r.passed || r.missed) continue;
      if (S.z > r.z + 40) { r.missed = true; continue; }
      if (Math.abs(S.z - r.z) < 40) {
        var dx = S.x - r.x, dy = S.alt - r.y;
        if (Math.sqrt(dx * dx + dy * dy) < RING_R) {
          r.passed = true;
          S.ringsHit++;
          S.score += 100;
          flashMsg("RING!  +100", 1.6);
        }
      }
    }

    // --- ground / runway end ---
    // landing only counts once the aircraft has actually been airborne
    if (S.alt > 20) S.airborne = true;
    if (S.alt <= 0 && S.speed >= 95) {
      var onRunway = Math.abs(S.x) < RUNWAY_HALF && S.z >= 0 && S.z <= RUNWAY_LEN;
      if (!S.airborne) {
        // still on the takeoff roll — keep rolling, unless we run out of runway
        if (S.z > RUNWAY_LEN + 60) crash("You ran off the end of the runway.");
      } else if (onRunway && S.vspeed > -700 && S.speed < 190) {
        land();
      } else {
        crash(onRunway ? "You hit the runway too hard." : "You hit the ground.");
      }
    } else if (S.alt <= 0) {
      S.alt = 0;
      if (S.airborne) {
        var onRw = Math.abs(S.x) < RUNWAY_HALF && S.z >= 0 && S.z <= RUNWAY_LEN;
        if (onRw) land();
        else crash("You stalled into the ground.");
      } else if (S.z > RUNWAY_LEN + 60 && S.speed > 30) {
        crash("You ran off the end of the runway.");
      }
    }

    // ran out of course: all rings behind us
    if (S.z > rings[rings.length - 1].z + 2500 && S.mode === "flying") {
      endFlight(true, "Course complete — you flew past the last ring.");
    }

    if (S.msgT > 0) {
      S.msgT -= STEP;
      if (S.msgT <= 0) { S.msg = ""; $("hud-msg").textContent = ""; }
    }
    updateHud();
  }

  function crash(reason) {
    S.overReason = reason;
    endFlight(false, reason);
  }
  function land() {
    S.score += 500;
    S.overReason = "Smooth touchdown on the runway. +500";
    endFlight(true, S.overReason);
  }
  function endFlight(ok, reason) {
    S.mode = ok && S.z > 0 && S.alt <= 0.5 ? "landed" : "over";
    if (S.mode === "landed") { /* landed */ } else { S.mode = "over"; }
    $("over-title").textContent = S.mode === "landed" ? "LANDED ✓" : "CRASHED";
    $("over-text").textContent = reason + "  Final score " + S.score + ".";
    $("over-score").textContent = S.score;
    $("over-rings").textContent = S.ringsHit + " / " + RING_COUNT;
    $("over-dist").textContent = S.dist.toFixed(2) + " nm";
    $("over-time").textContent = fmtTime(S.time);
    show(overScreen, true);
    show(hud, false);
  }

  function reset() {
    rings.forEach(function (r) { r.passed = false; r.missed = false; });
    S.mode = "flying"; S.paused = false;
    S.x = 0; S.z = -40; S.alt = 0; S.heading = 0; S.pitch = 0; S.bank = 0;
    S.throttle = 0; S.speed = 0; S.vspeed = 0;
    S.score = 0; S.ringsHit = 0; S.time = 0; S.dist = 0; S.msg = ""; S.msgT = 0;
    S.airborne = false;
    show(startScreen, false); show(overScreen, false); show(pauseScreen, false);
    show(hud, true);
    flashMsg("FULL THROTTLE — ROTATE AT 95 KTS", 3.5);
    updateHud();
  }

  /* ---------- HUD ---------- */
  function updateHud() {
    $("hud-alt").textContent = Math.max(0, Math.round(S.alt));
    $("hud-spd").textContent = Math.round(S.speed);
    var h = Math.round((S.heading + 360) % 360);
    $("hud-hdg").textContent = ("00" + h).slice(-3) + "°";
    $("hud-thr").textContent = Math.round(S.throttle * 100);
    $("hud-score").textContent = S.score;
    $("hud-dist").textContent = S.dist.toFixed(2);
    $("hud-ring-n").textContent = S.ringsHit;
    $("throttle-fill").style.height = (S.throttle * 100) + "%";
    $("vsi-arrow").textContent = S.vspeed >= 0 ? "▲" : "▼";
    $("vsi-val").textContent = Math.abs(Math.round(S.vspeed));
  }

  /* ---------- rendering ---------- */
  function drawSky() {
    var g = ctx.createLinearGradient(0, 0, 0, H);
    var horizon = 330 - S.pitch * 5;
    g.addColorStop(0, "#2f6fb8");
    g.addColorStop(0.55, "#7fb3dd");
    g.addColorStop(0.72, "#cfe6f2");
    g.addColorStop(0.73, "#9db98a");
    g.addColorStop(1, "#5d8a48");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // sun
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = "#fff3c4";
    ctx.beginPath(); ctx.arc(1020, 92, 34, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 0.25;
    ctx.beginPath(); ctx.arc(1020, 92, 52, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    // mountain ridge on the horizon (parallax with heading)
    ctx.save();
    ctx.translate(0, horizon);
    ctx.fillStyle = "#6d8aa5";
    ctx.beginPath();
    ctx.moveTo(-40, 0);
    var stepX = 34;
    var shift = (S.heading / 360) * (ridge.length * stepX);
    for (var x = -40; x <= W + 40; x += stepX) {
      var idx = Math.floor((x + shift) / stepX);
      idx = ((idx % ridge.length) + ridge.length) % ridge.length;
      ctx.lineTo(x, -ridge[idx] * 0.45);
    }
    ctx.lineTo(W + 40, 0);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  function drawGround() {
    var horizon = 330 - S.pitch * 5;
    // ground strips, far -> near
    var segLen = 100, far = 2600;
    for (var d = far; d > 20; d -= segLen) {
      var z0 = S.z + d, z1 = S.z + d - segLen;
      var p0 = project(-900, 0, z0), p1 = project(900, 0, z0);
      var q0 = project(-900, 0, z1), q1 = project(900, 0, z1);
      if (!p0 || !p1 || !q0 || !q1) continue;
      var idx = Math.floor(z0 / segLen);
      ctx.fillStyle = (idx % 2 === 0) ? "#6fa055" : "#679a4e";
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(q1.x, q1.y); ctx.lineTo(q0.x, q0.y);
      ctx.closePath(); ctx.fill();
    }
    // field patches
    fields.forEach(function (f) {
      if (f.z < S.z - 50 || f.z > S.z + 2600) return;
      var a = project(f.x - f.w / 2, 0, f.z), b = project(f.x + f.w / 2, 0, f.z),
          c = project(f.x + f.w / 2, 0, f.z + f.d), d2 = project(f.x - f.w / 2, 0, f.z + f.d);
      if (!a || !b || !c || !d2) return;
      ctx.fillStyle = f.c;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d2.x, d2.y);
      ctx.closePath(); ctx.fill();
    });
    // clouds (drawn over sky, under aircraft)
    clouds.forEach(function (cl) {
      if (cl.z < S.z - 100 || cl.z > S.z + 3000) return;
      var p = project(cl.x, cl.y, cl.z);
      if (!p) return;
      var r = Math.min(cl.r * p.s, 190);
      if (r < 2) return;
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, r, r * 0.42, 0, 0, Math.PI * 2);
      ctx.ellipse(p.x - r * 0.55, p.y + r * 0.08, r * 0.6, r * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function drawRunway() {
    for (var z = 0; z < RUNWAY_LEN; z += 100) {
      var a = project(-RUNWAY_HALF, 0, z), b = project(RUNWAY_HALF, 0, z),
          c = project(RUNWAY_HALF, 0, z + 100), d = project(-RUNWAY_HALF, 0, z + 100);
      if (!a || !b || !c || !d) continue;
      ctx.fillStyle = "#3c4148";
      ctx.beginPath();
      ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y);
      ctx.closePath(); ctx.fill();
      // centreline dash
      if ((z / 100) % 2 === 0) {
        var m1 = project(-2, 0.5, z + 15), m2 = project(2, 0.5, z + 15),
            m3 = project(2, 0.5, z + 85), m4 = project(-2, 0.5, z + 85);
        if (m1 && m2 && m3 && m4) {
          ctx.fillStyle = "#f5f5f5";
          ctx.beginPath();
          ctx.moveTo(m1.x, m1.y); ctx.lineTo(m2.x, m2.y);
          ctx.lineTo(m3.x, m3.y); ctx.lineTo(m4.x, m4.y);
          ctx.closePath(); ctx.fill();
        }
      }
    }
    // threshold numbers "27" near the start
    var tp = project(0, 1, 120);
    if (tp && tp.s > 0.02) {
      ctx.fillStyle = "#fff";
      ctx.font = "bold " + Math.max(10, Math.round(26 * tp.s * 8)) + "px Consolas, monospace";
      ctx.textAlign = "center";
      ctx.fillText("27", tp.x, tp.y);
    }
  }

  function drawTrees() {
    trees.forEach(function (tr) {
      if (tr.z < S.z - 20 || tr.z > S.z + 2600) return;
      var base = project(tr.x, 0, tr.z);
      var top = project(tr.x, tr.h, tr.z);
      if (!base || !top) return;
      var w = Math.max(1.5, tr.h * base.s * 0.55);
      ctx.fillStyle = tr.shade > 0.5 ? "#2f6b2a" : "#3a7d33";
      ctx.beginPath();
      ctx.moveTo(base.x, top.y);
      ctx.lineTo(base.x - w, base.y);
      ctx.lineTo(base.x + w, base.y);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#5a4028";
      ctx.fillRect(base.x - w * 0.12, base.y - w * 0.5, w * 0.24, w * 0.5);
    });
  }

  function drawRings() {
    for (var i = rings.length - 1; i >= 0; i--) {
      var r = rings[i];
      if (r.z < S.z - 60 || r.z > S.z + 2800) continue;
      var p = project(r.x, r.y, r.z);
      if (!p) continue;
      var rr = RING_R * p.s;
      if (rr < 2) continue;
      ctx.save();
      ctx.lineWidth = Math.max(2, rr * 0.12);
      if (r.passed) { ctx.strokeStyle = "#37d67a"; ctx.globalAlpha = 0.55; }
      else if (r.missed) { ctx.strokeStyle = "#8a94a3"; ctx.globalAlpha = 0.4; }
      else {
        ctx.strokeStyle = "#ffb020";
        ctx.shadowColor = "#ffb020"; ctx.shadowBlur = 18;
      }
      ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      if (!r.passed && !r.missed) {
        ctx.fillStyle = "#fff";
        ctx.font = "bold " + Math.max(11, Math.round(rr * 0.28)) + "px Consolas, monospace";
        ctx.textAlign = "center";
        ctx.fillText(String(i + 1), p.x, p.y - rr - 8);
      }
    }
  }

  function drawChasePlane() {
    ctx.save();
    ctx.translate(CX, 540);
    ctx.rotate(rad(-S.bank * 0.55));
    var s = 1 + clamp(S.speed / 320, 0, 1) * 0.15;
    ctx.scale(s, s);
    // wings
    ctx.fillStyle = "#dfe7ef";
    ctx.beginPath();
    ctx.moveTo(-150, 18); ctx.lineTo(-34, -6); ctx.lineTo(34, -6); ctx.lineTo(150, 18);
    ctx.lineTo(138, 34); ctx.lineTo(-138, 34); ctx.closePath(); ctx.fill();
    // tail
    ctx.fillStyle = "#b9c6d4";
    ctx.beginPath();
    ctx.moveTo(-58, -42); ctx.lineTo(-18, -72); ctx.lineTo(-6, -46); ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(58, -42); ctx.lineTo(18, -72); ctx.lineTo(6, -46); ctx.closePath(); ctx.fill();
    // fuselage
    var fg = ctx.createLinearGradient(0, -90, 0, 60);
    fg.addColorStop(0, "#f4f8fc"); fg.addColorStop(0.5, "#c7d3e0"); fg.addColorStop(1, "#8fa1b5");
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(0, -92);
    ctx.quadraticCurveTo(20, -40, 16, 30);
    ctx.quadraticCurveTo(12, 62, 0, 66);
    ctx.quadraticCurveTo(-12, 62, -16, 30);
    ctx.quadraticCurveTo(-20, -40, 0, -92);
    ctx.fill();
    // canopy
    ctx.fillStyle = "#1c4d7a";
    ctx.beginPath(); ctx.ellipse(0, -46, 9, 22, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.beginPath(); ctx.ellipse(-3, -52, 3, 10, -0.3, 0, Math.PI * 2); ctx.fill();
    // engine glow
    ctx.fillStyle = S.throttle > 0.05 ? "#ff9a3c" : "#666";
    ctx.beginPath(); ctx.ellipse(0, 62, 7, 5 + S.throttle * 10, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function drawCockpit() {
    // nose + canopy frame
    ctx.save();
    ctx.translate(CX, H);
    ctx.rotate(rad(-S.bank * 0.12));
    var ng = ctx.createLinearGradient(0, -150, 0, 0);
    ng.addColorStop(0, "#e8eef4"); ng.addColorStop(1, "#9fb0c2");
    ctx.fillStyle = ng;
    ctx.beginPath();
    ctx.moveTo(-260, 0); ctx.quadraticCurveTo(-120, -150, 0, -168);
    ctx.quadraticCurveTo(120, -150, 260, 0); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "#5a6b7d"; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(-260, 0); ctx.quadraticCurveTo(-120, -150, 0, -168);
    ctx.quadraticCurveTo(120, -150, 260, 0); ctx.stroke();
    ctx.restore();

    // instrument panel
    ctx.fillStyle = "#141a24";
    ctx.fillRect(0, H - 118, W, 118);
    ctx.fillStyle = "#1d2634";
    ctx.fillRect(0, H - 118, W, 6);
    ctx.strokeStyle = "#31405a"; ctx.lineWidth = 1;
    for (var gx = 40; gx < W; gx += 120) {
      ctx.beginPath(); ctx.moveTo(gx, H - 112); ctx.lineTo(gx, H - 6); ctx.stroke();
    }

    // attitude indicator (artificial horizon)
    var ax = 190, ay = H - 59, ar = 42;
    ctx.save();
    ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.clip();
    ctx.translate(ax, ay);
    ctx.rotate(rad(-S.bank));
    ctx.translate(0, S.pitch * 2.2);
    ctx.fillStyle = "#3f8fd2"; ctx.fillRect(-ar, -ar * 2, ar * 2, ar * 2);
    ctx.fillStyle = "#8a6b45"; ctx.fillRect(-ar, 0, ar * 2, ar * 2);
    ctx.fillStyle = "#fff";
    ctx.fillRect(-ar, -1, ar * 2, 2);
    ctx.restore();
    ctx.strokeStyle = "#7fd8ff"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = "#ffe27a";
    ctx.beginPath(); ctx.moveTo(ax - 14, ay); ctx.lineTo(ax, ay - 6); ctx.lineTo(ax + 14, ay);
    ctx.lineTo(ax + 6, ay); ctx.lineTo(ax, ay + 4); ctx.lineTo(ax - 6, ay); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#bfeaff"; ctx.font = "10px Consolas, monospace"; ctx.textAlign = "center";
    ctx.fillText("ATT", ax, ay + ar + 12);

    // altimeter tape
    drawGauge(430, ay, "ALT", Math.round(S.alt) + "", "ft");
    // speed tape
    drawGauge(640, ay, "IAS", Math.round(S.speed) + "", "kts");
    // heading compass strip
    ctx.save();
    ctx.fillStyle = "#0b1220";
    ctx.beginPath(); ctx.arc(880, ay, ar, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#7fd8ff"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(880, ay, ar, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = "#d6f6ff"; ctx.font = "bold 15px Consolas, monospace"; ctx.textAlign = "center";
    var hdg = Math.round((S.heading + 360) % 360);
    ctx.fillText(("00" + hdg).slice(-3) + "°", 880, ay + 5);
    ctx.fillStyle = "#ffe27a";
    ctx.beginPath(); ctx.moveTo(880, ay - ar - 2); ctx.lineTo(874, ay - ar - 12); ctx.lineTo(886, ay - ar - 12); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#bfeaff"; ctx.font = "10px Consolas, monospace";
    ctx.fillText("HDG", 880, ay + ar + 12);
    ctx.restore();

    // throttle lever
    var tx = 1090, ty0 = H - 104, ty1 = H - 16;
    ctx.strokeStyle = "#31405a"; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(tx, ty0); ctx.lineTo(tx, ty1); ctx.stroke();
    var ly = ty1 - S.throttle * (ty1 - ty0);
    ctx.fillStyle = "#ff9a3c";
    ctx.fillRect(tx - 14, ly - 5, 28, 10);
    ctx.fillStyle = "#bfeaff"; ctx.font = "10px Consolas, monospace"; ctx.textAlign = "center";
    ctx.fillText("THR " + Math.round(S.throttle * 100) + "%", tx, H - 118 + 132 > H ? H - 2 : H - 2);

    // gunsight crosshair
    ctx.strokeStyle = "rgba(127,216,255,0.9)"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(CX, 300, 16, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(CX - 26, 300); ctx.lineTo(CX - 16, 300);
    ctx.moveTo(CX + 16, 300); ctx.lineTo(CX + 26, 300);
    ctx.moveTo(CX, 274); ctx.lineTo(CX, 284);
    ctx.moveTo(CX, 316); ctx.lineTo(CX, 326);
    ctx.stroke();
  }

  function drawGauge(x, y, label, value, unit) {
    ctx.fillStyle = "#0b1220";
    ctx.beginPath(); ctx.arc(x, y, 42, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#7fd8ff"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 42, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = "#d6f6ff"; ctx.font = "bold 16px Consolas, monospace"; ctx.textAlign = "center";
    ctx.fillText(value, x, y + 2);
    ctx.fillStyle = "#bfeaff"; ctx.font = "10px Consolas, monospace";
    ctx.fillText(label + " " + unit, x, y + 56);
  }

  function render() {
    ctx.save();
    // slight world roll with bank
    ctx.translate(CX, 360);
    ctx.rotate(rad(-S.bank * 0.06));
    ctx.translate(-CX, -360);
    drawSky();
    drawGround();
    drawRunway();
    drawTrees();
    drawRings();
    ctx.restore();

    if (S.view === "chase") drawChasePlane();
    else drawCockpit();

    // low altitude warning
    if (S.mode === "flying" && S.alt > 0 && S.alt < 60 && S.speed > 60) {
      ctx.fillStyle = Math.floor(S.time * 4) % 2 ? "#ff5c5c" : "#ffb020";
      ctx.font = "bold 22px Consolas, monospace"; ctx.textAlign = "center";
      ctx.fillText("⚠ PULL UP", CX, 120);
    }
  }

  function loop(ts) {
    requestAnimationFrame(loop);
    if (!lastTs) lastTs = ts;
    var dt = (ts - lastTs) / 1000;
    lastTs = ts;
    if (dt > 0.25) dt = 0.25;
    acc += dt;
    var n = 0;
    while (acc >= STEP && n < 5) { step(); acc -= STEP; n++; }
    if (n === 5) acc = 0;
    render();
  }

  /* ---------- input ---------- */
  window.addEventListener("keydown", function (e) {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].indexOf(e.code) >= 0) e.preventDefault();
    keys[e.code] = true;
    if (e.code === "KeyC" && S.mode === "flying") {
      S.view = S.view === "cockpit" ? "chase" : "cockpit";
    }
    if (e.code === "KeyP" && S.mode === "flying") {
      S.paused = !S.paused;
      show(pauseScreen, S.paused);
    }
    if (e.code === "KeyR" && (S.mode === "over" || S.mode === "landed")) reset();
    if (e.code === "Enter" && S.mode === "start") reset();
  });
  window.addEventListener("keyup", function (e) { keys[e.code] = false; });
  canvas.addEventListener("mousemove", function (e) {
    var r = canvas.getBoundingClientRect();
    mouse.x = (e.clientX - r.left) * (W / r.width);
    mouse.y = (e.clientY - r.top) * (H / r.height);
    mouse.active = true; mouse.t = S.time;
  });
  canvas.addEventListener("wheel", function (e) {
    e.preventDefault();
    S.throttle = clamp(S.throttle + (e.deltaY < 0 ? 0.08 : -0.08), 0, 1);
  }, { passive: false });
  $("start-btn").addEventListener("click", reset);
  $("again-btn").addEventListener("click", reset);

  /* ---------- demo mode for screenshots (?demo=cockpit|chase|runway) ---------- */
  var q = new URLSearchParams(location.search);
  var demo = q.get("demo");
  if (demo) {
    S.mode = "flying";
    show(startScreen, false); show(hud, true);
    if (demo === "cockpit") {
      S.view = "cockpit"; S.alt = 260; S.speed = 195; S.throttle = 0.72;
      S.z = 4300; S.heading = 2; S.pitch = 3;
    } else if (demo === "chase") {
      S.view = "chase"; S.alt = 340; S.speed = 215; S.throttle = 0.8;
      S.z = 8500; S.heading = -4; S.pitch = 2; S.bank = -12;
    } else if (demo === "runway") {
      S.view = "cockpit"; S.alt = 420; S.speed = 175; S.throttle = 0.65;
      S.z = -2200; S.heading = 0; S.pitch = -2;
    }
    updateHud();
    flashMsg(demo === "runway" ? "RUNWAY 27 AHEAD" : "RING AHEAD — THREAD IT", 30);
  }

  window.__game = S; // handy for automated checks
  if (demo) window.__rings = rings; // demo-only: lets screenshots/tests aim at rings
  requestAnimationFrame(loop);
})();
