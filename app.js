/* ========================================
   DOM Helpers
======================================== */
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

/* ========================================
   State Management
======================================== */
const state = {
  alerts: [],
  filters: {
    minRisk: 0,
    decision: ""
  }
};

function load() {
  try {
    const raw = localStorage.getItem("fd_alerts");
    if (raw) {
      state.alerts = JSON.parse(raw);
    }
  } catch (e) {}
}

function save() {
  localStorage.setItem(
    "fd_alerts",
    JSON.stringify(state.alerts.slice(0, 400))
  );
}

/* ========================================
   Risk Utilities
======================================== */
function toLevel(score) {
  if (score >= 75)
    return { level: "CRITICAL", cls: "crit", decision: "DECLINE" };

  if (score >= 50)
    return { level: "HIGH", cls: "high", decision: "REVIEW" };

  if (score >= 25)
    return { level: "MEDIUM", cls: "med", decision: "REVIEW" };

  return { level: "LOW", cls: "low", decision: "APPROVE" };
}

function riskColor(score) {
  if (score >= 75) return "#ef4444";
  if (score >= 50) return "#f59e0b";
  if (score >= 25) return "#facc15";
  return "#22c55e";
}

function parseTime(v) {
  if (!v) return new Date();

  const d = new Date(v);
  return isNaN(d.getTime()) ? new Date() : d;
}

/* ========================================
   Risk Factors
======================================== */
function ipFlag(ip) {
  if (!ip) return 0;

  const s = String(ip).trim();

  // Private ranges
  if (/^(10|192\.168|172\.(1[6-9]|2\d|3[0-1]))\./.test(s))
    return 0;

  // Higher risk ranges
  if (/^(45|185|37|89)\./.test(s))
    return 15;

  return 5;
}

function velocityBoost(history, ts) {
  const oneHour = 60 * 60 * 1000;

  const count = history.filter((x) =>
    Math.abs(new Date(x.time).getTime() - ts) <= oneHour
  ).length;

  if (count >= 3) return 20;
  if (count === 2) return 10;
  return 0;
}

/* ========================================
   Scoring Engine
======================================== */
function score(tx, history) {
  let sc = 0;
  const factors = [];

  // Amount
  if (tx.amount >= 5000) {
    sc += 40;
    factors.push({ k: "High amount", v: "+40" });
  } else if (tx.amount >= 1000) {
    sc += 20;
    factors.push({ k: "Large amount", v: "+20" });
  }

  // Geography
  if (tx.country !== "US") {
    sc += 15;
    factors.push({ k: "Foreign country", v: "+15" });
  }

  // Payment method
  if (tx.method === "Crypto") {
    sc += 25;
    factors.push({ k: "Crypto method", v: "+25" });
  } else if (tx.method === "Wire") {
    sc += 15;
    factors.push({ k: "Wire method", v: "+15" });
  }

  // Device
  if (tx.device === "Unknown") {
    sc += 15;
    factors.push({ k: "Unknown device", v: "+15" });
  }

  // IP risk
  const ipb = ipFlag(tx.ip);
  if (ipb > 0) {
    sc += ipb;
    factors.push({ k: "IP risk", v: `+${ipb}` });
  }

  // Off-hours
  const hour = parseTime(tx.time).getHours();
  if (hour < 5) {
    sc += 10;
    factors.push({ k: "Off-hours", v: "+10" });
  }

  // Category
  if (tx.category === "Gambling" || tx.category === "Crypto") {
    sc += 20;
    factors.push({ k: "High-risk category", v: "+20" });
  }

  // Behavioral signals
  if (tx.newDevice) {
    sc += 15;
    factors.push({ k: "New device", v: "+15" });
  }

  if (tx.firstTxn) {
    sc += 10;
    factors.push({ k: "No history", v: "+10" });
  }

  if (tx.addrMismatch) {
    sc += 10;
    factors.push({ k: "Address mismatch", v: "+10" });
  }

  // Velocity
  const vb = velocityBoost(history, parseTime(tx.time).getTime());
  if (vb > 0) {
    sc += vb;
    factors.push({ k: "Velocity", v: `+${vb}` });
  }

  // Clamp 0–100
  sc = Math.max(0, Math.min(100, sc));

  const meta = toLevel(sc);

  return {
    score: sc,
    factors,
    level: meta.level,
    levelCls: meta.cls,
    decision: meta.decision
  };
}

/* ========================================
   UI Rendering
======================================== */
function updateGauge(sc, level, cls, decision) {
  const gauge = $("#riskGauge");
  const value = $("#gaugeValue");
  const levelEl = $("#riskLevel");
  const decisionEl = $("#riskDecision");

  const deg = sc * 3.6;
  const color = riskColor(sc);

  gauge.style.background =
    `conic-gradient(${color} 0deg ${deg}deg, #1a2033 ${deg}deg 360deg)`;

  value.textContent = sc.toFixed(0);

  levelEl.textContent = level;
  levelEl.className = `pill ${cls}`;

  decisionEl.textContent = decision;
  decisionEl.className = "pill decision";
}

