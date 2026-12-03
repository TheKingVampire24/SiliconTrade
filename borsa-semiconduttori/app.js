(() => {
  'use strict';

  const DATA = window.SEMI_DATA;
  if (!DATA || !Array.isArray(DATA.stocks)) {
    console.error('Dati di mercato non disponibili.');
    return;
  }

  /* ---------- Config ---------- */

  const SEGMENTS = {
    ai:        { label: 'AI & GPU',       color: '#8b7cff' },
    foundry:   { label: 'Fonderie',       color: '#38c8ea' },
    memory:    { label: 'Memoria',        color: '#f4a641' },
    equipment: { label: 'Attrezzature',   color: '#3ddc97' },
    analog:    { label: 'Analogico & RF', color: '#f472b6' }
  };

  const PERIODS = {
    '1M': { label: '1 mese', short: '1M', points: 21 },
    '3M': { label: '3 mesi', short: '3M', points: 63 },
    '6M': { label: '6 mesi', short: '6M', points: 126 },
    '1A': { label: '1 anno', short: '1A', points: 252 },
    '2A': { label: '2 anni', short: '2A', points: Infinity }
  };

  const UP = 'var(--up)';
  const DOWN = 'var(--down)';
  const ACCENT = 'var(--accent)';
  const BENCH = 'var(--accent-2)';

  const CUR_SYM = { USD: '$', EUR: '€', KRW: '₩', GBP: '£', JPY: '¥', CHF: 'CHF' };

  const state = { period: '1A', segment: 'all', query: '', sort: 'perf' };
  let model = null;
  let currentSym = null;
  let lastFocus = null;

  /* ---------- Helpers ---------- */

  const $ = (sel, root = document) => root.querySelector(sel);

  const esc = (value) => String(value).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  const nf0 = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 0, maximumFractionDigits: 0, useGrouping: 'always' });
  const nf1 = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: 'always' });
  const nf2 = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
  const nfPct = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 2, useGrouping: 'always' });

  const priceFmts = {};
  const dayFmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
  const shortDayFmt = new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: 'short', year: 'numeric' });
  const dayMonthFmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
  const monthYearFmt = new Intl.DateTimeFormat('it-IT', { month: 'short', year: '2-digit' });

  const parseDate = (iso) => new Date(`${iso}T12:00:00`);

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  function fmtPrice(value, currency) {
    const digits = (currency === 'KRW' || currency === 'JPY') ? 0 : 2;
    const key = `${currency}-${digits}`;
    if (!priceFmts[key]) {
      priceFmts[key] = new Intl.NumberFormat('it-IT', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
        useGrouping: 'always'
      });
    }
    return `${priceFmts[key].format(value)} ${CUR_SYM[currency] || currency}`;
  }

  function fmtPct(pct) {
    if (!Number.isFinite(pct)) return '—';
    const sign = pct > 0 ? '+' : pct < 0 ? '−' : '';
    return `${sign}${nfPct.format(Math.abs(pct))}%`;
  }

  function fmtPP(points) {
    if (!Number.isFinite(points)) return '—';
    const sign = points > 0 ? '+' : points < 0 ? '−' : '';
    return `${sign}${nfPct.format(Math.abs(points))} pp`;
  }

  const fmtAbs = (pct) => `${nf1.format(pct)}%`;

  const signClass = (v) => v > 0.000001 ? 'num-up' : v < -0.000001 ? 'num-down' : 'num-flat';
  const chgClass = (v) => v > 0.000001 ? 'up' : v < -0.000001 ? 'down' : 'flat';

  function segOf(stock) {
    return SEGMENTS[stock.segment] || { label: 'Altro', color: '#94a3b8' };
  }

  /* ---------- Metrics ---------- */

  function sliceSeries(stock) {
    const n = PERIODS[state.period].points;
    if (!Number.isFinite(n) || n >= stock.series.length) return stock.series;
    return stock.series.slice(-n);
  }

  function perf(series) {
    if (!series || series.length < 2) return 0;
    const first = series[0][1];
    return first ? (series[series.length - 1][1] / first) - 1 : 0;
  }

  function dayPerf(stock) {
    return stock.prev ? (stock.price / stock.prev) - 1 : 0;
  }

  function range52(stock) {
    const high = stock.high52;
    const low = stock.low52;
    if (high > 0 && low > 0 && high >= low) return { high, low };
    const tail = stock.series.slice(-252).map((point) => point[1]);
    return { high: Math.max(...tail), low: Math.min(...tail) };
  }

  function nearHigh(stock) {
    const { high, low } = range52(stock);
    const range = high - low;
    if (!range) return 0.5;
    return clamp((stock.price - low) / range, 0, 1);
  }

  function maxDrawdown(values) {
    let peak = values[0];
    let worst = 0;
    for (const value of values) {
      if (value > peak) peak = value;
      const dd = value / peak - 1;
      if (dd < worst) worst = dd;
    }
    return worst;
  }

  function annualVol(values) {
    if (values.length < 3) return 0;
    const rets = [];
    for (let i = 1; i < values.length; i++) {
      if (values[i - 1] > 0) rets.push(values[i] / values[i - 1] - 1);
    }
    if (rets.length < 2) return 0;
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length;
    return Math.sqrt(variance) * Math.sqrt(252);
  }

  function alignToDates(series, dates) {
    const out = new Array(dates.length).fill(null);
    let j = 0;
    let last = null;
    for (let i = 0; i < dates.length; i++) {
      while (j < series.length && series[j][0] <= dates[i]) {
        last = series[j][1];
        j++;
      }
      out[i] = last;
    }
    return out;
  }

  function buildIndex() {
    const bench = sliceSeries(DATA.benchmark);
    const dates = bench.map((p) => p[0]);
    const parts = [];

    for (const stock of DATA.stocks) {
      const aligned = alignToDates(stock.series, dates);
      const base = aligned[0];
      if (!base) continue;
      let complete = true;
      const norm = aligned.map((value) => {
        if (value == null) { complete = false; return 0; }
        return (value / base) * 100;
      });
      if (complete) parts.push(norm);
    }

    const idx = dates.map((_, i) => parts.reduce((sum, p) => sum + p[i], 0) / parts.length);
    const benchBase = bench[0][1];
    const benchNorm = bench.map((p) => (p[1] / benchBase) * 100);
    return { dates, idx, benchNorm };
  }

  function buildModel() {
    const items = DATA.stocks.map((stock) => {
      const series = sliceSeries(stock);
      return { s: stock, series, p: perf(series), d: dayPerf(stock) };
    });
    const sorted = [...items].sort((a, b) => b.p - a.p);
    return {
      items,
      best: sorted[0],
      worst: sorted[sorted.length - 1],
      up: items.filter((it) => it.p > 0).length,
      index: buildIndex()
    };
  }

  /* ---------- Chart primitives ---------- */

  function axisNum(value, kind) {
    if (kind === 'index') return nf1.format(value);
    const abs = Math.abs(value);
    if (abs >= 1e6) return `${nf1.format(value / 1e6)} Mln`;
    if (abs >= 1e4) return `${nf0.format(value / 1000)}k`;
    if (abs >= 1000) return nf0.format(value);
    if (abs >= 10) return nf1.format(value);
    return nf2.format(value);
  }

  function drawChart(host, options) {
    const { values, bench, dates, color, kind, title, tip } = options;
    const width = Math.max(260, Math.round(host.clientWidth));
    const height = Math.max(200, Math.round(host.clientHeight));
    const narrow = width < 560;
    const pad = { t: 16, r: 14, b: 28, l: narrow ? 44 : 58 };
    const plotW = width - pad.l - pad.r;
    const plotH = height - pad.t - pad.b;
    const n = values.length;
    if (!n) return;

    const all = bench ? values.concat(bench) : values.slice();
    let min = Math.min(...all);
    let max = Math.max(...all);
    if (min === max) { min -= 1; max += 1; }
    const padY = (max - min) * 0.06;
    min -= padY;
    max += padY;

    const X = (i) => pad.l + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
    const Y = (v) => pad.t + plotH - ((v - min) / (max - min)) * plotH;

    let line = '';
    for (let i = 0; i < n; i++) {
      line += `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(values[i]).toFixed(1)}`;
    }
    const bottom = (pad.t + plotH).toFixed(1);
    const area = `${line}L${X(n - 1).toFixed(1)} ${bottom}L${X(0).toFixed(1)} ${bottom}Z`;

    let benchPath = '';
    if (bench) {
      for (let i = 0; i < bench.length; i++) {
        benchPath += `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(bench[i]).toFixed(1)}`;
      }
    }

    const ticks = 4;
    let grid = '';
    for (let i = 0; i <= ticks; i++) {
      const v = min + ((max - min) * i) / ticks;
      const y = Y(v);
      grid += `<line class="grid-line" x1="${pad.l}" x2="${pad.l + plotW}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`;
      grid += `<text class="axis-text" x="${pad.l - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${axisNum(v, kind)}</text>`;
    }

    const labelCount = narrow ? 3 : 5;
    const spanDays = (parseDate(dates[n - 1]) - parseDate(dates[0])) / 86400000;
    const labelFmt = spanDays <= 120 ? dayMonthFmt : monthYearFmt;
    const seen = new Set();
    let xLabels = '';
    for (let i = 0; i < labelCount; i++) {
      const idx = Math.round((i * (n - 1)) / (labelCount - 1));
      if (seen.has(idx)) continue;
      seen.add(idx);
      const anchor = i === 0 ? 'start' : i === labelCount - 1 ? 'end' : 'middle';
      xLabels += `<text class="axis-text" x="${X(idx).toFixed(1)}" y="${height - 8}" text-anchor="${anchor}">${labelFmt.format(parseDate(dates[idx]))}</text>`;
    }

    const gid = `grad-${Math.random().toString(36).slice(2, 9)}`;

    host.innerHTML = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true" focusable="false">
      <title>${esc(title || 'Grafico')}</title>
      <defs>
        <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="${color}" stop-opacity="0.22"/>
          <stop offset="0.72" stop-color="${color}" stop-opacity="0.03"/>
          <stop offset="1" stop-color="${color}" stop-opacity="0"/>
        </linearGradient>
      </defs>
      ${grid}
      ${xLabels}
      <path d="${area}" fill="url(#${gid})"/>
      ${bench ? `<path d="${benchPath}" fill="none" stroke="${BENCH}" stroke-width="1.6" stroke-dasharray="5 4" stroke-linecap="round" stroke-linejoin="round" opacity="0.8"/>` : ''}
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <line class="cursor-line" x1="0" x2="0" y1="${pad.t}" y2="${pad.t + plotH}" opacity="0"/>
      <circle class="hover-dot" cx="0" cy="0" r="4" fill="${color}" stroke="var(--panel)" stroke-width="2" opacity="0"/>
      <rect class="hover-layer" x="${pad.l}" y="${pad.t}" width="${plotW}" height="${plotH}" fill="transparent"/>
    </svg>`;

    const tipEl = document.createElement('div');
    tipEl.className = 'chart-tip';
    tipEl.hidden = true;
    host.appendChild(tipEl);

    const svg = host.querySelector('svg');
    const overlay = host.querySelector('.hover-layer');
    const cursor = host.querySelector('.cursor-line');
    const dot = host.querySelector('.hover-dot');

    const move = (event) => {
      const rect = svg.getBoundingClientRect();
      const x = clamp(event.clientX - rect.left, pad.l, pad.l + plotW);
      const i = clamp(Math.round(((x - pad.l) / plotW) * (n - 1)), 0, n - 1);
      const cx = X(i);
      const cy = Y(values[i]);

      cursor.setAttribute('x1', cx.toFixed(1));
      cursor.setAttribute('x2', cx.toFixed(1));
      cursor.setAttribute('opacity', '1');
      dot.setAttribute('cx', cx.toFixed(1));
      dot.setAttribute('cy', cy.toFixed(1));
      dot.setAttribute('opacity', '1');

      tipEl.hidden = false;
      tipEl.style.visibility = 'hidden';
      tipEl.innerHTML = tip(i);
      const tw = tipEl.offsetWidth;
      tipEl.style.left = `${clamp(cx, tw / 2 + 4, width - tw / 2 - 4)}px`;
      tipEl.style.top = '8px';
      tipEl.style.visibility = '';
    };

    const hide = () => {
      cursor.setAttribute('opacity', '0');
      dot.setAttribute('opacity', '0');
      tipEl.hidden = true;
    };

    overlay.addEventListener('pointermove', move);
    overlay.addEventListener('pointerdown', move);
    overlay.addEventListener('pointerleave', hide);
  }

  function sparklineSVG(series, color, sym) {
    const w = 320;
    const h = 88;
    const p = 6;
    const vals = series.map((point) => point[1]);
    const n = vals.length;
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = max - min || 1;
    const X = (i) => p + (n <= 1 ? 0 : (i * (w - 2 * p)) / (n - 1));
    const Y = (v) => h - p - ((v - min) / span) * (h - 2 * p);

    let line = '';
    for (let i = 0; i < n; i++) {
      line += `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(vals[i]).toFixed(1)}`;
    }
    const area = `${line}L${X(n - 1).toFixed(1)} ${h - p}L${X(0).toFixed(1)} ${h - p}Z`;
    const gid = `sg-${sym.replace(/[^a-z0-9]/gi, '')}`;

    return `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="${color}" stop-opacity="0.26"/>
          <stop offset="1" stop-color="${color}" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <path d="${area}" fill="url(#${gid})"/>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      <line class="spark-cursor" x1="0" x2="0" y1="${p}" y2="${h - p}" stroke="var(--faint)" stroke-width="1" stroke-dasharray="3 3" opacity="0"/>
      <circle class="spark-dot" cx="0" cy="0" r="3" fill="${color}" stroke="var(--panel)" stroke-width="2" opacity="0"/>
    </svg>`;
  }

  /* ---------- Rendering ---------- */

  function renderTape() {
    const items = DATA.stocks.map((stock) => {
      const d = dayPerf(stock);
      return `<span class="tape-item"><b>${esc(stock.sym)}</b><span class="tape-price">${fmtPrice(stock.price, stock.currency)}</span><span class="tape-pct ${signClass(d)}">${fmtPct(d * 100)}</span></span>`;
    }).join('');
    const track = $('#tapeTrack');
    track.innerHTML = `<div class="tape-set">${items}</div><div class="tape-set" aria-hidden="true">${items}</div>`;
    track.style.animationDuration = `${Math.max(40, DATA.stocks.length * 3.6)}s`;
  }

  function renderKpis() {
    const lastIndex = model.index.idx[model.index.idx.length - 1];
    const ret = lastIndex / 100 - 1;
    const breadth = (model.up / model.items.length) * 100;

    $('#kpis').innerHTML = `
      <article class="kpi">
        <span class="kpi-label">Indice a pari peso</span>
        <span class="kpi-value">${nf1.format(lastIndex)}</span>
        <div class="kpi-foot">
          <span class="chg ${chgClass(ret)}">${fmtPct(ret * 100)}</span>
          <span class="kpi-sub">${PERIODS[state.period].label}</span>
        </div>
      </article>
      <article class="kpi">
        <span class="kpi-label">Ampiezza del mercato</span>
        <span class="kpi-value">${model.up}<span class="kpi-value" style="display:inline;font-size:15px;font-weight:500;color:var(--faint)"> / ${model.items.length}</span></span>
        <div class="meter" aria-hidden="true"><span style="width:${breadth.toFixed(1)}%"></span></div>
        <div class="kpi-foot" style="margin-top:7px">
          <span class="kpi-sub">titoli in rialzo nel periodo</span>
        </div>
      </article>
      <article class="kpi">
        <span class="kpi-label">Migliore · ${PERIODS[state.period].label}</span>
        <span class="kpi-value is-ticker">${esc(model.best.s.sym)}</span>
        <div class="kpi-foot">
          <span class="chg ${chgClass(model.best.p)}">${fmtPct(model.best.p * 100)}</span>
          <span class="kpi-sub">${esc(model.best.s.name)}</span>
        </div>
      </article>
      <article class="kpi">
        <span class="kpi-label">Peggiore · ${PERIODS[state.period].label}</span>
        <span class="kpi-value is-ticker">${esc(model.worst.s.sym)}</span>
        <div class="kpi-foot">
          <span class="chg ${chgClass(model.worst.p)}">${fmtPct(model.worst.p * 100)}</span>
          <span class="kpi-sub">${esc(model.worst.s.name)}</span>
        </div>
      </article>`;
  }

  function renderIndexChart() {
    const { dates, idx, benchNorm } = model.index;
    drawChart($('#indexChart'), {
      values: idx,
      bench: benchNorm,
      dates,
      color: ACCENT,
      kind: 'index',
      title: 'Indice semiconduttori a pari peso e benchmark SOXX',
      tip: (i) => `<div class="tip-date">${dayFmt.format(parseDate(dates[i]))}</div>
        <div class="tip-row"><span>Indice</span><b style="color:var(--accent)">${nf1.format(idx[i])}</b></div>
        <div class="tip-row"><span>SOXX</span><b style="color:${BENCH}">${nf1.format(benchNorm[i])}</b></div>`
    });
  }

  function renderIndexSide() {
    const { idx, benchNorm } = model.index;
    const last = idx[idx.length - 1];
    const ret = last / 100 - 1;
    const benchRet = benchNorm[benchNorm.length - 1] / 100 - 1;
    const diff = (ret - benchRet) * 100;
    const mdd = maxDrawdown(idx);
    const vol = annualVol(idx);
    const breadth = (model.up / model.items.length) * 100;

    $('#indexSide').innerHTML = `
      <div class="side-big">
        <span class="side-label">Valore indice</span>
        <strong>${nf1.format(last)}</strong>
        <div class="side-sub">
          <span class="chg ${chgClass(ret)}">${fmtPct(ret * 100)}</span>
          <span>${PERIODS[state.period].label}</span>
        </div>
      </div>
      <dl class="stat-list">
        <div><dt>SOXX</dt><dd class="${signClass(benchRet)}">${fmtPct(benchRet * 100)}</dd></div>
        <div><dt>Differenza vs SOXX</dt><dd class="${signClass(diff)}">${fmtPP(diff)}</dd></div>
        <div><dt>Max drawdown</dt><dd class="${mdd < 0 ? 'num-down' : 'num-flat'}">${fmtPct(mdd * 100)}</dd></div>
        <div><dt>Volatilità annua</dt><dd>${fmtAbs(vol * 100)}</dd></div>
      </dl>
      <div class="breadth">
        <div class="breadth-head"><span>Titoli in rialzo</span><b>${model.up} / ${model.items.length}</b></div>
        <div class="meter" aria-hidden="true"><span style="width:${breadth.toFixed(1)}%"></span></div>
      </div>`;
  }

  function renderSegments() {
    const groups = {};
    for (const item of model.items) {
      (groups[item.s.segment] ||= []).push(item.p * 100);
    }
    const rows = Object.entries(groups).map(([key, vals]) => ({
      key,
      avg: vals.reduce((a, b) => a + b, 0) / vals.length,
      count: vals.length
    })).sort((a, b) => b.avg - a.avg);

    const maxAbs = Math.max(...rows.map((r) => Math.abs(r.avg)), 0.1);

    $('#segmentBars').innerHTML = rows.map((row) => {
      const seg = SEGMENTS[row.key] || { label: 'Altro', color: '#94a3b8' };
      const width = Math.min(50, (Math.abs(row.avg) / maxAbs) * 50);
      return `<div class="seg-row">
        <span class="seg-name" style="--seg:${seg.color}"><i></i>${esc(seg.label)}</span>
        <span class="seg-bar"><span class="seg-fill ${row.avg >= 0 ? 'pos' : 'neg'}" style="width:${width.toFixed(2)}%"></span></span>
        <span class="seg-val ${signClass(row.avg)}">${fmtPct(row.avg)}</span>
      </div>`;
    }).join('');

    $('#segPeriod').textContent = PERIODS[state.period].label;
  }

  function renderMovers() {
    const sorted = [...model.items].sort((a, b) => b.p - a.p);
    const top = sorted.slice(0, 5);
    const bottom = sorted.slice(-5).reverse();

    const row = (item) => `<div class="mover">
      <span class="mover-sym">${esc(item.s.sym)}</span>
      <span class="mover-name">${esc(item.s.name)}</span>
      <span class="mover-val ${signClass(item.p)}">${fmtPct(item.p * 100)}</span>
    </div>`;

    $('#movers').innerHTML = `
      <div class="mover-col"><h3>Migliori</h3>${top.map(row).join('')}</div>
      <div class="mover-col"><h3>Peggiori</h3>${bottom.map(row).join('')}</div>`;
  }

  function cardHTML(item) {
    const { s, series, p, d } = item;
    const seg = segOf(s);
    const color = p >= 0 ? UP : DOWN;
    const { high, low } = range52(s);
    const position = nearHigh(s);

    return `<article class="stock-card" tabindex="0" role="button" data-sym="${esc(s.sym)}">
      <div class="card-top">
        <span class="sym">${esc(s.sym)}<span class="ex">${esc(s.exchange)}</span></span>
        <span class="seg-tag" style="--seg:${seg.color}"><i></i>${esc(seg.label)}</span>
      </div>
      <div class="card-name">${esc(s.name)}</div>
      <div class="pricerow">
        <span class="price">${fmtPrice(s.price, s.currency)}</span>
        <span class="chg ${chgClass(d)}">${fmtPct(d * 100)}</span>
      </div>
      <div class="spark-wrap" data-sym="${esc(s.sym)}">
        ${sparklineSVG(series, color, s.sym)}
        <div class="spark-tip" hidden></div>
      </div>
      <div class="card-foot">
        <span class="perf ${signClass(p)}">${fmtPct(p * 100)}<small>${PERIODS[state.period].short}</small></span>
        <span class="range-wrap">
          <span class="range-cap">52 SETT.</span>
          <span class="range-mini" title="Minimo 52 settimane: ${fmtPrice(low, s.currency)} · Massimo: ${fmtPrice(high, s.currency)}">
            <span class="range-dot" style="left:${(position * 100).toFixed(1)}%"></span>
          </span>
        </span>
      </div>
    </article>`;
  }

  function visibleItems() {
    const q = state.query.trim().toLowerCase();
    const list = model.items.filter((item) => {
      if (state.segment !== 'all' && item.s.segment !== state.segment) return false;
      if (!q) return true;
      const haystack = `${item.s.sym} ${item.s.name} ${segOf(item.s).label}`.toLowerCase();
      return haystack.includes(q);
    });

    const collator = new Intl.Collator('it', { sensitivity: 'base' });
    switch (state.sort) {
      case 'day': list.sort((a, b) => b.d - a.d); break;
      case 'name': list.sort((a, b) => collator.compare(a.s.name, b.s.name)); break;
      case 'high': list.sort((a, b) => nearHigh(b.s) - nearHigh(a.s)); break;
      default: list.sort((a, b) => b.p - a.p);
    }
    return list;
  }

  function renderGrid() {
    const list = visibleItems();
    const grid = $('#stockGrid');
    grid.innerHTML = list.map(cardHTML).join('');
    $('#emptyState').hidden = list.length > 0;
    $('#stockCount').textContent = list.length === model.items.length
      ? `${list.length} titoli`
      : `${list.length} di ${model.items.length} titoli`;
    bindSparklines();
  }

  function bindSparklines() {
    document.querySelectorAll('.spark-wrap').forEach((wrap) => {
      const item = model.items.find((x) => x.s.sym === wrap.dataset.sym);
      if (!item) return;

      const series = item.series;
      const vals = series.map((point) => point[1]);
      const n = vals.length;
      if (!n) return;

      const w = 320;
      const h = 88;
      const p = 6;
      const min = Math.min(...vals);
      const max = Math.max(...vals);
      const span = max - min || 1;
      const X = (i) => p + (n <= 1 ? 0 : (i * (w - 2 * p)) / (n - 1));
      const Y = (v) => h - p - ((v - min) / span) * (h - 2 * p);

      const svg = wrap.querySelector('svg');
      const cursor = wrap.querySelector('.spark-cursor');
      const dot = wrap.querySelector('.spark-dot');
      const tip = wrap.querySelector('.spark-tip');

      const move = (event) => {
        const rect = svg.getBoundingClientRect();
        const scale = Math.min(rect.width / w, rect.height / h);
        const offsetX = (rect.width - w * scale) / 2;
        const vbX = (event.clientX - rect.left - offsetX) / scale;
        const i = clamp(Math.round(((vbX - p) / (w - 2 * p)) * (n - 1)), 0, n - 1);
        const cx = X(i);
        const cy = Y(vals[i]);

        cursor.setAttribute('x1', cx.toFixed(1));
        cursor.setAttribute('x2', cx.toFixed(1));
        cursor.setAttribute('opacity', '1');
        dot.setAttribute('cx', cx.toFixed(1));
        dot.setAttribute('cy', cy.toFixed(1));
        dot.setAttribute('opacity', '1');

        tip.hidden = false;
        tip.innerHTML = `<span class="st-date">${shortDayFmt.format(parseDate(series[i][0]))}</span><b>${fmtPrice(vals[i], item.s.currency)}</b>`;
        const left = offsetX + cx * scale;
        const half = tip.offsetWidth / 2;
        tip.style.left = `${clamp(left, half + 2, rect.width - half - 2)}px`;
      };

      const hide = () => {
        cursor.setAttribute('opacity', '0');
        dot.setAttribute('opacity', '0');
        tip.hidden = true;
      };

      wrap.addEventListener('pointermove', move);
      wrap.addEventListener('pointerdown', move);
      wrap.addEventListener('pointerleave', hide);
    });
  }

  function renderAll() {
    model = buildModel();
    renderKpis();
    renderIndexChart();
    renderIndexSide();
    renderSegments();
    renderMovers();
    renderGrid();
  }

  /* ---------- Modal ---------- */

  const dialog = $('#stockDialog');

  function drawModalChart(item) {
    const { s, series } = item;
    drawChart($('#modalChart'), {
      values: series.map((point) => point[1]),
      dates: series.map((point) => point[0]),
      color: item.p >= 0 ? UP : DOWN,
      kind: 'price',
      title: `${s.name} — andamento del titolo`,
      tip: (i) => `<div class="tip-date">${dayFmt.format(parseDate(series[i][0]))}</div>
        <div class="tip-row"><span>Prezzo</span><b>${fmtPrice(series[i][1], s.currency)}</b></div>
        <div class="tip-row"><span>Dall'inizio</span><b class="${signClass(series[i][1] - series[0][1])}">${fmtPct((series[i][1] / series[0][1] - 1) * 100)}</b></div>`
    });
  }

  function openStock(sym) {
    const item = model.items.find((x) => x.s.sym === sym);
    if (!item) return;

    currentSym = sym;
    lastFocus = document.activeElement;

    const { s } = item;
    const seg = segOf(s);
    const values = item.series.map((point) => point[1]);
    const mdd = maxDrawdown(values);
    const vol = annualVol(values);
    const { high, low } = range52(s);
    const fromHigh = (s.price / high - 1) * 100;

    $('#dlgSym').textContent = s.sym;
    $('#dlgDot').style.setProperty('--seg', seg.color);
    $('#dlgMeta').textContent = `${s.exchange} · ${seg.label} · ${s.currency}`;
    $('#dlgTitle').textContent = s.name;
    $('#dlgPrice').textContent = fmtPrice(s.price, s.currency);

    const dayEl = $('#dlgDay');
    dayEl.textContent = `${fmtPct(item.d * 100)} oggi`;
    dayEl.className = `chg ${chgClass(item.d)}`;

    const stats = [
      ['Rendimento periodo', fmtPct(item.p * 100), signClass(item.p)],
      ['Max drawdown', fmtPct(mdd * 100), mdd < 0 ? 'num-down' : 'num-flat'],
      ['Volatilità annua', fmtAbs(vol * 100), ''],
      ['Distanza dal massimo', fmtPct(fromHigh), signClass(fromHigh)],
      ['Massimo 52 sett.', fmtPrice(high, s.currency), ''],
      ['Minimo 52 sett.', fmtPrice(low, s.currency), ''],
      ['Minimo di periodo', fmtPrice(Math.min(...values), s.currency), ''],
      ['Massimo di periodo', fmtPrice(Math.max(...values), s.currency), '']
    ];

    $('#modalStats').innerHTML = stats.map(([label, value, cls]) => (
      `<div class="mstat"><span>${esc(label)}</span><b class="${cls}">${value}</b></div>`
    )).join('');

    $('#modalNote').textContent = `Chiusure giornaliere in ${s.currency} · ${s.exchange} · periodo: ${PERIODS[state.period].label} · fonte Yahoo Finance. La distanza dal massimo è calcolata sul massimo a 52 settimane.`;

    if (!dialog.open) dialog.showModal();
    document.body.classList.add('modal-open');
    requestAnimationFrame(() => drawModalChart(item));
  }

  dialog.addEventListener('close', () => {
    document.body.classList.remove('modal-open');
    currentSym = null;
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  });

  $('#closeDialog').addEventListener('click', () => dialog.close());

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  /* ---------- Theme ---------- */

  function initTheme() {
    let theme = 'dark';
    try {
      theme = localStorage.getItem('silicio-theme') || 'dark';
    } catch (err) { /* storage non disponibile */ }
    document.documentElement.dataset.theme = theme;

    $('#themeBtn').addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('silicio-theme', next); } catch (err) { /* ignore */ }
    });
  }

  /* ---------- Filters ---------- */

  function buildChips() {
    const counts = {};
    DATA.stocks.forEach((s) => { counts[s.segment] = (counts[s.segment] || 0) + 1; });

    const el = $('#segmentChips');
    el.innerHTML = `
      <button type="button" class="chip" data-seg="all" aria-pressed="true">Tutti <span class="chip-count">${DATA.stocks.length}</span></button>
      ${Object.entries(SEGMENTS).map(([key, seg]) => (
        `<button type="button" class="chip" data-seg="${key}" aria-pressed="false" style="--seg:${seg.color}"><i></i>${esc(seg.label)} <span class="chip-count">${counts[key] || 0}</span></button>`
      )).join('')}`;

    el.addEventListener('click', (event) => {
      const btn = event.target.closest('.chip');
      if (!btn) return;
      state.segment = btn.dataset.seg;
      el.querySelectorAll('.chip').forEach((chip) => {
        chip.setAttribute('aria-pressed', String(chip === btn));
      });
      renderGrid();
    });
  }

  function updatePeriodUI() {
    document.querySelectorAll('#periodNav button').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.period === state.period));
    });
  }

  /* ---------- Events ---------- */

  function bindEvents() {
    document.querySelectorAll('#periodNav button').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.period === state.period) return;
        state.period = btn.dataset.period;
        updatePeriodUI();
        renderAll();
      });
    });

    const search = $('#search');
    search.addEventListener('input', (event) => {
      state.query = event.target.value;
      renderGrid();
    });

    $('#sortSelect').addEventListener('change', (event) => {
      state.sort = event.target.value;
      renderGrid();
    });

    const grid = $('#stockGrid');

    grid.addEventListener('click', (event) => {
      const card = event.target.closest('.stock-card');
      if (card) openStock(card.dataset.sym);
    });

    grid.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const card = event.target.closest('.stock-card');
      if (!card) return;
      event.preventDefault();
      openStock(card.dataset.sym);
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === '/' && !dialog.open
        && !/^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)
        && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        search.focus();
        search.select();
      }
      if (event.key === 'Escape' && document.activeElement === search && search.value) {
        search.value = '';
        state.query = '';
        renderGrid();
      }
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        if (!model) return;
        renderIndexChart();
        if (dialog.open && currentSym) {
          const item = model.items.find((x) => x.s.sym === currentSym);
          if (item) drawModalChart(item);
        }
      }, 160);
    });

    window.addEventListener('load', () => {
      if (model) renderIndexChart();
    });
  }

  /* ---------- Init ---------- */

  function init() {
    $('#asOf').textContent = dayFmt.format(parseDate(DATA.asOf));
    $('#footDate').textContent = dayFmt.format(parseDate(DATA.asOf));

    initTheme();
    renderTape();
    buildChips();
    updatePeriodUI();
    bindEvents();
    renderAll();
  }

  init();
})();
