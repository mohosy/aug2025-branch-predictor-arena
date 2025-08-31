const traceTypeSelect = document.getElementById("traceType");
const lengthInput = document.getElementById("length");
const speedInput = document.getElementById("speed");
const genBtn = document.getElementById("gen");
const stepBtn = document.getElementById("step");
const runBtn = document.getElementById("run");
const resetBtn = document.getElementById("reset");
const statusEl = document.getElementById("status");
const metricsEl = document.getElementById("metrics");

const canvas = document.getElementById("chart");
const ctx = canvas.getContext("2d");

const predictorDefs = [
  { key: "always", label: "Always Taken", color: "#86c8ff" },
  { key: "onebit", label: "1-bit Local", color: "#ffb07d" },
  { key: "twobit", label: "2-bit Local", color: "#97f0a3" },
  { key: "gshare", label: "GShare(4)", color: "#d3a9ff" },
];

let trace = [];
let ptr = 0;
let timer = null;

let predictors = {};
let historyRates = {};

function resetPredictors() {
  predictors = {
    always: {
      predict() {
        return true;
      },
      update() {},
      total: 0,
      miss: 0,
    },
    onebit: {
      table: new Map(),
      predict(pc) {
        return this.table.get(pc) ?? true;
      },
      update(pc, outcome) {
        this.table.set(pc, outcome);
      },
      total: 0,
      miss: 0,
    },
    twobit: {
      table: new Map(),
      predict(pc) {
        const state = this.table.get(pc) ?? 3;
        return state >= 2;
      },
      update(pc, outcome) {
        let state = this.table.get(pc) ?? 3;
        if (outcome) state = Math.min(3, state + 1);
        else state = Math.max(0, state - 1);
        this.table.set(pc, state);
      },
      total: 0,
      miss: 0,
    },
    gshare: {
      table: Array(16).fill(2),
      gh: 0,
      predict(pc) {
        const idx = (pc ^ this.gh) & 15;
        return this.table[idx] >= 2;
      },
      update(pc, outcome) {
        const idx = (pc ^ this.gh) & 15;
        if (outcome) this.table[idx] = Math.min(3, this.table[idx] + 1);
        else this.table[idx] = Math.max(0, this.table[idx] - 1);
        this.gh = ((this.gh << 1) | (outcome ? 1 : 0)) & 15;
      },
      total: 0,
      miss: 0,
    },
  };

  historyRates = Object.fromEntries(predictorDefs.map((p) => [p.key, []]));
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function generateTrace() {
  const type = traceTypeSelect.value;
  const n = Number(lengthInput.value);
  trace = [];

  let prev = true;
  for (let i = 0; i < n; i += 1) {
    const pc = 0x1000 + ((i * 13 + randomInt(0, 7)) % 12) * 4;
    let outcome;

    if (type === "loop") {
      const loopLen = 6 + (i % 4);
      outcome = i % loopLen !== loopLen - 1;
    } else if (type === "correlated") {
      const noise = Math.random() < 0.15;
      outcome = noise ? !prev : prev;
    } else {
      const mode = i % 9;
      if (mode < 3) outcome = i % 5 !== 4;
      else if (mode < 6) outcome = Math.random() < 0.4;
      else outcome = prev === (i % 2 === 0);
    }

    trace.push({ pc, outcome });
    prev = outcome;
  }

  ptr = 0;
  resetPredictors();
  statusEl.textContent = `Trace generated (${trace.length})`;
  render();
}

function step() {
  if (ptr >= trace.length) {
    stopRun();
    statusEl.textContent = "Trace completed";
    return;
  }

  const ev = trace[ptr];

  predictorDefs.forEach((p) => {
    const pred = predictors[p.key];
    const guess = pred.predict(ev.pc);
    pred.total += 1;
    if (guess !== ev.outcome) pred.miss += 1;
    pred.update(ev.pc, ev.outcome);

    historyRates[p.key].push((pred.miss / pred.total) * 100);
  });

  ptr += 1;
  statusEl.textContent = `Step ${ptr}/${trace.length}`;
  render();
}

function stopRun() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
  runBtn.textContent = "Run";
}

function toggleRun() {
  if (timer) {
    stopRun();
    return;
  }
  const ms = Math.max(0, 140 - Number(speedInput.value));
  timer = setInterval(step, ms);
  runBtn.textContent = "Stop";
}

function drawRates() {
  const pad = { left: 62, right: 20, top: 24, bottom: 44 };
  const w = canvas.width - pad.left - pad.right;
  const h = canvas.height - pad.top - pad.bottom;

  ctx.fillStyle = "#040b16";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = "rgba(160,200,245,0.22)";
  ctx.lineWidth = 1;
  for (let y = 0; y <= 5; y += 1) {
    const yy = pad.top + (y / 5) * h;
    ctx.beginPath();
    ctx.moveTo(pad.left, yy);
    ctx.lineTo(pad.left + w, yy);
    ctx.stroke();

    const val = (100 - (y / 5) * 100).toFixed(0);
    ctx.fillStyle = "#c8dcff";
    ctx.font = "11px Inter, sans-serif";
    ctx.fillText(`${val}%`, 14, yy + 4);
  }

  const maxX = Math.max(1, ptr - 1);

  predictorDefs.forEach((p) => {
    const arr = historyRates[p.key];
    if (arr.length === 0) return;

    ctx.strokeStyle = p.color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();

    arr.forEach((rate, i) => {
      const x = pad.left + (i / maxX) * w;
      const y = pad.top + ((rate / 100) * h);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });

    ctx.stroke();
  });

  ctx.strokeStyle = "rgba(160,200,245,0.35)";
  ctx.strokeRect(pad.left, pad.top, w, h);

  const windowStart = Math.max(0, ptr - 80);
  const slice = trace.slice(windowStart, ptr);
  const barY = canvas.height - 26;
  const barW = w / Math.max(1, slice.length);

  slice.forEach((ev, i) => {
    const x = pad.left + i * barW;
    ctx.fillStyle = ev.outcome ? "#70f6d2" : "#ff8ca2";
    ctx.fillRect(x, barY, Math.max(1, barW - 1), 12);
  });

  ctx.fillStyle = "#d8e8ff";
  ctx.font = "12px Inter, sans-serif";
  ctx.fillText("Misprediction Rate Over Time", pad.left, 14);
  ctx.fillText("Recent outcomes: green=taken, pink=not-taken", pad.left, canvas.height - 8);
}

function render() {
  drawRates();

  metricsEl.innerHTML = predictorDefs
    .map((p) => {
      const pred = predictors[p.key];
      const rate = pred.total > 0 ? (pred.miss / pred.total) * 100 : 0;
      return `<span class="pill">${p.label}: ${pred.miss}/${pred.total} miss (${rate.toFixed(2)}%)</span>`;
    })
    .join("");
}

genBtn.addEventListener("click", generateTrace);
stepBtn.addEventListener("click", step);
runBtn.addEventListener("click", toggleRun);
resetBtn.addEventListener("click", () => {
  stopRun();
  ptr = 0;
  resetPredictors();
  statusEl.textContent = "Predictors reset";
  render();
});

generateTrace();