function renderFactors(factors) {
  const ul = $("#factorList");
  ul.innerHTML = "";

  factors.slice(0, 5).forEach((x) => {
    const li = document.createElement("li");

    const a = document.createElement("span");
    const b = document.createElement("span");

    a.textContent = x.k;
    b.textContent = x.v;

    li.appendChild(a);
    li.appendChild(b);
    ul.appendChild(li);
  });
}

function toRow(a) {
  return `
    <tr>
      <td>${new Date(a.time).toLocaleString()}</td>
      <td>${a.merchant}</td>
      <td>$${a.amount.toFixed(2)}</td>
      <td>${a.country}</td>
      <td>${a.method}</td>
      <td><span class="pill ${a.levelCls}">${a.score.toFixed(0)}</span></td>
      <td><span class="pill decision">${a.decision}</span></td>
    </tr>
  `;
}

function renderTable() {
  const body = $("#alertsBody");

  const { minRisk, decision } = state.filters;

  const rows = state.alerts
    .filter(
      (x) =>
        x.score >= minRisk &&
        (decision ? x.decision === decision : true)
    )
    .slice(0, 200)
    .map(toRow)
    .join("");

  body.innerHTML = rows;
}

/* ========================================
   Form Handling
======================================== */
function onFormSubmit(e) {
  e.preventDefault();

  const tx = {
    amount: parseFloat($("#amount").value || "0"),
    merchant: $("#merchant").value.trim() || "Unknown",
    category: $("#category").value,
    country: $("#country").value,
    method: $("#method").value,
    device: $("#device").value,
    ip: $("#ip").value.trim(),
    time: $("#time").value
      ? new Date($("#time").value).toISOString()
      : new Date().toISOString(),
    newDevice: $("#newDevice").checked,
    firstTxn: $("#firstTxn").checked,
    addrMismatch: $("#addrMismatch").checked
  };

  const res = score(tx, state.alerts);

  updateGauge(res.score, res.level, res.levelCls, res.decision);
  renderFactors(res.factors);

  const record = { ...tx, ...res };

  state.alerts.unshift(record);
  save();
  renderTable();
}

function resetForm() {
  const form = $("#txForm");
  form.reset();

  updateGauge(0, "LOW", "low", "APPROVE");
  renderFactors([]);
}

/* ========================================
   Simulation
======================================== */
function randPick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randIp() {
  const pools = [
    [45, 83],
    [185, 12],
    [37, 22],
    [89, 64],
    [104, 26],
    [172, 58]
  ];

  const p = randPick(pools);

  return `${p[0]}.${p[1]}.${Math.floor(Math.random() * 254)}.${Math.floor(Math.random() * 254)}`;
}

function simulate() {
  const now = Date.now();

  const categories = [
    "Retail",
    "Electronics",
    "Gambling",
    "Crypto",
    "Travel",
    "Food",
    "Utilities"
  ];

  const methods = ["Card", "Wire", "Crypto", "Wallet"];
  const devices = ["Web", "iOS", "Android", "Unknown"];
  const countries = ["US", "GB", "CA", "DE", "NG", "RU", "CN", "IN", "BR"];

  for (let i = 0; i < 5; i++) {
    const tx = {
      amount: Math.round((Math.random() * 8000 + 10) * 100) / 100,
      merchant: `M${Math.floor(Math.random() * 900) + 100}`,
      category: randPick(categories),
      country: randPick(countries),
      method: randPick(methods),
      device: randPick(devices),
      ip: randIp(),
      time: new Date(
        now - Math.random() * 3 * 60 * 60 * 1000
      ).toISOString(),
      newDevice: Math.random() < 0.3,
      firstTxn: Math.random() < 0.25,
      addrMismatch: Math.random() < 0.2
    };

    const res = score(tx, state.alerts);
    state.alerts.unshift({ ...tx, ...res });
  }

  save();

  const latest = state.alerts[0];
  if (latest) {
    updateGauge(
      latest.score,
      latest.level,
      latest.levelCls,
      latest.decision
    );
    renderFactors(latest.factors);
  }

  renderTable();
}

/* ========================================
   Event Binding
======================================== */
function bind() {
  load();

  $("#txForm").addEventListener("submit", onFormSubmit);
  $("#resetForm").addEventListener("click", resetForm);
  $("#simulateSeed").addEventListener("click", simulate);

  $("#clearAll").addEventListener("click", () => {
    state.alerts = [];
    save();
    renderTable();
    resetForm();
  });

  $("#minRisk").addEventListener("input", (e) => {
    const v = parseInt(e.target.value, 10) || 0;
    state.filters.minRisk = v;
    $("#minRiskValue").textContent = String(v);
    renderTable();
  });

  $("#decisionFilter").addEventListener("change", (e) => {
    state.filters.decision = e.target.value;
    renderTable();
  });

  renderTable();
  resetForm();
}

/* ========================================
   Init
======================================== */
document.addEventListener("DOMContentLoaded", bind);

