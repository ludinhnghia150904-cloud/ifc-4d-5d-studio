// Module nâng cao BIM 4D/5D thực chiến:
// 1. Công cụ 3D: Đo khoảng cách trực tiếp & Mặt cắt 3D X/Y/Z (Section Box)
// 2. Bóc tách Qto_*BaseQuantities chuẩn IFC & Chỉnh sửa bảng đơn giá / hệ số thép trên UI
// 3. Biểu đồ dòng tiền 5D (S-Curve & Giải ngân kỳ) liên kết thanh trượt 4D
// 4. Biểu đồ Gantt 4D trực quan, sửa tiến độ trực tiếp (FS/SS, gán cấu kiện) & nhập MS Project XML / Primavera P6 XER

const intFmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const decFmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 });

function studio() {
  return window.__IFC_STUDIO__ || null;
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function parseIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d;
}

function toIso(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

function addCalendarDays(iso, days) {
  const d = parseIso(iso);
  if (!d) return iso;
  return toIso(new Date(d.getTime() + days * 86400000));
}

function addWorkdaysIso(iso, workdays) {
  let d = parseIso(iso);
  if (!d) return iso;
  const step = workdays >= 0 ? 1 : -1;
  let rem = Math.abs(Math.round(workdays));
  while (rem > 0) {
    d = new Date(d.getTime() + step * 86400000);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) rem -= 1;
  }
  return toIso(d);
}

function daysBetweenIso(a, b) {
  const da = parseIso(a);
  const db = parseIso(b);
  if (!da || !db) return 0;
  return Math.round((db.getTime() - da.getTime()) / 86400000);
}

function workdaysCount(a, b) {
  const da = parseIso(a);
  const db = parseIso(b);
  if (!da || !db || db < da) return 1;
  let c = 0;
  for (let d = da; d <= db; d = new Date(d.getTime() + 86400000)) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) c += 1;
  }
  return Math.max(1, c);
}

function statusAtDate(task, dateIso) {
  if (!task || !dateIso || dateIso < task.start) return 'planned';
  if (dateIso > task.end) return 'done';
  return 'active';
}

// ============================================================================
// 1. CÔNG CỤ ĐO KHOẢNG CÁCH 3D & MẶT CẮT X/Y/Z (SECTION BOX)
// ============================================================================
function mount3DToolsOverlay() {
  const cardA = document.querySelector('.viewer-card-a');
  if (!cardA || document.querySelector('#viewer-pro-tools')) return;

  const wrap = el('div', 'viewer-tools');
  wrap.id = 'viewer-pro-tools';

  const bar = el('div', 'viewer-tools-bar');
  const btnMeasure = el('button', '', '📏 Đo khoảng cách');
  btnMeasure.type = 'button';
  btnMeasure.id = 'btn-tool-measure';

  const btnClearMeas = el('button', 'danger', 'Xóa đo');
  btnClearMeas.type = 'button';
  btnClearMeas.id = 'btn-tool-measure-clear';
  btnClearMeas.hidden = true;

  const btnSection = el('button', '', '✂️ Mặt cắt 3D');
  btnSection.type = 'button';
  btnSection.id = 'btn-tool-section';

  const viewPresets = [
    { key: 'iso', label: '🏠 Phối cảnh', title: 'Góc nhìn phối cảnh 3D chuẩn' },
    { key: 'front', label: 'Mặt đứng', title: 'Góc nhìn mặt đứng chính' },
    { key: 'top', label: 'Mặt bằng', title: 'Góc nhìn mặt bằng từ trên xuống' },
  ];
  const presetBtns = viewPresets.map((vp) => {
    const b = el('button', '', vp.label);
    b.type = 'button';
    b.title = vp.title;
    b.addEventListener('click', () => {
      const st = studio();
      st?.viewerA.setPresetView?.(vp.key);
      if (st?.state?.compareOpen) st?.viewerB.setPresetView?.(vp.key);
    });
    return b;
  });

  bar.append(...presetBtns, btnMeasure, btnClearMeas, btnSection);

  const measBanner = el('div', 'measure-banner', 'Chế độ đo: Click điểm 1 trên bề mặt cấu kiện 3D');
  measBanner.hidden = true;

  const secPop = el('div', 'section-popover');
  secPop.id = 'section-popover';
  secPop.hidden = true;

  const secHead = el('div', 'section-popover-head');
  secHead.appendChild(el('span', '', 'Mặt cắt không gian (X / Y / Z)'));
  const btnResetSec = el('button', '', 'Đặt lại');
  btnResetSec.type = 'button';
  btnResetSec.style.padding = '2px 8px';
  btnResetSec.style.fontSize = '11px';
  secHead.appendChild(btnResetSec);
  secPop.appendChild(secHead);

  const ratios = { xMin: 0, xMax: 1, yMin: 0, yMax: 1, zMin: 0, zMax: 1 };
  const inputs = {};

  function applySection() {
    const st = studio();
    if (!st) return;
    st.viewerA.setSectionRatios?.(ratios);
    if (st.state?.compareOpen) st.viewerB.setSectionRatios?.(ratios);
  }

  const axes = [
    { key: 'y', label: 'Cao độ Y (Dưới / Trên)' },
    { key: 'x', label: 'Trục X (Trái / Phải)' },
    { key: 'z', label: 'Trục Z (Trước / Sau)' },
  ];

  for (const ax of axes) {
    const box = el('div', 'section-axis');
    const title = el('div', 'section-axis-title');
    const lbl = el('span', '', ax.label);
    const valTxt = el('span', '', '0% – 100%');
    title.append(lbl, valTxt);

    const dual = el('div', 'section-dual');
    const minIn = document.createElement('input');
    minIn.type = 'range';
    minIn.min = '0';
    minIn.max = '95';
    minIn.value = '0';
    minIn.title = `Giới hạn đầu ${ax.label}`;

    const maxIn = document.createElement('input');
    maxIn.type = 'range';
    maxIn.min = '5';
    maxIn.max = '100';
    maxIn.value = '100';
    maxIn.title = `Giới hạn cuối ${ax.label}`;

    const syncAxis = () => {
      let a = Number(minIn.value);
      let b = Number(maxIn.value);
      if (a >= b - 3) {
        a = Math.max(0, b - 3);
        minIn.value = String(a);
      }
      ratios[`${ax.key}Min`] = a / 100;
      ratios[`${ax.key}Max`] = b / 100;
      valTxt.textContent = `${a}% – ${b}%`;
      applySection();
    };

    minIn.addEventListener('input', syncAxis);
    maxIn.addEventListener('input', syncAxis);
    inputs[ax.key] = { minIn, maxIn, valTxt };

    dual.append(minIn, maxIn);
    box.append(title, dual);
    secPop.appendChild(box);
  }

  btnResetSec.addEventListener('click', () => {
    for (const ax of axes) {
      ratios[`${ax.key}Min`] = 0;
      ratios[`${ax.key}Max`] = 1;
      inputs[ax.key].minIn.value = '0';
      inputs[ax.key].maxIn.value = '100';
      inputs[ax.key].valTxt.textContent = '0% – 100%';
    }
    const st = studio();
    st?.viewerA.clearSection?.();
    st?.viewerB.clearSection?.();
  });

  let measureActive = false;
  btnMeasure.addEventListener('click', () => {
    const st = studio();
    if (!st?.state?.model) {
      st?.setStatus?.('Hãy mở file .ifc trước khi dùng thước đo 3D.', true);
      return;
    }
    measureActive = !measureActive;
    btnMeasure.classList.toggle('active', measureActive);
    measBanner.hidden = !measureActive;
    if (measureActive) {
      measBanner.textContent = 'Đo 3D: Click điểm thứ 1 trên bề mặt cấu kiện…';
    }
    st.viewerA.setMeasureMode?.(measureActive, (info) => {
      const list = info.measurements || [];
      btnClearMeas.hidden = list.length === 0;
      if (info.pending) {
        measBanner.textContent = 'Đã chọn điểm 1 — Click điểm thứ 2 để đo khoảng cách…';
      } else if (list.length > 0) {
        const last = list[list.length - 1];
        measBanner.textContent = `Đo xong: ${decFmt.format(last.dist)} m (ΔX ${decFmt.format(last.dx)} · ΔCao ${decFmt.format(last.dy)} · ΔZ ${decFmt.format(last.dz)} m)`;
      } else if (measureActive) {
        measBanner.textContent = 'Đo 3D: Click điểm thứ 1 trên bề mặt cấu kiện…';
      }
    });
  });

  btnClearMeas.addEventListener('click', () => {
    studio()?.viewerA.clearMeasurements?.();
    btnClearMeas.hidden = true;
  });

  btnSection.addEventListener('click', () => {
    const st = studio();
    if (!st?.state?.model) {
      st?.setStatus?.('Hãy mở file .ifc trước khi bật mặt cắt 3D.', true);
      return;
    }
    secPop.hidden = !secPop.hidden;
    btnSection.classList.toggle('active', !secPop.hidden);
  });

  window.addEventListener('ifc-studio-model', () => {
    measureActive = false;
    btnMeasure.classList.remove('active');
    measBanner.hidden = true;
    btnClearMeas.hidden = true;
    btnResetSec.click();
  });

  wrap.append(bar, measBanner, secPop);
  cardA.appendChild(wrap);
}

// ============================================================================
// 2. ĐỒNG BỘ Qto_*BaseQuantities, CHỈNH SỬA ĐƠN GIÁ 5D & BIỂU ĐỒ S-CURVE
// ============================================================================
function unwrapVal(v) {
  return v && typeof v === 'object' && 'value' in v ? unwrapVal(v.value) : v;
}

function extractQtoFromPsets(psets = [], lengthScale = 1) {
  let vol = null;
  let area = null;
  for (const pset of psets || []) {
    const psetName = String(unwrapVal(pset?.Name) || '').toLowerCase();
    const isQto = psetName.includes('qto_') || psetName.includes('basequantities') || psetName.includes('quantities');
    const props = pset?.HasProperties || pset?.HasPropertySets || [];
    for (const p of props) {
      const name = String(unwrapVal(p?.Name) || '').toLowerCase();
      const raw = Number(unwrapVal(p?.NominalValue ?? p?.VolumeValue ?? p?.AreaValue ?? p));
      if (!Number.isFinite(raw) || raw <= 0) continue;
      if (isQto || name.includes('netvolume') || name.includes('grossvolume')) {
        if (name === 'netvolume' || (vol === null && name.includes('volume'))) {
          vol = raw;
        }
      }
      if (isQto || name.includes('netarea') || name.includes('netsidearea') || name.includes('grossarea')) {
        if (name === 'netarea' || name === 'netsidearea' || (area === null && name.includes('area'))) {
          area = raw;
        }
      }
    }
  }
  // Qto values trong IFC thường đã quy về đơn vị chuẩn m³/m² (hoặc nếu quá lớn do mm³ thì quy đổi)
  if (vol !== null && lengthScale < 0.01 && vol > 1e6) vol *= lengthScale ** 3;
  if (area !== null && lengthScale < 0.01 && area > 1e5) area *= lengthScale ** 2;
  return { qtoVolume: vol, qtoArea: area };
}

function createModalShell(id, titleText, subtitleText = '') {
  let modal = document.getElementById(id);
  if (modal) return modal;

  modal = el('div', 'modal');
  modal.id = id;
  modal.hidden = true;

  const backdrop = el('div', 'modal-backdrop');
  const dialog = el('div', 'pro-modal-dialog');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');

  const head = el('header', 'modal-head');
  const headLeft = el('div');
  const h2 = el('h2', '', titleText);
  const sub = el('p', 'hint', subtitleText);
  headLeft.append(h2, sub);
  const closeBtn = el('button', 'modal-close', '×');
  closeBtn.type = 'button';
  head.append(headLeft, closeBtn);

  const body = el('div', 'pro-modal-body');
  const foot = el('footer', 'pro-modal-foot');

  dialog.append(head, body, foot);
  modal.append(backdrop, dialog);
  document.body.appendChild(modal);

  const close = () => {
    modal.hidden = true;
  };
  backdrop.addEventListener('click', close);
  closeBtn.addEventListener('click', close);

  return Object.assign(modal, { body, foot, titleEl: h2, subtitleEl: sub, close });
}

let cachedCashflow = null;

async function fetchCashflowData() {
  const st = studio();
  if (!st?.state?.model || !st?.state?.schedule) {
    cachedCashflow = null;
    return null;
  }
  try {
    const payload = {
      ...st.getPayload(),
      schedule: st.state.schedule,
      scheduleB: st.state.scheduleB || null,
    };
    const resp = await fetch('/api/cashflow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await resp.json();
    if (resp.ok && data.ok) {
      cachedCashflow = data;
      return data;
    }
  } catch {}
  return null;
}

function mount5DProFeatures() {
  const qtyContainer = document.getElementById('quantities');
  if (!qtyContainer || document.getElementById('pro-5d-controls')) return;
  const card = qtyContainer.closest('.card');
  if (!card) return;

  const qtoChip = el('div', 'qto-status-chip');
  qtoChip.id = 'qto-status-chip';
  const qtoText = el('span', '', 'Nguồn KL: Hình học 3D (Mesh)');
  const btnSyncQto = el('button', '', 'Đọc Qto IFC');
  btnSyncQto.type = 'button';
  btnSyncQto.id = 'btn-sync-qto';
  qtoChip.append(qtoText, btnSyncQto);

  const liveCashStrip = el('div', 'cashflow-live-strip');
  liveCashStrip.id = 'cashflow-live-strip';
  liveCashStrip.hidden = true;
  const liveLbl = el('span', '', 'Giải ngân tới ngày chọn:');
  const liveVal = el('strong', '', '0 VNĐ (0%)');
  liveCashStrip.append(liveLbl, liveVal);

  const nd206Box = el('div', 'nd206-summary-box');
  nd206Box.id = 'nd206-summary-box';
  nd206Box.hidden = true;

  const proBar = el('div', 'pro-bar');
  proBar.id = 'pro-5d-controls';
  const btnRates = el('button', '', '⚙️ Dự toán NĐ 206 · Định mức & Giá SXD');
  btnRates.type = 'button';
  btnRates.id = 'btn-open-rates';

  const btnElQto = el('button', '', '📋 Chi tiết từng cấu kiện & VK');
  btnElQto.type = 'button';
  btnElQto.id = 'btn-open-element-qto';
  btnElQto.title = 'Xem khối lượng bê tông, diện tích, ván khuôn & chi phí riêng cho từng cấu kiện (Cột, Dầm, Sàn...)';

  const btnScurve = el('button', 'btn-accent', '📈 Dòng tiền S-Curve');
  btnScurve.type = 'button';
  btnScurve.id = 'btn-open-scurve';

  proBar.append(btnRates, btnElQto, btnScurve);

  card.insertBefore(qtoChip, qtyContainer);
  const exportBar = card.querySelector('.export-bar');
  if (exportBar) {
    card.insertBefore(nd206Box, exportBar);
    card.insertBefore(liveCashStrip, exportBar);
    card.insertBefore(proBar, exportBar);
  } else {
    card.append(nd206Box, liveCashStrip, proBar);
  }

  function renderNd206SummaryBox(qtyPayload) {
    const s = qtyPayload?.summary206;
    if (!s) {
      nd206Box.hidden = true;
      nd206Box.replaceChildren();
      return;
    }
    nd206Box.hidden = false;
    nd206Box.replaceChildren();

    const head = el('div', 'nd206-head');
    head.append(
      el('strong', '', 'Tổng hợp Dự toán NĐ 206/2026 & TT 36/2026'),
      el('span', 'nd206-badge', qtyPayload.hasRealRebar ? `Thép 3D thật (${qtyPayload.realRebarCount} thanh)` : 'Thép/VK ước tính theo hệ số')
    );
    const grid = el('div', 'nd206-grid');
    const items = [
      ['Chi phí trực tiếp (T = VL+NC+M)', `${intFmt.format(s.T)} đ`],
      [`Chi phí gián tiếp (GT)`, `${intFmt.format(s.GT)} đ`],
      [`Thu nhập chịu thuế (TL ${s.rates?.tlRate ?? 5.5}%)`, `${intFmt.format(s.TL)} đ`],
      [`Thuế GTGT (${s.rates?.vatRate ?? 8}%)`, `${intFmt.format(s.GTGT)} đ`],
    ];
    for (const [k, v] of items) {
      const r = el('div', 'nd206-row');
      r.append(el('span', '', k), el('strong', '', v));
      grid.appendChild(r);
    }
    const foot = el('div', 'nd206-total');
    foot.append(el('span', '', `TỔNG CHI PHÍ XÂY DỰNG (G_xd · ${s.projectTypeLabel})`), el('strong', '', `${intFmt.format(s.G_xd)} VNĐ`));
    nd206Box.append(head, grid, foot);
  }

  function updateLiveCashStrip() {
    const st = studio();
    if (!cachedCashflow?.planA || !st?.state?.schedule) {
      liveCashStrip.hidden = true;
      return;
    }
    liveCashStrip.hidden = false;
    const rawSim = Number(st.state.simDay) || 0;
    const cur =
      rawSim <= 0
        ? 0
        : cachedCashflow.planA.cumulative[Math.min(cachedCashflow.planA.cumulative.length - 1, rawSim - 1)] || 0;
    const total = cachedCashflow.planA.totalCost || cachedCashflow.totalBudget || 1;
    const pct = ((cur / total) * 100).toFixed(1);
    liveVal.textContent = `${intFmt.format(cur)} ${cachedCashflow.currency || 'VNĐ'} (${pct}%)`;
  }

  async function refreshCashflow() {
    await fetchCashflowData();
    updateLiveCashStrip();
  }

  // Quét Qto_*BaseQuantities từ IFC Worker
  async function syncQtoQuantities(auto = false) {
    const st = studio();
    const model = st?.state?.model;
    const worker = st?.getWorker?.();
    if (!model?.elements?.length || !worker) {
      if (!auto) st?.setStatus?.('Hãy mở file .ifc trước khi đồng bộ Qto.', true);
      return;
    }
    if (auto && model.elements.length > 800) {
      qtoText.textContent = `Nguồn KL: Mesh 3D (${model.elements.length} CK — bấm Đọc Qto để đối chiếu)`;
      return;
    }
    btnSyncQto.disabled = true;
    qtoText.textContent = 'Đang đọc Qto_*BaseQuantities…';
    let found = 0;
    const scale = Number(model.lengthUnitScale) || 1;

    try {
      for (const item of model.elements) {
        try {
          const props = await worker.getProperties(item.expressID);
          const { qtoVolume, qtoArea, qtoLength } = extractQtoFromPsets(props?.psets, scale);
          if (qtoVolume > 0 || qtoArea > 0 || qtoLength > 0) {
            if (qtoVolume > 0) item.qtoVolume = qtoVolume;
            if (qtoArea > 0) item.qtoArea = qtoArea;
            if (qtoLength > 0) item.qtoLength = qtoLength;
            found += 1;
          }
        } catch {}
      }
      if (found > 0) {
        qtoText.textContent = `Chuẩn Qto IFC: ${found}/${model.elements.length} cấu kiện (còn lại từ Mesh)`;
        await st.recomputeQuantities?.();
      } else {
        qtoText.textContent = 'Nguồn KL: Hình học Mesh 3D (file IFC không khai báo Qto)';
      }
    } finally {
      btnSyncQto.disabled = false;
    }
  }

  btnSyncQto.addEventListener('click', () => syncQtoQuantities(false));

  window.addEventListener('ifc-studio-model', () => {
    const m = studio()?.state?.model;
    qtoText.textContent = 'Nguồn KL: Hình học 3D (Mesh)';
    if (!m) {
      cachedCashflow = null;
      updateLiveCashStrip();
      renderNd206SummaryBox(null);
      return;
    }
    syncQtoQuantities(true);
  });
  window.addEventListener('ifc-studio-quantities', (ev) => {
    renderNd206SummaryBox(ev.detail || studio()?.state?.quantities);
    refreshCashflow();
  });
  window.addEventListener('ifc-studio-schedule', () => {
    refreshCashflow();
  });
  window.addEventListener('ifc-studio-sim', () => {
    if (!cachedCashflow && studio()?.state?.schedule) {
      refreshCashflow();
    } else {
      updateLiveCashStrip();
    }
    if (!scurveModal.hidden) renderScurveModal();
  });

  // ---------------- Modal Dự toán NĐ 206 · Định mức TT 12 & 09 · Bảng giá SXD · Chiết tính ----------------
  const ratesModal = createModalShell(
    'rates-editor-modal',
    'Dự toán 5D (NĐ 206/2026) · Định mức (TT 12 & 09) · Bảng giá Sở Xây dựng',
    'Thiết lập Loại công trình, Thuế GTGT, Ánh xạ Định mức IFC, Bảng giá địa phương (Import Excel/CSV) & Chiết tính đơn giá.'
  );

  let activeEstTab = 'nd206';

  async function openRatesModal() {
    ratesModal.hidden = false;
    ratesModal.body.replaceChildren(el('p', 'hint', 'Đang tải dữ liệu định mức, bảng giá & cấu hình NĐ 206…'));
    ratesModal.foot.replaceChildren();

    let estState;
    try {
      const resp = await fetch('/api/estimation/state');
      estState = await resp.json();
      if (!resp.ok || !estState.ok) throw new Error(estState.error || `HTTP ${resp.status}`);
    } catch (err) {
      ratesModal.body.replaceChildren(el('p', 'preview-error', `Lỗi tải dữ liệu dự toán: ${err.message}`));
      return;
    }

    const { norms, prices, config } = estState;
    const normMap = norms.norms || {};
    const normList = Object.values(normMap);
    const mapping = structuredClone(norms.ifcMapping || {});
    const priceItems = (prices.items || []).map((x) => ({ ...x }));
    const cfg = structuredClone(config);

    function renderTabs() {
      ratesModal.body.replaceChildren();
      ratesModal.foot.replaceChildren();

      const tabBar = el('div', 'est-tab-bar');
      const tabs = [
        { key: 'nd206', label: '📊 Tổng hợp NĐ 206 & Hệ số QTO' },
        { key: 'norms', label: '📘 Ánh xạ Định mức (TT 12 & 09)' },
        { key: 'prices', label: '💰 Bảng giá Sở Xây dựng' },
        { key: 'breakdown', label: '🧾 Chiết tính đơn giá' },
      ];
      for (const t of tabs) {
        const b = el('button', activeEstTab === t.key ? 'active' : '', t.label);
        b.type = 'button';
        b.addEventListener('click', () => {
          activeEstTab = t.key;
          renderTabs();
        });
        tabBar.appendChild(b);
      }
      ratesModal.body.appendChild(tabBar);

      const pane = el('div', 'est-tab-pane');
      ratesModal.body.appendChild(pane);

      if (activeEstTab === 'nd206') {
        const formGrid = el('div', 'est-form-grid');

        const lblType = el('label', '', 'Loại công trình (tra tỷ lệ GT & TL theo NĐ 206/2026)');
        const selType = document.createElement('select');
        for (const [k, v] of Object.entries(cfg.indirectRates || {})) {
          const opt = document.createElement('option');
          opt.value = k;
          opt.textContent = v.label;
          if (k === cfg.projectType) opt.selected = true;
          selType.appendChild(opt);
        }
        lblType.appendChild(selType);

        const lblVat = el('label', '', 'Thuế suất GTGT (%) — mặc định 8% hoặc 10%');
        const inVat = document.createElement('input');
        inVat.type = 'number';
        inVat.step = '0.5';
        inVat.min = '0';
        inVat.max = '20';
        inVat.value = String(cfg.vatRate ?? 8);
        lblVat.appendChild(inVat);

        const activePreset = cfg.customRates || cfg.indirectRates?.[cfg.projectType] || { cpc: 7.3, nt: 1.1, kxd: 2.0, tl: 5.5 };
        const rateInputs = {};
        const rateDefs = [
          ['cpc', 'Chi phí chung (% × T)'],
          ['nt', 'Nhà tạm hiện trường (% × T)'],
          ['kxd', 'CP không XĐKL từ TK (% × T)'],
          ['tl', 'Thu nhập chịu thuế TL (% × (T+GT))'],
        ];
        for (const [rk, rl] of rateDefs) {
          const lb = el('label', '', rl);
          const inp = document.createElement('input');
          inp.type = 'number';
          inp.step = '0.1';
          inp.min = '0';
          inp.value = String(activePreset[rk] ?? 0);
          rateInputs[rk] = inp;
          lb.appendChild(inp);
          formGrid.appendChild(lb);
        }

        selType.addEventListener('change', () => {
          const p = cfg.indirectRates?.[selType.value];
          if (p) {
            rateInputs.cpc.value = String(p.cpc);
            rateInputs.nt.value = String(p.nt);
            rateInputs.kxd.value = String(p.kxd);
            rateInputs.tl.value = String(p.tl);
          }
        });

        const topRow = el('div', 'est-form-grid');
        topRow.append(lblType, lblVat);
        pane.append(topRow, formGrid);

        const qtoTitle = el('h4', '', 'Hệ số quy đổi phụ trợ QTO (khi mô hình IFC chưa dựng thép 3D hoặc ván khuôn)');
        qtoTitle.style.margin = '14px 0 8px';
        const qtoGrid = el('div', 'steel-grid');
        const srInputs = {};
        for (const tp of ['IFCCOLUMN', 'IFCBEAM', 'IFCSLAB', 'IFCFOOTING', 'IFCSTAIR', 'IFCROOF', 'IFCWALL']) {
          const lb = el('label', '', `Thép ${tp} (kg/m³)`);
          const inp = document.createElement('input');
          inp.type = 'number';
          inp.step = '5';
          inp.min = '0';
          inp.value = String(cfg.qtoFactors?.steelRatio?.[tp] ?? 0);
          srInputs[tp] = inp;
          lb.appendChild(inp);
          qtoGrid.appendChild(lb);
        }
        const fwInputs = {};
        for (const tp of ['IFCCOLUMN', 'IFCBEAM', 'IFCSLAB', 'IFCFOOTING', 'IFCSTAIR', 'IFCROOF']) {
          const lb = el('label', '', `Ván khuôn ${tp} (m²/m²)`);
          const inp = document.createElement('input');
          inp.type = 'number';
          inp.step = '0.05';
          inp.min = '0';
          inp.value = String(cfg.qtoFactors?.formworkRatio?.[tp] ?? 0.75);
          fwInputs[tp] = inp;
          lb.appendChild(inp);
          qtoGrid.appendChild(lb);
        }
        pane.append(qtoTitle, qtoGrid);

        const s206 = studio()?.state?.quantities?.summary206;
        if (s206) {
          const tbl = el('table', 'rates-table');
          tbl.style.marginTop = '12px';
          const tb = el('tbody');
          for (const [n, f, v] of [
            ['Chi phí trực tiếp (T = VL + NC + M)', `${intFmt.format(s206.VL)} + ${intFmt.format(s206.NC)} + ${intFmt.format(s206.M)}`, `${intFmt.format(s206.T)} VNĐ`],
            ['Chi phí gián tiếp (GT = CPC + NT + KXD)', `${intFmt.format(s206.cpc)} + ${intFmt.format(s206.nt)} + ${intFmt.format(s206.kxd)}`, `${intFmt.format(s206.GT)} VNĐ`],
            ['Thu nhập chịu thuế tính trước (TL)', `${s206.rates?.tlRate}% × (T + GT)`, `${intFmt.format(s206.TL)} VNĐ`],
            ['Thuế GTGT', `${s206.rates?.vatRate}%`, `${intFmt.format(s206.GTGT)} VNĐ`],
            ['TỔNG CHI PHÍ XÂY DỰNG SAU THUẾ (G_xd)', 'T + GT + TL + GTGT', `${intFmt.format(s206.G_xd)} VNĐ`],
          ]) {
            const tr = el('tr');
            tr.append(el('td', '', n), el('td', '', f), el('td', '', v));
            tb.appendChild(tr);
          }
          tbl.appendChild(tb);
          pane.appendChild(tbl);
        }

        const btnSaveCfg = el('button', 'btn-primary', 'Lưu Cấu hình NĐ 206 & Tính lại');
        btnSaveCfg.type = 'button';
        btnSaveCfg.addEventListener('click', async () => {
          btnSaveCfg.disabled = true;
          try {
            const nextSteel = {};
            for (const [k, inp] of Object.entries(srInputs)) nextSteel[k] = Math.max(0, Number(inp.value) || 0);
            const nextFw = {};
            for (const [k, inp] of Object.entries(fwInputs)) nextFw[k] = Math.max(0, Number(inp.value) || 0);
            const resp = await fetch('/api/estimation/config', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                projectType: selType.value,
                vatRate: Math.max(0, Number(inVat.value) || 0),
                customRates: {
                  cpc: Math.max(0, Number(rateInputs.cpc.value) || 0),
                  nt: Math.max(0, Number(rateInputs.nt.value) || 0),
                  kxd: Math.max(0, Number(rateInputs.kxd.value) || 0),
                  tl: Math.max(0, Number(rateInputs.tl.value) || 0),
                },
                qtoFactors: { ...cfg.qtoFactors, steelRatio: nextSteel, formworkRatio: nextFw },
              }),
            });
            const j = await resp.json();
            if (!resp.ok || !j.ok) throw new Error(j.error || `HTTP ${resp.status}`);
            await studio()?.recomputeQuantities?.();
            studio()?.setStatus?.('Đã cập nhật cấu hình NĐ 206/2026 & hệ số QTO.');
            await openRatesModal();
          } catch (e) {
            studio()?.setStatus?.(`Lỗi lưu cấu hình: ${e.message}`, true);
          } finally {
            btnSaveCfg.disabled = false;
          }
        });
        const btnClose = el('button', '', 'Đóng');
        btnClose.type = 'button';
        btnClose.addEventListener('click', ratesModal.close);
        ratesModal.foot.append(el('span', 'hint', norms.legalBasis || ''), btnClose, btnSaveCfg);
      } else if (activeEstTab === 'norms') {
        const standards = norms.civilStandards || {};
        const presetBar = el('div', 'est-price-tools');
        presetBar.style.marginBottom = '10px';
        presetBar.style.flexWrap = 'wrap';
        const selStd = document.createElement('select');
        selStd.style.minWidth = '340px';
        for (const [sk, sv] of Object.entries(standards)) {
          const opt = document.createElement('option');
          opt.value = sk;
          opt.textContent = sv.label;
          selStd.appendChild(opt);
        }
        const btnApplyStd = el('button', 'btn-accent', '⚡ Áp mác chuẩn Nhà dân dụng');
        btnApplyStd.type = 'button';
        const stdDesc = el('span', 'hint', standards[selStd.value]?.description || 'Áp mã định mức & mác BT/vữa chuẩn TCVN 5574 + TT 12/2021 cho nhà dân dụng.');
        selStd.addEventListener('change', () => {
          stdDesc.textContent = standards[selStd.value]?.description || '';
        });
        presetBar.append(el('strong', '', 'Tiêu chuẩn áp dụng:'), selStd, btnApplyStd, stdDesc);

        const tbl = el('table', 'rates-table');
        const thead = el('thead');
        const hr = el('tr');
        for (const h of ['Loại cấu kiện IFC', 'Mác áp dụng', 'ĐM Công tác chính', 'ĐM Phụ (Lót móng / Tường ≤11cm / BT mái)', 'ĐM Cốt thép (AF.6)', 'ĐM Ván khuôn (AF.8)']) {
          hr.appendChild(el('th', '', h));
        }
        thead.appendChild(hr);
        const tbody = el('tbody');
        tbl.append(thead, tbody);

        const getMacLabel = (ifcType) => {
          const mp = mapping[ifcType] || {};
          const mainMac = norms.norms?.[mp.main]?.mac || '';
          const extras = [];
          if (mp.leanConcrete && norms.norms?.[mp.leanConcrete]?.mac) extras.push(`Lót ${norms.norms[mp.leanConcrete].mac}`);
          if (mp.thin && norms.norms?.[mp.thin]?.mac && norms.norms[mp.thin].mac !== mainMac) extras.push(`≤11cm: ${norms.norms[mp.thin].mac}`);
          if (mp.plaster && norms.norms?.[mp.plaster]?.mac) extras.push(`Trát ${norms.norms[mp.plaster].mac}`);
          if (mp.concrete && norms.norms?.[mp.concrete]?.mac) extras.push(`BT ${norms.norms[mp.concrete].mac}`);
          return [mainMac, ...extras].filter(Boolean).join(' · ') || '—';
        };

        const resolveSecondarySlot = (ifcType) => {
          if (ifcType === 'IFCFOOTING') return 'leanConcrete';
          if (ifcType === 'IFCWALL' || ifcType === 'IFCWALLSTANDARDCASE') return 'thin';
          if (ifcType === 'IFCROOF') return 'concrete';
          if (ifcType === 'IFCSLAB') return 'tile';
          if (ifcType === 'IFCREINFORCINGBAR') return 'd10_dai';
          return '';
        };

        const macCells = new Map();
        const makeNormSel = (ifcType, slot) => {
          const sel = document.createElement('select');
          const empty = document.createElement('option');
          empty.value = '';
          empty.textContent = '— Không áp dụng —';
          sel.appendChild(empty);
          for (const n of normList) {
            const opt = document.createElement('option');
            opt.value = n.code;
            opt.textContent = `${n.code}${n.mac ? ` [${n.mac}]` : ''} — ${n.name} (${n.unit})`;
            if (mapping[ifcType]?.[slot] === n.code) opt.selected = true;
            sel.appendChild(opt);
          }
          sel.addEventListener('change', () => {
            mapping[ifcType] ||= {};
            if (sel.value) mapping[ifcType][slot] = sel.value;
            else delete mapping[ifcType][slot];
            const cell = macCells.get(ifcType);
            if (cell) cell.textContent = getMacLabel(ifcType);
          });
          return sel;
        };

        for (const tp of Object.keys(mapping)) {
          const tr = el('tr');
          tr.appendChild(el('td', '', tp));
          const tdMac = el('td', '', getMacLabel(tp));
          tdMac.style.fontWeight = '600';
          tdMac.style.color = '#1d4ed8';
          macCells.set(tp, tdMac);
          const td1 = el('td');
          td1.appendChild(makeNormSel(tp, 'main'));
          const secSlot = resolveSecondarySlot(tp);
          const tdSec = el('td');
          if (secSlot) tdSec.appendChild(makeNormSel(tp, secSlot));
          else tdSec.textContent = '—';
          const td2 = el('td');
          td2.appendChild(makeNormSel(tp, 'rebar'));
          const td3 = el('td');
          td3.appendChild(makeNormSel(tp, 'formwork'));
          tr.append(tdMac, td1, tdSec, td2, td3);
          tbody.appendChild(tr);
        }
        pane.append(presetBar, tbl);

        btnApplyStd.addEventListener('click', async () => {
          const std = standards[selStd.value];
          if (!std?.mapping) return;
          btnApplyStd.disabled = true;
          try {
            const nextMap = { ...mapping };
            for (const [k, v] of Object.entries(std.mapping)) {
              nextMap[k] = { ...v };
            }
            const resp = await fetch('/api/estimation/norms/mapping', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ifcMapping: nextMap }),
            });
            const j = await resp.json();
            if (!resp.ok || !j.ok) throw new Error(j.error || `HTTP ${resp.status}`);
            await studio()?.recomputeQuantities?.();
            studio()?.setStatus?.(`Đã áp chuẩn ${std.label} & tính lại dự toán cho toàn bộ cấu kiện.`);
            await openRatesModal();
          } catch (e) {
            studio()?.setStatus?.(`Lỗi áp chuẩn nhà dân dụng: ${e.message}`, true);
          } finally {
            btnApplyStd.disabled = false;
          }
        });

        const btnSaveMap = el('button', 'btn-primary', 'Lưu Ánh xạ Định mức & Tính lại');
        btnSaveMap.type = 'button';
        btnSaveMap.addEventListener('click', async () => {
          btnSaveMap.disabled = true;
          try {
            const resp = await fetch('/api/estimation/norms/mapping', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ifcMapping: mapping }),
            });
            const j = await resp.json();
            if (!resp.ok || !j.ok) throw new Error(j.error || `HTTP ${resp.status}`);
            await studio()?.recomputeQuantities?.();
            studio()?.setStatus?.('Đã lưu ánh xạ mã hiệu định mức TT 12/2021 & 09/2024.');
            ratesModal.close();
          } catch (e) {
            studio()?.setStatus?.(`Lỗi lưu định mức: ${e.message}`, true);
          } finally {
            btnSaveMap.disabled = false;
          }
        });
        const btnClose = el('button', '', 'Đóng');
        btnClose.type = 'button';
        btnClose.addEventListener('click', ratesModal.close);
        ratesModal.foot.append(el('span', 'hint', 'Chuẩn nhà dân dụng: Móng/Cột/Dầm/Sàn M250 (B20), Lót móng M100 (B7.5), Xây/Trát VXM M75.'), btnClose, btnSaveMap);
      } else if (activeEstTab === 'prices') {
        const topTools = el('div', 'est-price-tools');
        const selReg = document.createElement('select');
        for (const [rk, rv] of Object.entries(prices.regions || {})) {
          const opt = document.createElement('option');
          opt.value = rk;
          opt.textContent = rv.name;
          if (rk === prices.activeRegion) opt.selected = true;
          selReg.appendChild(opt);
        }
        const inRef = document.createElement('input');
        inRef.type = 'text';
        inRef.value = prices.announcementRef || '';
        inRef.placeholder = 'Số công bố giá Sở Xây dựng…';

        const impLabel = el('label', 'btn-accent model-pick-file-btn', '📥 Import Excel / CSV');
        const impIn = document.createElement('input');
        impIn.type = 'file';
        impIn.accept = '.xlsx,.xls,.csv';
        impIn.hidden = true;
        impLabel.appendChild(impIn);
        impIn.addEventListener('change', async (ev) => {
          const f = ev.target.files?.[0];
          ev.target.value = '';
          if (!f) return;
          const fd = new FormData();
          fd.append('file', f);
          const r = await fetch('/api/estimation/prices/import', { method: 'POST', body: fd });
          const j = await r.json();
          if (r.ok && j.ok) {
            await studio()?.recomputeQuantities?.();
            studio()?.setStatus?.(`Đã import bảng giá (${j.updatedCount} cập nhật, ${j.addedCount} thêm mới).`);
            await openRatesModal();
          } else {
            studio()?.setStatus?.(`Lỗi import bảng giá: ${j.error || r.status}`, true);
          }
        });

        const tplLink = el('a', 'template-link', 'Tải mẫu CSV');
        tplLink.href = '/api/estimation/prices/template';
        tplLink.download = 'mau-bang-gia-sxd.csv';

        topTools.append(selReg, inRef, impLabel, tplLink);
        pane.appendChild(topTools);

        const tbl = el('table', 'rates-table');
        const thead = el('thead');
        const hr = el('tr');
        for (const h of ['Loại', 'Mã VT/NC/M', 'Tên vật tư / Nhân công / Ca máy', 'Đơn vị', 'Đơn giá (VNĐ)']) {
          hr.appendChild(el('th', '', h));
        }
        thead.appendChild(hr);
        const tbody = el('tbody');
        tbl.append(thead, tbody);

        for (const it of priceItems) {
          const tr = el('tr');
          tr.append(el('td', '', it.type), el('td', '', it.id));
          const tdN = el('td');
          const inN = document.createElement('input');
          inN.value = it.name;
          inN.addEventListener('input', () => (it.name = inN.value));
          tdN.appendChild(inN);
          const tdU = el('td');
          tdU.style.width = '80px';
          tdU.textContent = it.unit;
          const tdP = el('td');
          tdP.style.width = '145px';
          const inP = document.createElement('input');
          inP.type = 'number';
          inP.min = '0';
          inP.step = '100';
          inP.value = String(it.price ?? 0);
          inP.addEventListener('input', () => (it.price = Math.max(0, Number(inP.value) || 0)));
          tdP.appendChild(inP);
          tr.append(tdN, tdU, tdP);
          tbody.appendChild(tr);
        }
        pane.appendChild(tbl);

        const btnSavePrice = el('button', 'btn-primary', 'Lưu Bảng giá SXD & Tính lại');
        btnSavePrice.type = 'button';
        btnSavePrice.addEventListener('click', async () => {
          btnSavePrice.disabled = true;
          try {
            const resp = await fetch('/api/estimation/prices', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ activeRegion: selReg.value, announcementRef: inRef.value, items: priceItems }),
            });
            const j = await resp.json();
            if (!resp.ok || !j.ok) throw new Error(j.error || `HTTP ${resp.status}`);
            await studio()?.recomputeQuantities?.();
            studio()?.setStatus?.('Đã lưu bảng giá địa phương và tính lại đơn giá chi tiết từng công tác.');
            ratesModal.close();
          } catch (e) {
            studio()?.setStatus?.(`Lỗi lưu bảng giá: ${e.message}`, true);
          } finally {
            btnSavePrice.disabled = false;
          }
        });
        const btnClose = el('button', '', 'Đóng');
        btnClose.type = 'button';
        btnClose.addEventListener('click', ratesModal.close);
        ratesModal.foot.append(el('span', 'hint', 'Đơn giá chi tiết từng mã hiệu tự động nhân với hệ số khu vực.'), btnClose, btnSavePrice);
      } else {
        const bds = studio()?.state?.quantities?.unitBreakdowns || [];
        if (!bds.length) {
          pane.appendChild(el('p', 'hint', 'Mở file .ifc để xem bảng Chiết tính đơn giá chi tiết cho các công tác của công trình.'));
        } else {
          const tbl = el('table', 'rates-table');
          const thead = el('thead');
          const hr = el('tr');
          for (const h of ['Mã ĐM', 'Tên công tác', 'ĐV', 'ĐG Vật liệu', 'ĐG Nhân công', 'ĐG Máy TC', 'Đơn giá tổng hợp']) {
            hr.appendChild(el('th', '', h));
          }
          thead.appendChild(hr);
          const tbody = el('tbody');
          for (const bd of bds) {
            const tr = el('tr');
            tr.append(
              el('td', '', bd.code),
              el('td', '', bd.name),
              el('td', '', bd.unit),
              el('td', '', intFmt.format(bd.dgVL)),
              el('td', '', intFmt.format(bd.dgNC)),
              el('td', '', intFmt.format(bd.dgM)),
              el('td', '', intFmt.format(bd.unitPrice))
            );
            tbody.appendChild(tr);
          }
          tbl.append(thead, tbody);
          pane.appendChild(tbl);
        }
        const btnClose = el('button', 'btn-primary', 'Đóng');
        btnClose.type = 'button';
        btnClose.addEventListener('click', ratesModal.close);
        ratesModal.foot.append(el('span', 'hint', 'Chiết tính đầy đủ từng hao phí VL/NC/M có sẵn trong file Excel xuất ra.'), btnClose);
      }
    }

    renderTabs();
  }

  // Nút In / Xuất PDF ngay trong cửa sổ Xem trước báo cáo
  const previewTabsBar = document.querySelector('#preview-modal .preview-tabs');
  if (previewTabsBar && !document.getElementById('btn-export-pdf-print')) {
    const btnPdf = el('button', 'btn-accent', '🖨️ In / Xuất PDF');
    btnPdf.type = 'button';
    btnPdf.id = 'btn-export-pdf-print';
    btnPdf.style.marginLeft = 'auto';
    btnPdf.addEventListener('click', () => {
      window.print();
    });
    previewTabsBar.appendChild(btnPdf);
  }

  btnRates.addEventListener('click', openRatesModal);

  // ---------------- Modal Chi Tiết Từng Cấu Kiện (Bê tông + Ván khuôn + Cốt thép riêng) ----------------
  const elQtoModal = createModalShell(
    'element-qto-modal',
    'Chi tiết Khối lượng & Ván khuôn từng Cấu kiện',
    'Xem riêng từng cấu kiện (từng Cột, Dầm, Sàn, Móng, Tường...). Click vào 1 dòng để zoom thẳng tới cấu kiện trên mô hình 3D.'
  );

  function openElementQtoModal() {
    elQtoModal.hidden = false;
    elQtoModal.body.replaceChildren();
    elQtoModal.foot.replaceChildren();

    const st = studio();
    const details = st?.state?.quantities?.elementQtoDetails || [];
    if (!details.length) {
      elQtoModal.body.appendChild(el('p', 'preview-loading', 'Hãy mở file .ifc để xem khối lượng từng cấu kiện.'));
      return;
    }

    const filterRow = el('div', 'est-price-tools');
    const selType = document.createElement('select');
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = `Tất cả loại (${details.length} cấu kiện)`;
    selType.appendChild(allOpt);

    const typeCounts = new Map();
    for (const d of details) {
      const k = d.ifcType;
      const cur = typeCounts.get(k) || { label: d.ifcLabel || k, count: 0 };
      cur.count += 1;
      typeCounts.set(k, cur);
    }
    for (const [k, v] of typeCounts.entries()) {
      const opt = document.createElement('option');
      opt.value = k;
      opt.textContent = `${v.label} (${k}) — ${v.count}`;
      selType.appendChild(opt);
    }

    const selStorey = document.createElement('select');
    const stAll = document.createElement('option');
    stAll.value = '';
    stAll.textContent = 'Tất cả tầng';
    selStorey.appendChild(stAll);
    const storeys = [...new Set(details.map((d) => d.storey).filter(Boolean))].sort();
    for (const s of storeys) {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      selStorey.appendChild(opt);
    }

    const inSearch = document.createElement('input');
    inSearch.type = 'search';
    inSearch.placeholder = 'Tìm tên cấu kiện…';

    filterRow.append(selType, selStorey, inSearch);

    const sumStrip = el('div', 'nd206-summary-box');
    const tblWrap = el('div', 'gantt-table-wrap');
    tblWrap.style.maxHeight = '52vh';
    tblWrap.style.overflow = 'auto';

    const tbl = el('table', 'rates-table');
    const thead = el('thead');
    const hr = el('tr');
    for (const h of ['STT', 'Loại', 'Tên cấu kiện', 'Tầng', 'Mã ĐM', 'Thể tích (m³)', 'Diện tích (m²)', 'Ván khuôn (m²)', 'VK (100m²)', 'Thép (kg)', 'Thành tiền (đ)']) {
      hr.appendChild(el('th', '', h));
    }
    thead.appendChild(hr);
    const tbody = el('tbody');
    tbl.append(thead, tbody);
    tblWrap.appendChild(tbl);

    function renderRows() {
      const tp = selType.value;
      const sy = selStorey.value;
      const q = inSearch.value.trim().toLowerCase();
      const filtered = details.filter((d) => {
        if (tp && d.ifcType !== tp) return false;
        if (sy && d.storey !== sy) return false;
        if (q && !`${d.name} ${d.ifcLabel} ${d.globalId}`.toLowerCase().includes(q)) return false;
        return true;
      });

      const sumV = filtered.reduce((s, d) => s + (d.netVolume || 0), 0);
      const sumA = filtered.reduce((s, d) => s + (d.netArea || 0), 0);
      const sumFw = filtered.reduce((s, d) => s + (d.formworkM2 || 0), 0);
      const sumSt = filtered.reduce((s, d) => s + (d.steelKg || 0), 0);
      const sumCost = filtered.reduce((s, d) => s + (d.totalCost || 0), 0);

      sumStrip.replaceChildren();
      const kpis = el('div', 'nd206-grid');
      for (const [k, v] of [
        ['Số cấu kiện đang lọc', `${intFmt.format(filtered.length)} cấu kiện`],
        ['Tổng thể tích (m³)', `${decFmt.format(sumV)} m³`],
        ['Tổng Ván khuôn riêng', `${decFmt.format(sumFw)} m² (${decFmt.format(sumFw / 100)} × 100m²)`],
        ['Tổng Thành tiền', `${intFmt.format(sumCost)} VNĐ`],
      ]) {
        const r = el('div', 'nd206-row');
        r.append(el('span', '', k), el('strong', '', v));
        kpis.appendChild(r);
      }
      if (sumSt > 0 || sumA > 0) {
        const r2 = el('div', 'nd206-row');
        r2.append(el('span', '', 'Tổng diện tích bề mặt'), el('strong', '', `${decFmt.format(sumA)} m²`));
        const r3 = el('div', 'nd206-row');
        r3.append(el('span', '', 'Tổng thép trong nhóm'), el('strong', '', `${decFmt.format(sumSt)} kg (${decFmt.format(sumSt / 1000)} tấn)`));
        kpis.append(r2, r3);
      }
      sumStrip.appendChild(kpis);

      tbody.replaceChildren();
      const limit = Math.min(filtered.length, 300);
      for (let i = 0; i < limit; i += 1) {
        const d = filtered[i];
        const tr = el('tr');
        tr.style.cursor = 'pointer';
        tr.title = `Click để phóng to tới ${d.name} trên 3D\n${d.formulaNote || ''}`;
        tr.addEventListener('click', () => {
          st?.selectElement?.(d.expressID);
          st?.viewerA?.focusElements?.([d.expressID]);
          st?.viewerA?.flashElements?.([d.expressID]);
          elQtoModal.close();
        });
        tr.append(
          el('td', '', String(i + 1)),
          el('td', '', d.ifcLabel || d.ifcType),
          el('td', '', d.name),
          el('td', '', d.storey || '—'),
          el('td', '', d.mainMac ? `${d.mainCode} (${d.mainMac})` : (d.mainCode || '—')),
          el('td', '', decFmt.format(d.netVolume || 0)),
          el('td', '', decFmt.format(d.netArea || 0)),
          el('td', '', d.formworkM2 > 0 ? decFmt.format(d.formworkM2) : '—'),
          el('td', '', d.formwork100m2 > 0 ? decFmt.format(d.formwork100m2) : '—'),
          el('td', '', d.steelKg > 0 ? decFmt.format(d.steelKg) : '—'),
          el('td', '', intFmt.format(d.totalCost || 0))
        );
        tbody.appendChild(tr);
      }
      if (filtered.length > limit) {
        const tr = el('tr');
        const td = el('td', '', `Đang hiển thị ${limit}/${filtered.length} dòng. Hãy lọc theo Loại/Tầng hoặc xuất Excel (Sheet ChiTietTungCauKien) để xem đủ 100%.`);
        td.colSpan = 11;
        tbody.appendChild(tr);
        tr.appendChild(td);
      }
    }

    selType.addEventListener('change', renderRows);
    selStorey.addEventListener('change', renderRows);
    inSearch.addEventListener('input', renderRows);
    renderRows();

    elQtoModal.body.append(filterRow, sumStrip, tblWrap);
    const btnClose = el('button', 'btn-primary', 'Đóng');
    btnClose.type = 'button';
    btnClose.addEventListener('click', elQtoModal.close);
    elQtoModal.foot.append(el('span', 'hint', 'File Excel xuất ra có sẵn sheet ChiTietTungCauKien chứa đầy đủ 100% cấu kiện.'), btnClose);
  }

  btnElQto.addEventListener('click', openElementQtoModal);

  // ---------------- Modal Bảng Khối Lượng Theo Công Tác (Thu gọn từ sidebar) ----------------
  const workTableModal = createModalShell(
    'work-table-modal',
    'Bảng Khối lượng & Dự toán Theo Công tác',
    'Đo bóc chuẩn Thông tư 36/2026/TT-BXD · Ánh xạ mã hiệu định mức Thông tư 12/2021 & 09/2024/TT-BXD.'
  );

  function openWorkTableModal() {
    workTableModal.hidden = false;
    workTableModal.body.replaceChildren();
    workTableModal.foot.replaceChildren();

    const st = studio();
    const qtyObj = st?.state?.quantities;
    const rawBoq = qtyObj?.boq || [];
    const fallbackByWork = qtyObj?.quantities?.byWork || [];
    const rows = rawBoq.length
      ? rawBoq
      : fallbackByWork.map((w) => ({
          code: w.code || '—',
          mo_ta: w.work || '',
          don_vi: w.unit || '',
          khoi_luong: Number(w.quantity) || 0,
          don_gia: 0,
          ttVL: 0,
          ttNC: 0,
          ttM: 0,
          thanh_tien: 0,
          formulaNote: w.formulaNote || '',
          isEstimated: Boolean(w.isEstimated),
        }));

    if (!rows.length) {
      workTableModal.body.appendChild(el('p', 'preview-loading', 'Hãy mở file .ifc để xem bảng khối lượng theo công tác.'));
      return;
    }

    const filterRow = el('div', 'est-price-tools');
    const selGrp = document.createElement('select');
    const groups = [
      ['', `Tất cả công tác (${rows.length} hạng mục)`],
      ['AE', 'Xây tường (Nhóm AE)'],
      ['AF_CONC', 'Bê tông (AF.1 / AF.3)'],
      ['AF_STEEL', 'Cốt thép (AF.6)'],
      ['AF_FW', 'Ván khuôn (AF.8)'],
      ['AI', 'Cửa đi & Cửa sổ (AI)'],
      ['AK', 'Mái ngói & Hoàn thiện (AK)'],
    ];
    for (const [val, label] of groups) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      selGrp.appendChild(opt);
    }

    const inSearch = document.createElement('input');
    inSearch.type = 'search';
    inSearch.placeholder = 'Tìm mã định mức, tên công tác hoặc cấu kiện…';

    filterRow.append(selGrp, inSearch);

    const sumStrip = el('div', 'nd206-summary-box');
    const tblWrap = el('div', 'gantt-table-wrap');
    tblWrap.style.maxHeight = '54vh';
    tblWrap.style.overflow = 'auto';

    const tbl = el('table', 'rates-table');
    const thead = el('thead');
    const hr = el('tr');
    for (const h of ['STT', 'Mã ĐM', 'Công tác', 'ĐV', 'Khối lượng', 'Đơn giá (đ)', 'Thành tiền (đ)', 'Diễn giải / Căn cứ']) {
      hr.appendChild(el('th', '', h));
    }
    thead.appendChild(hr);
    const tbody = el('tbody');
    tbl.append(thead, tbody);
    tblWrap.appendChild(tbl);

    function matchGroup(r, grp) {
      if (!grp) return true;
      const c = String(r.code || '').toUpperCase();
      if (grp === 'AE') return c.startsWith('AE.');
      if (grp === 'AF_CONC') return c.startsWith('AF.1') || c.startsWith('AF.3') || c.startsWith('AB.');
      if (grp === 'AF_STEEL') return c.startsWith('AF.6');
      if (grp === 'AF_FW') return c.startsWith('AF.8');
      if (grp === 'AI') return c.startsWith('AI.');
      if (grp === 'AK') return c.startsWith('AK.');
      return true;
    }

    function renderWorkRows() {
      const grp = selGrp.value;
      const q = inSearch.value.trim().toLowerCase();
      const filtered = rows.filter((r) => {
        if (!matchGroup(r, grp)) return false;
        if (q && !`${r.code} ${r.mac || ''} ${r.mo_ta} ${r.formulaNote || ''}`.toLowerCase().includes(q)) return false;
        return true;
      });

      const sumVL = filtered.reduce((s, r) => s + (Number(r.ttVL) || 0), 0);
      const sumNCM = filtered.reduce((s, r) => s + (Number(r.ttNC) || 0) + (Number(r.ttM) || 0), 0);
      const sumTT = filtered.reduce((s, r) => s + (Number(r.thanh_tien) || 0), 0);

      sumStrip.replaceChildren();
      const kpis = el('div', 'nd206-grid');
      for (const [k, v] of [
        ['Số công tác đang lọc', `${intFmt.format(filtered.length)} hạng mục`],
        ['Vật liệu (VL)', `${intFmt.format(sumVL)} đ`],
        ['Nhân công + Máy (NC+M)', `${intFmt.format(sumNCM)} đ`],
        ['Thành tiền trực tiếp', `${intFmt.format(sumTT)} VNĐ`],
      ]) {
        const rowDiv = el('div', 'nd206-row');
        rowDiv.append(el('span', '', k), el('strong', '', v));
        kpis.appendChild(rowDiv);
      }
      sumStrip.appendChild(kpis);

      tbody.replaceChildren();
      filtered.forEach((r, idx) => {
        const tr = el('tr');
        const tdNote = el('td', '', r.formulaNote || '—');
        tdNote.style.maxWidth = '320px';
        tdNote.style.whiteSpace = 'normal';
        tdNote.style.fontSize = '11px';
        tr.append(
          el('td', '', String(idx + 1)),
          el('td', '', r.mac ? `${r.code || '—'} · ${r.mac}` : (r.code || '—')),
          el('td', '', r.mo_ta || ''),
          el('td', '', r.don_vi || ''),
          el('td', 'num', decFmt.format(Number(r.khoi_luong) || 0)),
          el('td', 'num', r.don_gia ? intFmt.format(r.don_gia) : '—'),
          el('td', 'num', r.thanh_tien ? intFmt.format(r.thanh_tien) : '—'),
          tdNote
        );
        tbody.appendChild(tr);
      });
    }

    selGrp.addEventListener('change', renderWorkRows);
    inSearch.addEventListener('input', renderWorkRows);
    renderWorkRows();

    workTableModal.body.append(filterRow, sumStrip, tblWrap);
    const btnEditNorms = el('button', '', '⚙️ Chỉnh Định mức & Giá SXD');
    btnEditNorms.type = 'button';
    btnEditNorms.addEventListener('click', () => {
      workTableModal.close();
      openRatesModal();
    });
    const btnClose = el('button', 'btn-primary', 'Đóng');
    btnClose.type = 'button';
    btnClose.addEventListener('click', workTableModal.close);
    workTableModal.foot.append(btnEditNorms, btnClose);
  }

  window.addEventListener('ifc-studio-open-work-table', openWorkTableModal);

  // ---------------- Modal Biểu Đồ Dòng Tiền 5D (S-Curve) ----------------
  const scurveModal = createModalShell(
    'scurve-modal',
    'Biểu đồ dòng tiền 5D (S-Curve) & Kế hoạch giải ngân',
    'Click vào điểm bất kỳ trên biểu đồ để nhảy mô hình 3D tới đúng ngày đó.'
  );

  async function renderScurveModal() {
    const st = studio();
    const data = cachedCashflow || (await fetchCashflowData());
    scurveModal.body.replaceChildren();
    scurveModal.foot.replaceChildren();

    if (!data?.planA || !data.dates?.length) {
      scurveModal.body.appendChild(
        el('p', 'preview-loading', 'Hãy mở mô hình IFC và lập tiến độ 4D trước khi xem biểu đồ dòng tiền S-Curve.')
      );
      return;
    }

    const rawSim = Number(st?.state?.simDay) || 0;
    const simIdx = rawSim <= 0 ? 0 : Math.max(0, Math.min(data.dates.length - 1, rawSim - 1));
    const curDate = rawSim <= 0 ? 'Chưa khởi công' : data.dates[simIdx];
    const curCostA = rawSim <= 0 ? 0 : data.planA.cumulative[simIdx] || 0;
    const totalA = data.planA.totalCost || data.totalBudget || 1;
    const curcy = data.currency || 'VNĐ';

    const kpis = el('div', 'scurve-kpis');
    const kpiList = [
      ['Tổng dự toán 5D', `${intFmt.format(totalA)} ${curcy}`],
      [`Lũy kế tới ${curDate}`, `${intFmt.format(curCostA)} ${curcy} (${((curCostA / totalA) * 100).toFixed(1)}%)`],
      ['Thời gian thực hiện', `${data.range.start} → ${data.range.end} (${data.range.totalDays} ngày)`],
    ];
    if (data.planB) {
      const curB = rawSim <= 0 ? 0 : data.planB.cumulative[simIdx] || 0;
      kpiList.push([`Lũy kế phương án B (${curDate})`, `${intFmt.format(curB)} ${curcy}`]);
    }
    for (const [k, v] of kpiList) {
      const box = el('div', 'scurve-kpi');
      box.append(el('small', '', k), el('strong', '', v));
      kpis.appendChild(box);
    }

    // Dựng SVG S-Curve + cột giải ngân kỳ
    const W = 960;
    const H = 370;
    const padL = 86;
    const padR = 32;
    const padT = 26;
    const padB = 48;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const maxCost = Math.max(
      totalA,
      data.planB?.totalCost || 0,
      ...data.planA.cumulative,
      ...(data.planB?.cumulative || [0]),
      1
    );
    const periods = data.periods || [];
    const maxPeriod = Math.max(...periods.map((p) => Math.max(p.a, p.b)), 1);

    const xOfIdx = (i) => padL + (data.dates.length <= 1 ? 0 : (i / (data.dates.length - 1)) * plotW);
    const yOfCost = (c) => padT + plotH - (c / maxCost) * plotH;

    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'scurve-svg');

    // Lưới ngang & nhãn tiền (triệu VNĐ)
    for (let step = 0; step <= 4; step += 1) {
      const ratio = step / 4;
      const y = padT + plotH - ratio * plotH;
      const line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', String(padL));
      line.setAttribute('x2', String(W - padR));
      line.setAttribute('y1', String(y));
      line.setAttribute('y2', String(y));
      line.setAttribute('stroke', '#e2e8f0');
      line.setAttribute('stroke-dasharray', step === 0 ? '' : '4 4');
      svg.appendChild(line);

      const txt = document.createElementNS(ns, 'text');
      txt.setAttribute('x', String(padL - 8));
      txt.setAttribute('y', String(y + 4));
      txt.setAttribute('text-anchor', 'end');
      txt.setAttribute('fill', '#64748b');
      txt.setAttribute('font-size', '11');
      const valTr = (maxCost * ratio) / 1e6;
      txt.textContent = valTr >= 1 ? `${decFmt.format(Math.round(valTr * 10) / 10)} tr` : intFmt.format(maxCost * ratio);
      svg.appendChild(txt);
    }

    // Cột giải ngân theo kỳ (chiếm tối đa 45% chiều cao biểu đồ để không che S-Curve)
    if (periods.length > 0) {
      const slotW = plotW / periods.length;
      periods.forEach((p, idx) => {
        const barW = Math.max(6, Math.min(34, slotW * 0.55));
        const bx = padL + idx * slotW + (slotW - barW) / 2;
        const bh = (p.a / maxPeriod) * (plotH * 0.42);
        const rect = document.createElementNS(ns, 'rect');
        rect.setAttribute('x', String(bx));
        rect.setAttribute('y', String(padT + plotH - bh));
        rect.setAttribute('width', String(barW));
        rect.setAttribute('height', String(Math.max(0, bh)));
        rect.setAttribute('rx', '3');
        rect.setAttribute('fill', '#bfdbfe');
        rect.setAttribute('opacity', '0.7');
        const title = document.createElementNS(ns, 'title');
        title.textContent = `${p.label}: ${intFmt.format(p.a)} ${curcy}`;
        rect.appendChild(title);
        svg.appendChild(rect);
      });
    }

    // Nhãn trục thời gian X
    const tickCount = Math.min(8, data.dates.length);
    for (let k = 0; k < tickCount; k += 1) {
      const idx = Math.round((k / Math.max(1, tickCount - 1)) * (data.dates.length - 1));
      const x = xOfIdx(idx);
      const txt = document.createElementNS(ns, 'text');
      txt.setAttribute('x', String(x));
      txt.setAttribute('y', String(H - 16));
      txt.setAttribute('text-anchor', 'middle');
      txt.setAttribute('fill', '#475569');
      txt.setAttribute('font-size', '11');
      txt.textContent = data.dates[idx].slice(5);
      svg.appendChild(txt);
    }

    // Đường S-Curve Plan B (nếu có)
    if (data.planB?.cumulative?.length) {
      const ptsB = data.planB.cumulative.map((c, i) => `${xOfIdx(i).toFixed(1)},${yOfCost(c).toFixed(1)}`).join(' ');
      const polyB = document.createElementNS(ns, 'polyline');
      polyB.setAttribute('fill', 'none');
      polyB.setAttribute('stroke', '#0d9488');
      polyB.setAttribute('stroke-width', '2.5');
      polyB.setAttribute('stroke-dasharray', '6 4');
      polyB.setAttribute('points', ptsB);
      svg.appendChild(polyB);
    }

    // Đường S-Curve Plan A
    const ptsA = data.planA.cumulative.map((c, i) => `${xOfIdx(i).toFixed(1)},${yOfCost(c).toFixed(1)}`).join(' ');
    const polyA = document.createElementNS(ns, 'polyline');
    polyA.setAttribute('fill', 'none');
    polyA.setAttribute('stroke', '#2563eb');
    polyA.setAttribute('stroke-width', '3');
    polyA.setAttribute('points', ptsA);
    svg.appendChild(polyA);

    // Vạch đỏ ngày mô phỏng hiện tại
    const simX = xOfIdx(simIdx);
    const simY = yOfCost(curCostA);
    const vLine = document.createElementNS(ns, 'line');
    vLine.setAttribute('x1', String(simX));
    vLine.setAttribute('x2', String(simX));
    vLine.setAttribute('y1', String(padT));
    vLine.setAttribute('y2', String(padT + plotH));
    vLine.setAttribute('stroke', '#ef4444');
    vLine.setAttribute('stroke-width', '2');
    svg.appendChild(vLine);

    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('cx', String(simX));
    dot.setAttribute('cy', String(simY));
    dot.setAttribute('r', '5.5');
    dot.setAttribute('fill', '#ef4444');
    dot.setAttribute('stroke', '#fff');
    dot.setAttribute('stroke-width', '2');
    svg.appendChild(dot);

    svg.addEventListener('click', (ev) => {
      const rect = svg.getBoundingClientRect();
      const relX = ((ev.clientX - rect.left) / rect.width) * W;
      const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
      const dayIdx = Math.round(ratio * (data.dates.length - 1));
      st?.setSimDay?.(dayIdx + 1);
    });

    const svgWrap = el('div', 'scurve-svg-wrap');
    svgWrap.appendChild(svg);

    // Bảng giải ngân theo kỳ
    const pTbl = el('table', 'rates-table');
    pTbl.style.marginTop = '14px';
    const pHead = el('thead');
    const pHr = el('tr');
    for (const h of ['Kỳ giải ngân', `Chi phí trong kỳ (${curcy})`, ...(data.planB ? [`Phương án B (${curcy})`] : [])]) {
      pHr.appendChild(el('th', '', h));
    }
    pHead.appendChild(pHr);
    const pBody = el('tbody');
    for (const p of periods) {
      const tr = el('tr');
      tr.appendChild(el('td', '', p.label));
      tr.appendChild(el('td', '', intFmt.format(Math.round(p.a))));
      if (data.planB) tr.appendChild(el('td', '', intFmt.format(Math.round(p.b))));
      pBody.appendChild(tr);
    }
    pTbl.append(pHead, pBody);

    scurveModal.body.append(kpis, svgWrap, pTbl);

    const hintFoot = el('span', 'hint', 'Xanh đậm: Lũy kế kế hoạch A · Cột xanh nhạt: Giải ngân từng kỳ · Vạch đỏ: Ngày đang chọn');
    const btnClose = el('button', 'btn-primary', 'Đóng');
    btnClose.type = 'button';
    btnClose.addEventListener('click', scurveModal.close);
    scurveModal.foot.append(hintFoot, btnClose);
  }

  btnScurve.addEventListener('click', async () => {
    scurveModal.hidden = false;
    await fetchCashflowData();
    renderScurveModal();
  });
}

// ============================================================================
// 3. BIỂU ĐỒ GANTT 4D TRỰC QUAN & CHỈNH SỬA TIẾN ĐỘ TRỰC TIẾP (FS/SS + GÁN CK)
// ============================================================================
function applyPredecessorDependencies(tasks) {
  const byId = new Map(tasks.map((t) => [String(t.id).trim().toUpperCase(), t]));
  for (const task of tasks) {
    const raw = String(task.predecessors || '').trim();
    if (!raw) continue;
    // Hỗ trợ cú pháp: "T1", "T1FS", "T1FS+2", "T2SS", "T2SS+1" (nhiều mã cách nhau bởi dấu phẩy / chấm phẩy)
    const parts = raw.split(/[;,]+/).map((s) => s.trim()).filter(Boolean);
    let maxStart = null;
    for (const part of parts) {
      const m = /^([A-Za-z0-9_.-]+?)(?:\s*(FS|SS))?(?:\s*([+-]\d+))?$/i.exec(part);
      if (!m) continue;
      const pred = byId.get(m[1].toUpperCase());
      if (!pred) continue;
      const rel = (m[2] || 'FS').toUpperCase();
      const lag = Number(m[3] || 0);
      const baseIso = rel === 'SS' ? pred.start : addWorkdaysIso(pred.end, 1);
      const cand = lag !== 0 ? addWorkdaysIso(baseIso, lag) : baseIso;
      if (!maxStart || cand > maxStart) maxStart = cand;
    }
    if (maxStart) {
      const dur = Math.max(1, Number(task.durationDays) || workdaysCount(task.start, task.end));
      task.start = maxStart;
      task.end = addWorkdaysIso(maxStart, dur - 1);
      task.durationDays = dur;
    }
  }
}

let openScheduleEditorFn = null;

function mount4DGanttEditor() {
  const schedDiv = document.getElementById('schedule');
  if (!schedDiv || document.getElementById('btn-open-gantt')) return;
  const card = schedDiv.closest('.card');
  if (!card) return;

  const ganttBar = el('div', 'pro-bar');
  const btnGanttA = el('button', 'btn-primary', '✏️ Sửa tiến độ A');
  btnGanttA.type = 'button';
  btnGanttA.id = 'btn-open-gantt';

  const btnGanttB = el('button', '', '✏️ Sửa tiến độ B');
  btnGanttB.type = 'button';
  btnGanttB.id = 'btn-open-gantt-b';
  btnGanttB.hidden = true;

  ganttBar.append(btnGanttA, btnGanttB);
  card.insertBefore(ganttBar, schedDiv);

  function syncTopEditButtons() {
    const st = studio();
    btnGanttB.hidden = !st?.state?.scheduleB?.tasks?.length;
  }
  window.addEventListener('ifc-studio-schedule', syncTopEditButtons);
  window.addEventListener('ifc-studio-model', syncTopEditButtons);

  const ganttModal = createModalShell(
    'gantt-editor-modal',
    'Chỉnh sửa Tiến độ A — Biểu đồ Gantt & Gán cấu kiện 3D',
    'Chỉnh ngày bắt đầu/kết thúc, nhân công/ngày, quan hệ phụ thuộc (VD: T1FS, T2SS+1), gán cấu kiện 3D và lưu ngay.'
  );

  let editingTarget = 'A';
  let draftTasks = [];

  function recalcScheduleBounds(tasks) {
    if (!tasks.length) {
      const today = toIso(new Date());
      return { projectStart: today, projectEnd: today, totalDays: 1 };
    }
    let minS = tasks[0].start;
    let maxE = tasks[0].end;
    for (const t of tasks) {
      if (t.start < minS) minS = t.start;
      if (t.end > maxE) maxE = t.end;
    }
    return {
      projectStart: minS,
      projectEnd: maxE,
      totalDays: Math.max(1, daysBetweenIso(minS, maxE) + 1),
    };
  }

  function renderGanttModal() {
    const st = studio();
    ganttModal.body.replaceChildren();
    ganttModal.foot.replaceChildren();

    const isB = editingTarget === 'B';
    const targetName = isB ? 'Tiến độ B' : 'Tiến độ A';
    if (ganttModal.titleEl) {
      ganttModal.titleEl.textContent = `Chỉnh sửa ${targetName} — Biểu đồ Gantt & Gán cấu kiện 3D`;
    }
    if (ganttModal.subtitleEl) {
      ganttModal.subtitleEl.textContent = `Đang sửa ${targetName.toUpperCase()}: chỉnh ngày bắt đầu/kết thúc, nhân công/ngày, phụ thuộc (VD: T1FS, T2SS+1) và gán cấu kiện 3D.`;
    }

    if (!st?.state?.model) {
      ganttModal.body.appendChild(el('p', 'preview-loading', 'Hãy mở file .ifc trước khi mở trình chỉnh sửa tiến độ.'));
      return;
    }

    const bounds = recalcScheduleBounds(draftTasks);
    const simDay = Number(st.state.simDay) || 0;
    const simDateIso = addCalendarDays(bounds.projectStart, simDay - 1);

    const toolbar = el('div', 'gantt-toolbar');
    const targetTag = el('span', `gantt-pane-tag${isB ? ' tag-b' : ''}`, targetName.toUpperCase());
    const btnAddTask = el('button', 'btn-accent', '+ Thêm công tác');
    btnAddTask.type = 'button';
    btnAddTask.addEventListener('click', () => {
      const nextIdx = draftTasks.length + 1;
      const lastEnd = draftTasks.length ? draftTasks[draftTasks.length - 1].end : bounds.projectStart;
      const start = draftTasks.length ? addWorkdaysIso(lastEnd, 1) : bounds.projectStart;
      const selId = st.state.selectedID;
      draftTasks.push({
        id: `T${nextIdx}`,
        name: `Công tác mới ${nextIdx}`,
        start,
        end: addWorkdaysIso(start, 2),
        durationDays: 3,
        workers: 4,
        predecessors: draftTasks.length ? `${draftTasks[draftTasks.length - 1].id}FS` : '',
        elementIDs: selId != null ? [selId] : [],
        elementCount: selId != null ? 1 : 0,
      });
      renderGanttModal();
    });

    const btnAutoLink = el('button', '', '⚡ Tính lại ngày theo Phụ thuộc (FS/SS)');
    btnAutoLink.type = 'button';
    btnAutoLink.addEventListener('click', () => {
      applyPredecessorDependencies(draftTasks);
      renderGanttModal();
    });

    const selHint = el(
      'span',
      'hint',
      st.state.selectedID != null
        ? `Đang chọn cấu kiện #${st.state.selectedID} trên 3D (bấm "Gán CK" ở dòng công tác bất kỳ)`
        : 'Mẹo: Chọn cấu kiện trên 3D hoặc lọc cấu kiện rồi bấm "Gán CK" để liên kết với công tác.'
    );
    toolbar.append(targetTag, btnAddTask, btnAutoLink, selHint);

    const split = el('div', 'gantt-split');
    const tableWrap = el('div', 'gantt-table-wrap');
    const tbl = el('table', 'gantt-table');
    const thead = el('thead');
    const hr = el('tr');
    for (const h of ['Mã', 'Tên công tác', 'Bắt đầu', 'Kết thúc', 'Nhân công', 'Phụ thuộc', 'CK', 'Thao tác']) {
      hr.appendChild(el('th', '', h));
    }
    thead.appendChild(hr);
    const tbody = el('tbody');
    tbl.append(thead, tbody);
    tableWrap.appendChild(tbl);

    const chartWrap = el('div', 'gantt-chart-wrap');
    const minPxPerDay = Math.max(14, Math.min(36, Math.floor(520 / Math.max(1, bounds.totalDays))));
    const chartWidth = Math.max(420, bounds.totalDays * minPxPerDay + 24);

    const timelineHead = el('div', 'gantt-timeline-head');
    timelineHead.style.width = `${chartWidth}px`;
    const tickCount = Math.min(8, bounds.totalDays);
    for (let k = 0; k < tickCount; k += 1) {
      const dOff = Math.round((k / Math.max(1, tickCount - 1)) * Math.max(0, bounds.totalDays - 1));
      const tick = el('span', 'gantt-tick', addCalendarDays(bounds.projectStart, dOff).slice(5));
      tick.style.left = `${12 + (dOff / Math.max(1, bounds.totalDays)) * (chartWidth - 24)}px`;
      timelineHead.appendChild(tick);
    }

    const barsWrap = el('div', 'gantt-bars');
    barsWrap.style.width = `${chartWidth}px`;

    // Vạch ngày mô phỏng trên Gantt
    const simOff = daysBetweenIso(bounds.projectStart, simDateIso);
    if (simOff >= 0 && simOff <= bounds.totalDays) {
      const sLine = el('div', 'gantt-sim-line');
      sLine.style.left = `${12 + (simOff / Math.max(1, bounds.totalDays)) * (chartWidth - 24)}px`;
      barsWrap.appendChild(sLine);
    }

    draftTasks.forEach((task, idx) => {
      const tr = el('tr');

      const tdId = el('td');
      tdId.style.width = '50px';
      const inId = document.createElement('input');
      inId.value = task.id || `T${idx + 1}`;
      inId.addEventListener('change', () => {
        task.id = inId.value.trim() || `T${idx + 1}`;
      });
      tdId.appendChild(inId);

      const tdName = el('td');
      const inName = document.createElement('input');
      inName.value = task.name || '';
      inName.addEventListener('input', () => {
        task.name = inName.value;
      });
      tdName.appendChild(inName);

      const tdStart = el('td');
      tdStart.style.width = '114px';
      const inStart = document.createElement('input');
      inStart.type = 'date';
      inStart.value = task.start || bounds.projectStart;
      inStart.addEventListener('change', () => {
        if (parseIso(inStart.value)) {
          task.start = inStart.value;
          if (task.end < task.start) task.end = task.start;
          task.durationDays = workdaysCount(task.start, task.end);
          renderGanttModal();
        }
      });
      tdStart.appendChild(inStart);

      const tdEnd = el('td');
      tdEnd.style.width = '114px';
      const inEnd = document.createElement('input');
      inEnd.type = 'date';
      inEnd.value = task.end || task.start;
      inEnd.addEventListener('change', () => {
        if (parseIso(inEnd.value)) {
          task.end = inEnd.value < task.start ? task.start : inEnd.value;
          task.durationDays = workdaysCount(task.start, task.end);
          renderGanttModal();
        }
      });
      tdEnd.appendChild(inEnd);

      const tdWorkers = el('td');
      tdWorkers.style.width = '64px';
      const inWorkers = document.createElement('input');
      inWorkers.type = 'number';
      inWorkers.min = '1';
      inWorkers.step = '1';
      inWorkers.title = 'Số nhân công thực hiện mỗi ngày (người/ngày)';
      inWorkers.value = String(task.workers || estimateTaskLabor(task).workers);
      inWorkers.addEventListener('change', () => {
        task.workers = Math.max(1, Math.round(Number(inWorkers.value) || 1));
        inWorkers.value = String(task.workers);
      });
      tdWorkers.appendChild(inWorkers);

      const tdPred = el('td');
      tdPred.style.width = '72px';
      const inPred = document.createElement('input');
      inPred.placeholder = 'VD: T1FS';
      inPred.value = task.predecessors || '';
      inPred.addEventListener('change', () => {
        task.predecessors = inPred.value.trim();
      });
      tdPred.appendChild(inPred);

      const tdCnt = el('td', '', String((task.elementIDs || []).length));
      tdCnt.style.textAlign = 'center';
      tdCnt.style.fontWeight = '700';

      const tdAct = el('td');
      tdAct.style.whiteSpace = 'nowrap';
      const btnAssign = el('button', '', 'Gán CK');
      btnAssign.type = 'button';
      btnAssign.style.padding = '3px 6px';
      btnAssign.style.fontSize = '10.5px';
      btnAssign.title = 'Gán cấu kiện đang chọn (hoặc đang cô lập) vào công tác này';
      btnAssign.addEventListener('click', () => {
        const ids =
          st.state.selectedID != null
            ? [st.state.selectedID]
            : st.state.isolated?.size
            ? [...st.state.isolated]
            : [];
        if (!ids.length) {
          st.setStatus?.('Hãy chọn 1 cấu kiện (hoặc Cô lập nhóm cấu kiện) trước khi bấm Gán CK.', true);
          return;
        }
        const merged = new Set([...(task.elementIDs || []), ...ids]);
        task.elementIDs = [...merged];
        task.elementCount = task.elementIDs.length;
        renderGanttModal();
      });

      const btnDel = el('button', 'method-remove', '×');
      btnDel.type = 'button';
      btnDel.style.marginLeft = '4px';
      btnDel.addEventListener('click', () => {
        draftTasks.splice(idx, 1);
        renderGanttModal();
      });

      tdAct.append(btnAssign, btnDel);
      tr.append(tdId, tdName, tdStart, tdEnd, tdWorkers, tdPred, tdCnt, tdAct);
      tbody.appendChild(tr);

      // Thanh Gantt tương ứng
      const barRow = el('div', 'gantt-bar-row');
      const startOff = Math.max(0, daysBetweenIso(bounds.projectStart, task.start));
      const spanDays = Math.max(1, daysBetweenIso(task.start, task.end) + 1);
      const leftPx = 12 + (startOff / Math.max(1, bounds.totalDays)) * (chartWidth - 24);
      const widthPx = Math.max(14, (spanDays / Math.max(1, bounds.totalDays)) * (chartWidth - 24));

      const stCode = statusAtDate(task, simDateIso);
      const bar = el('div', `gantt-bar ${stCode}`, `${task.id}: ${spanDays}d`);
      bar.style.left = `${leftPx}px`;
      bar.style.width = `${widthPx}px`;
      bar.title = `${task.name} (${task.start} → ${task.end}) — Click để nháy đỏ cấu kiện trên 3D`;
      bar.addEventListener('click', () => {
        if (task.elementIDs?.length) {
          st.viewerA.flashElements?.(task.elementIDs);
          st.viewerA.focusElements?.(task.elementIDs);
          if (st.state.compareOpen) st.viewerB.flashElements?.(task.elementIDs);
        }
      });
      barRow.appendChild(bar);
      barsWrap.appendChild(barRow);
    });

    chartWrap.append(timelineHead, barsWrap);
    split.append(tableWrap, chartWrap);
    ganttModal.body.append(toolbar, split);

    const footInfo = el(
      'span',
      'hint',
      `${targetName}: ${draftTasks.length} công tác · ${bounds.projectStart} → ${bounds.projectEnd} (${bounds.totalDays} ngày)`
    );
    const rightBtns = el('div');
    rightBtns.style.display = 'flex';
    rightBtns.style.gap = '8px';
    const btnClose = el('button', '', 'Hủy');
    btnClose.type = 'button';
    btnClose.addEventListener('click', ganttModal.close);

    const btnSave = el('button', 'btn-primary', `Lưu ${targetName} & Cập nhật 4D/5D`);
    btnSave.type = 'button';
    btnSave.addEventListener('click', async () => {
      if (!draftTasks.length) {
        st.setStatus?.(`${targetName} cần ít nhất 1 công tác.`, true);
        return;
      }
      const nextBounds = recalcScheduleBounds(draftTasks);
      const prevSched = isB ? st.state.scheduleB : st.state.schedule;
      const nextSchedule = {
        ...(prevSched || {}),
        projectStart: nextBounds.projectStart,
        projectEnd: nextBounds.projectEnd,
        totalDays: nextBounds.totalDays,
        tasks: draftTasks.map((t) => ({ ...t, elementIDs: [...(t.elementIDs || [])] })),
      };

      if (Array.isArray(st.state.extraSchedules)) {
        for (const item of st.state.extraSchedules) {
          if (item.schedule === prevSched) {
            item.schedule = nextSchedule;
          }
        }
      }

      if (isB) {
        st.state.scheduleB = nextSchedule;
        st.state.scheduleBSource = `Nguồn: chỉnh sửa Tiến độ B · ${nextSchedule.tasks.length} công tác`;
        st.state.range = null;
        st.setSimDay?.(st.state.simDay);
        window.dispatchEvent(new CustomEvent('ifc-studio-schedule', { detail: st.state.schedule }));
        window.dispatchEvent(new CustomEvent('ifc-studio-workspace-push', { detail: { action: 'schedule' } }));
        ganttModal.close();
        st.setStatus?.(
          `Đã lưu Tiến độ B (${nextSchedule.tasks.length} công tác, ${nextBounds.projectStart} → ${nextBounds.projectEnd}).`
        );
      } else {
        try {
          const r = await fetch('/api/schedule', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(nextSchedule),
          });
          const jr = await r.json().catch(() => null);
          if (jr?.workspaceVersion) window.__WORKSPACE_ACK_VERSION__?.(jr.workspaceVersion);
        } catch {}
        st.applySchedule?.(nextSchedule, `Nguồn: chỉnh sửa Tiến độ A · ${nextSchedule.tasks.length} công tác`);
        window.dispatchEvent(new CustomEvent('ifc-studio-workspace-push', { detail: { action: 'schedule' } }));
        ganttModal.close();
        st.setStatus?.(
          `Đã lưu Tiến độ A (${nextSchedule.tasks.length} công tác, ${nextBounds.projectStart} → ${nextBounds.projectEnd}).`
        );
      }
    });

    rightBtns.append(btnClose, btnSave);
    ganttModal.foot.append(footInfo, rightBtns);
  }

  openScheduleEditorFn = (target = 'A') => {
    const st = studio();
    editingTarget = target === 'B' ? 'B' : 'A';
    const srcSched = editingTarget === 'B' ? st?.state?.scheduleB : st?.state?.schedule;
    if (!srcSched?.tasks?.length) {
      st?.setStatus?.(`Chưa có Tiến độ ${editingTarget} để chỉnh sửa.`, true);
      return;
    }
    draftTasks = srcSched.tasks.map((t) => ({
      ...t,
      elementIDs: Array.isArray(t.elementIDs) ? [...t.elementIDs] : [],
    }));
    ganttModal.hidden = false;
    renderGanttModal();
  };

  btnGanttA.addEventListener('click', () => openScheduleEditorFn('A'));
  btnGanttB.addEventListener('click', () => openScheduleEditorFn('B'));
  syncTopEditButtons();
}

// ============================================================================
// 4. BIỂU ĐỒ GANTT NẰM RIÊNG Ở DƯỚI (NHÂN CÔNG + NGÀY TỪ ĐẦU→CUỐI + 2 GANTT SONG SONG & DÒNG SO SÁNH)
// ============================================================================
const LABOR_NORM_BY_TYPE = {
  IFCFOOTING: 1.8,
  IFCCOLUMN: 2.6,
  IFCBEAM: 2.5,
  IFCSLAB: 1.6,
  IFCSTAIR: 3.2,
  IFCWALL: 0.38,
  IFCWALLSTANDARDCASE: 0.38,
  IFCCURTAINWALL: 0.5,
  IFCROOF: 0.45,
  IFCDOOR: 0.85,
  IFCWINDOW: 0.85,
};

function fmtViDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '—');
}

function fmtShortDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}` : String(iso || '');
}

function estimateTaskLabor(task) {
  const dur = Math.max(1, Number(task?.durationDays) || workdaysCount(task?.start, task?.end));
  if (Number(task?.workers) > 0) {
    const w = Math.max(1, Math.round(Number(task.workers)));
    return { workers: w, manDays: w * dur, dur };
  }
  const tp = String(task?.ifcType || '').split(';')[0].trim().toUpperCase();
  const norm = LABOR_NORM_BY_TYPE[tp] ?? 1.2;
  const qty = Number(task?.quantity);
  const rawManDays =
    Number.isFinite(qty) && qty > 0
      ? qty * norm
      : Number(task?.elementCount) > 0
      ? Number(task.elementCount) * 2.2
      : dur * 4;
  const workers = Math.max(2, Math.min(45, Math.ceil(rawManDays / dur)));
  return { workers, manDays: workers * dur, dur };
}

function taskProgressAt(task, dateIso) {
  if (dateIso) {
    if (dateIso < task.start) return 0;
    if (dateIso > task.end) return 1;
    const totW = workdaysCount(task.start, task.end);
    const elW = workdaysCount(task.start, dateIso);
    return Math.max(0, Math.min(1, elW / Math.max(1, totW)));
  }
  if (task?.progress !== null && task?.progress !== undefined && task?.progress !== '') {
    const v = Number(task.progress);
    if (Number.isFinite(v)) return Math.max(0, Math.min(1, v));
  }
  return 0;
}

let cachedDailyReports = { version: 0, byDate: {} };
let openDailyReportFn = null;

function resolveActualTaskEntry(task, dateIso, reportsStore) {
  const byDate = reportsStore?.byDate || {};
  const tid = String(task?.id || task?.name || '');
  const exactDay = dateIso ? byDate[dateIso] : null;
  if (exactDay?.entries?.[tid]) {
    return { ...exactDay.entries[tid], exact: true, date: dateIso };
  }
  const dates = Object.keys(byDate).filter((d) => !dateIso || d <= dateIso).sort();
  for (let i = dates.length - 1; i >= 0; i -= 1) {
    const rec = byDate[dates[i]];
    if (rec?.entries?.[tid]) {
      return { ...rec.entries[tid], exact: false, date: dates[i] };
    }
  }
  return null;
}

function analyzeScheduleForGantt(sched, globalStart, globalSpan, simDateIso) {
  const tasks = sched?.tasks || [];
  let totalManDays = 0;
  let doneCount = 0;
  let weightedProg = 0;
  let totalWeight = 0;
  const dailyLabor = new Int32Array(Math.max(1, globalSpan));

  const enriched = tasks.map((task, idx) => {
    const { workers, manDays, dur } = estimateTaskLabor(task);
    totalManDays += manDays;

    const st = statusAtDate(task, simDateIso);
    const prog = taskProgressAt(task, simDateIso);
    if (st === 'done') doneCount += 1;
    weightedProg += dur * prog;
    totalWeight += dur;

    const startOff = Math.max(0, daysBetweenIso(globalStart, task.start));
    const endOff = Math.min(globalSpan - 1, Math.max(startOff, daysBetweenIso(globalStart, task.end)));
    for (let d = startOff; d <= endOff; d += 1) {
      const dt = parseIso(addCalendarDays(globalStart, d));
      const wd = dt ? dt.getUTCDay() : 1;
      if (wd !== 0 && wd !== 6) dailyLabor[d] += workers;
    }

    const spanCal = Math.max(1, daysBetweenIso(task.start, task.end) + 1);
    const leftPct = Math.max(0, Math.min(99, (startOff / Math.max(1, globalSpan)) * 100));
    const widthPct = Math.max(1.2, Math.min(100 - leftPct, (spanCal / Math.max(1, globalSpan)) * 100));

    return {
      task,
      idx,
      workers,
      manDays,
      dur,
      spanCal,
      status: st,
      pct: Math.round(prog * 100),
      leftPct,
      widthPct,
    };
  });

  let peakWorkers = 0;
  for (let i = 0; i < dailyLabor.length; i += 1) {
    if (dailyLabor[i] > peakWorkers) peakWorkers = dailyLabor[i];
  }
  if (peakWorkers === 0 && enriched.length > 0) {
    peakWorkers = Math.max(...enriched.map((x) => x.workers));
  }

  const pStart = sched?.projectStart || tasks[0]?.start || globalStart;
  const pEnd = sched?.projectEnd || tasks[tasks.length - 1]?.end || pStart;
  const pDays = Math.max(1, daysBetweenIso(pStart, pEnd) + 1);

  return {
    projectStart: pStart,
    projectEnd: pEnd,
    totalCalendarDays: pDays,
    totalTasks: tasks.length,
    doneCount,
    overallPct: totalWeight ? (weightedProg / totalWeight) * 100 : 0,
    totalManDays,
    peakWorkers,
    dailyLabor,
    enriched,
  };
}

function mountInlineGanttBoard() {
  const workspace = document.querySelector('.main-workspace');
  if (!workspace || document.getElementById('inline-gantt-card')) return;

  const card = el('section', 'card inline-gantt-card');
  card.id = 'inline-gantt-card';

  const head = el('div', 'inline-gantt-head');
  const title = el('h2', '', 'Biểu đồ Gantt Tiến độ & Nhân công (Từ đầu tới cuối)');
  const headActions = el('div', 'inline-gantt-head-actions');
  const modeBadge = el('span', 'badge', 'Chưa có tiến độ');
  modeBadge.id = 'inline-gantt-badge';

  const btnDailyReport = el('button', 'btn-accent', '📊 Báo cáo ngày vs Gantt');
  btnDailyReport.type = 'button';
  btnDailyReport.id = 'btn-open-daily-report';
  btnDailyReport.title = 'Nhập tiến độ thực tế theo ngày & đối chiếu với Biểu đồ Gantt kế hoạch';
  btnDailyReport.addEventListener('click', () => openDailyReportFn?.());

  headActions.append(modeBadge, btnDailyReport);
  head.append(title, headActions);

  const compareBanner = el('div', 'gantt-compare-banner');
  compareBanner.id = 'gantt-compare-banner';
  compareBanner.hidden = true;

  const grid = el('div', 'inline-gantt-grid');
  grid.id = 'inline-gantt-grid';

  card.append(head, compareBanner, grid);
  workspace.appendChild(card);

  function buildLaborSvg(dailyLabor, isB = false) {
    const ns = 'http://www.w3.org/2000/svg';
    const W = 600;
    const H = 34;
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('class', 'gantt-labor-svg');

    const len = dailyLabor.length || 1;
    let maxW = 1;
    for (let i = 0; i < len; i += 1) if (dailyLabor[i] > maxW) maxW = dailyLabor[i];

    const slot = W / len;
    for (let i = 0; i < len; i += 1) {
      const v = dailyLabor[i];
      if (v <= 0) continue;
      const bh = Math.max(2, (v / maxW) * (H - 4));
      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', (i * slot).toFixed(2));
      rect.setAttribute('y', (H - bh).toFixed(2));
      rect.setAttribute('width', Math.max(1, slot - 0.6).toFixed(2));
      rect.setAttribute('height', bh.toFixed(2));
      rect.setAttribute('fill', isB ? '#14b8a6' : '#3b82f6');
      rect.setAttribute('opacity', '0.78');
      svg.appendChild(rect);
    }
    return svg;
  }

  function buildGanttPane(label, tagText, isB, stats, globalStart, globalSpan, simOffRatio, st, isParallel = false) {
    const pane = el('div', 'gantt-pane');

    const pHead = el('div', 'gantt-pane-head');
    const pMeta = el('div', 'gantt-pane-meta');
    const pTitle = el('div', 'gantt-pane-title');
    pTitle.append(
      el('span', `gantt-pane-tag${isB ? ' tag-b' : ''}`, tagText),
      el('span', '', `${fmtViDate(stats.projectStart)} → ${fmtViDate(stats.projectEnd)} (${stats.totalCalendarDays} ngày)`)
    );
    const pKpis = el(
      'div',
      'gantt-pane-kpis',
      `${stats.totalTasks} việc · Tổng ${intFmt.format(stats.totalManDays)} công · Đỉnh ${stats.peakWorkers} người/ngày`
    );
    pMeta.append(pTitle, pKpis);

    const btnEditPane = el(
      'button',
      `btn-pane-edit${isB ? ' edit-b' : ''}`,
      isB ? '✏️ Sửa tiến độ B' : '✏️ Sửa tiến độ A'
    );
    btnEditPane.type = 'button';
    btnEditPane.id = isB ? 'btn-edit-gantt-b' : 'btn-edit-gantt-a';
    btnEditPane.title = `Chỉnh sửa công tác, ngày thực hiện, nhân công & gán cấu kiện cho ${label}`;
    btnEditPane.addEventListener('click', () => openScheduleEditorFn?.(isB ? 'B' : 'A'));

    pHead.append(pMeta, btnEditPane);

    // Dòng trục thời gian từ đầu tới cuối
    const bHeader = el('div', 'gantt-board-header');
    bHeader.appendChild(el('div', 'gantt-col-info-head', 'Công tác · Ngày thực hiện · Nhân công'));
    const axisHead = el('div', 'gantt-col-axis-head');
    axisHead.title = 'Click lên trục thời gian để chuyển ngày mô phỏng 4D';
    const compactAxis = isParallel || window.innerWidth <= 860;
    const ticks = compactAxis ? 4 : 6;
    for (let k = 0; k < ticks; k += 1) {
      const ratio = k / (ticks - 1);
      const dayOff = Math.round(ratio * Math.max(0, globalSpan - 1));
      const iso = addCalendarDays(globalStart, dayOff);
      const cls = k === 0 ? 'gantt-axis-tick first' : k === ticks - 1 ? 'gantt-axis-tick last' : 'gantt-axis-tick';
      const lblTxt =
        k === 0 || k === ticks - 1
          ? compactAxis
            ? `${fmtShortDate(iso)}/${iso.slice(2, 4)}`
            : fmtViDate(iso)
          : fmtShortDate(iso);
      const tk = el('span', cls, lblTxt);
      tk.style.left = `${(ratio * 100).toFixed(1)}%`;
      axisHead.appendChild(tk);
    }
    axisHead.addEventListener('click', (ev) => {
      const rect = axisHead.getBoundingClientRect();
      const r = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      st?.setSimDay?.(1 + Math.round(r * globalSpan));
    });
    bHeader.appendChild(axisHead);

    const body = el('div', 'gantt-board-body');
    for (const row of stats.enriched) {
      const rDiv = el('div', 'gantt-board-row');
      const info = el('div', 'gantt-row-info');
      const nameEl = el('div', 'gantt-row-name', `${row.task.id ? `${row.task.id}. ` : ''}${row.task.name}`);
      nameEl.title = `${row.task.name} — Click để nháy đỏ cấu kiện trên 3D`;
      nameEl.addEventListener('click', () => {
        if (row.task.elementIDs?.length) {
          st?.viewerA.flashElements?.(row.task.elementIDs);
          if (st?.state?.compareOpen) st?.viewerB.flashElements?.(row.task.elementIDs);
        }
      });

      const sub = el('div', 'gantt-row-sub');
      sub.append(
        el('span', '', `${fmtShortDate(row.task.start)} → ${fmtShortDate(row.task.end)} (${row.dur}d)`),
        el('span', 'gantt-labor-pill', `👷 ${row.workers} người/ngày · ${row.manDays} công`)
      );
      info.append(nameEl, sub);

      const track = el('div', 'gantt-row-track');
      const bar = el('div', `gantt-track-bar ${row.status}`);
      bar.style.left = `${row.leftPct.toFixed(2)}%`;
      bar.style.width = `${row.widthPct.toFixed(2)}%`;
      bar.title = `${row.task.name}\nTừ: ${fmtViDate(row.task.start)} → Đến: ${fmtViDate(row.task.end)} (${row.dur} ngày làm việc)\nNhân công: ${row.workers} người/ngày (Tổng ${row.manDays} công)\nTiến độ: ${row.pct}%`;
      bar.appendChild(el('span', '', `${row.workers} ng · ${row.pct}%`));
      bar.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (row.task.elementIDs?.length) {
          st?.viewerA.flashElements?.(row.task.elementIDs);
          if (st?.state?.compareOpen) st?.viewerB.flashElements?.(row.task.elementIDs);
        }
      });

      track.addEventListener('click', (ev) => {
        const rect = track.getBoundingClientRect();
        const r = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
        st?.setSimDay?.(1 + Math.round(r * globalSpan));
      });

      const simLine = el('div', 'inline-gantt-simline');
      simLine.style.left = `${(simOffRatio * 100).toFixed(2)}%`;

      const simIsoForActual = addCalendarDays(globalStart, Math.max(0, Math.round(simOffRatio * globalSpan) - 1));
      const actualEntry = resolveActualTaskEntry(row.task, simIsoForActual, cachedDailyReports);
      if (actualEntry && Number.isFinite(Number(actualEntry.actualPct))) {
        const actPct = Math.max(0, Math.min(100, Number(actualEntry.actualPct)));
        const actMark = el('div', `gantt-actual-marker${actPct + 5 < row.pct ? ' late' : ''}`);
        actMark.style.width = `${actPct}%`;
        bar.title += `\nThực tế báo cáo (${fmtViDate(actualEntry.date)}): ${actPct}%`;
        bar.appendChild(actMark);
      }

      track.append(bar, simLine);
      rDiv.append(info, track);
      body.appendChild(rDiv);
    }

    // Biểu đồ nhân lực từ đầu tới cuối ở chân bảng Gantt
    const lFoot = el('div', 'gantt-labor-footer');
    const lInfo = el('div', 'gantt-labor-info');
    lInfo.append(
      document.createTextNode(`Biểu đồ nhân lực (${intFmt.format(stats.totalManDays)} công)`),
      el('small', '', `Đỉnh cao nhất: ${stats.peakWorkers} người/ngày`)
    );
    const lChart = el('div', 'gantt-labor-chart');
    lChart.appendChild(buildLaborSvg(stats.dailyLabor, isB));
    const footSimLine = el('div', 'inline-gantt-simline');
    footSimLine.style.left = `${(simOffRatio * 100).toFixed(2)}%`;
    lChart.appendChild(footSimLine);
    lFoot.append(lInfo, lChart);

    pane.append(pHead, bHeader, body, lFoot);
    return pane;
  }

  function renderInlineGantt() {
    const st = studio();
    const schedA = st?.state?.schedule;
    const hasB = !!(st?.state?.scheduleB?.tasks?.length && st?.state?.compareOpen);
    const schedB = hasB ? st.state.scheduleB : null;

    grid.replaceChildren();
    compareBanner.replaceChildren();

    if (!schedA?.tasks?.length) {
      compareBanner.hidden = true;
      grid.classList.remove('parallel');
      modeBadge.textContent = 'Chưa có tiến độ';
      grid.appendChild(
        el('p', 'hint', 'Mở mô hình IFC để hệ thống tự lập Biểu đồ Gantt tiến độ & nhân công từ đầu tới cuối.')
      );
      return;
    }

    const starts = [schedA.projectStart || schedA.tasks[0].start];
    const ends = [schedA.projectEnd || schedA.tasks[schedA.tasks.length - 1].end];
    if (schedB) {
      starts.push(schedB.projectStart || schedB.tasks[0].start);
      ends.push(schedB.projectEnd || schedB.tasks[schedB.tasks.length - 1].end);
    }
    starts.sort();
    ends.sort();
    const globalStart = starts[0];
    const globalEnd = ends[ends.length - 1];
    const globalSpan = Math.max(1, daysBetweenIso(globalStart, globalEnd) + 1);

    const simDay = Number(st?.state?.simDay) || 0;
    const simDateIso = addCalendarDays(globalStart, simDay - 1);
    const simOffRatio = simDay <= 0 ? 0 : Math.max(0, Math.min(1, simDay / Math.max(1, globalSpan)));

    const statsA = analyzeScheduleForGantt(schedA, globalStart, globalSpan, simDateIso);
    const statsB = schedB ? analyzeScheduleForGantt(schedB, globalStart, globalSpan, simDateIso) : null;

    if (statsB) {
      grid.classList.add('parallel');
      modeBadge.textContent = '2 Biểu đồ Gantt song song (A vs B)';
      compareBanner.hidden = false;

      const diffDays = statsB.totalCalendarDays - statsA.totalCalendarDays;
      const endDiff = daysBetweenIso(statsA.projectEnd, statsB.projectEnd);
      const diffPct = statsB.overallPct - statsA.overallPct;
      const diffMan = statsB.totalManDays - statsA.totalManDays;

      const cmpItems = [
        {
          title: 'So sánh Tổng thời gian',
          vals: `A: ${statsA.totalCalendarDays} ngày vs B: ${statsB.totalCalendarDays} ngày`,
          diff:
            diffDays < 0
              ? `Tiến độ B rút ngắn ${Math.abs(diffDays)} ngày`
              : diffDays > 0
              ? `Tiến độ B dài hơn ${diffDays} ngày`
              : 'Tổng số ngày bằng nhau',
          cls: diffDays < 0 ? 'good' : diffDays > 0 ? 'warn' : 'neutral',
        },
        {
          title: 'Ngày kết thúc công trình',
          vals: `A: ${fmtViDate(statsA.projectEnd)} vs B: ${fmtViDate(statsB.projectEnd)}`,
          diff:
            endDiff < 0
              ? `B về đích sớm hơn ${Math.abs(endDiff)} ngày`
              : endDiff > 0
              ? `B kết thúc trễ hơn ${endDiff} ngày`
              : 'Cùng ngày hoàn thành',
          cls: endDiff < 0 ? 'good' : endDiff > 0 ? 'warn' : 'neutral',
        },
        {
          title:
            simDay <= 0
              ? 'Tiến độ trước khởi công'
              : `Tiến độ tại ${fmtViDate(simDay > globalSpan ? globalEnd : simDateIso)}`,
          vals: `A: ${statsA.overallPct.toFixed(1)}% (${statsA.doneCount}/${statsA.totalTasks}) · B: ${statsB.overallPct.toFixed(1)}% (${statsB.doneCount}/${statsB.totalTasks})`,
          diff: `Chênh lệch hoàn thành: ${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}%`,
          cls: diffPct >= 0 ? 'good' : 'warn',
        },
        {
          title: 'Tổng nhân công & Đỉnh nhân lực',
          vals: `A: ${intFmt.format(statsA.totalManDays)} công (đỉnh ${statsA.peakWorkers} ng) · B: ${intFmt.format(statsB.totalManDays)} công (đỉnh ${statsB.peakWorkers} ng)`,
          diff:
            diffMan === 0
              ? 'Tổng công tương đương'
              : `Chênh lệch: ${diffMan > 0 ? '+' : ''}${intFmt.format(diffMan)} công`,
          cls: diffMan <= 0 ? 'good' : 'neutral',
        },
      ];

      for (const c of cmpItems) {
        const box = el('div', 'gantt-cmp-item');
        box.append(
          el('small', '', c.title),
          el('div', 'gantt-cmp-vals', c.vals),
          el('div', `gantt-cmp-diff ${c.cls}`, c.diff)
        );
        compareBanner.appendChild(box);
      }

      grid.append(
        buildGanttPane('Tiến độ A', 'TIẾN ĐỘ A', false, statsA, globalStart, globalSpan, simOffRatio, st, true),
        buildGanttPane('Tiến độ B', 'TIẾN ĐỘ B', true, statsB, globalStart, globalSpan, simOffRatio, st, true)
      );
    } else {
      grid.classList.remove('parallel');
      compareBanner.hidden = true;
      modeBadge.textContent = `${statsA.totalTasks} công tác · ${fmtViDate(statsA.projectStart)} → ${fmtViDate(statsA.projectEnd)}`;
      grid.appendChild(
        buildGanttPane('Tiến độ A', 'TIẾN ĐỘ A', false, statsA, globalStart, globalSpan, simOffRatio, st)
      );
    }
  }

  let ganttRaf = 0;
  function scheduleRender() {
    if (ganttRaf) return;
    ganttRaf = requestAnimationFrame(() => {
      ganttRaf = 0;
      renderInlineGantt();
    });
  }

  window.addEventListener('ifc-studio-model', scheduleRender);
  window.addEventListener('ifc-studio-schedule', scheduleRender);
  window.addEventListener('ifc-studio-sim', scheduleRender);
  window.addEventListener('ifc-studio-daily', scheduleRender);
  renderInlineGantt();
}

function mountLeftPanelToggle() {
  const layout = document.querySelector('.layout');
  const leftPanel = document.querySelector('.left-panel');
  if (!layout || !leftPanel || document.getElementById('btn-collapse-left')) return;

  const firstH2 = leftPanel.querySelector('.card h2');
  const btnCollapse = el('button', 'btn-collapse-left', '◀');
  btnCollapse.type = 'button';
  btnCollapse.id = 'btn-collapse-left';
  btnCollapse.title = 'Ẩn Cây cấu kiện';
  btnCollapse.setAttribute('aria-label', 'Ẩn Cây cấu kiện');
  if (firstH2) {
    firstH2.appendChild(btnCollapse);
  } else {
    leftPanel.prepend(btnCollapse);
  }

  const btnExpand = el('button', 'btn-expand-left', '▶');
  btnExpand.type = 'button';
  btnExpand.id = 'btn-expand-left';
  btnExpand.title = 'Mở Cây cấu kiện';
  btnExpand.setAttribute('aria-label', 'Mở Cây cấu kiện');
  btnExpand.hidden = true;
  document.body.appendChild(btnExpand);

  function setCollapsed(collapsed) {
    layout.classList.toggle('left-collapsed', collapsed);
    btnExpand.hidden = !collapsed;
    try {
      localStorage.setItem('ifc_left_collapsed', collapsed ? '1' : '0');
    } catch {}
    requestAnimationFrame(() => {
      const st = studio();
      st?.viewerA.resize?.();
      if (st?.state?.compareOpen) st?.viewerB.resize?.();
    });
  }

  btnCollapse.addEventListener('click', () => setCollapsed(true));
  btnExpand.addEventListener('click', () => setCollapsed(false));

  try {
    if (localStorage.getItem('ifc_left_collapsed') === '1') {
      setCollapsed(true);
    }
  } catch {}
}

function todayLocalIso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function isFieldMode() {
  const params = new URLSearchParams(location.search);
  if (params.get('share') || params.get('field') === '1' || params.get('previewLogin') === '1') return true;
  return !/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname);
}

/** Đưa thanh mô phỏng 4D về đúng ngày hôm nay (để kỹ sư hiện trường thấy tiến độ kế hoạch tới hôm nay). */
function jumpSimToToday() {
  const st = studio();
  const range = st?.state?.range;
  if (!range?.start) return;
  const off = daysBetweenIso(range.start, todayLocalIso()) + 1;
  st.setSimDay?.(Math.max(0, Math.min(range.totalDays + 1, off)));
}

function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).then(() => true, () => false);
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {}
  ta.remove();
  return Promise.resolve(ok);
}

function fmtDateTimeVi(iso) {
  if (!iso) return 'Chưa đăng nhập';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString('vi-VN');
}

// ============================================================================
// 5. QUẢN LÝ TÀI KHOẢN ĐĂNG NHẬP KỸ SƯ & MÀN HÌNH ĐĂNG NHẬP HIỆN TRƯỜNG
// ============================================================================
let openUserAdminModalFn = null;

function mountUserAdmin(force = false) {
  if (!force && isFieldMode()) return;
  const actions = document.querySelector('.topbar-actions');
  if (!actions || document.getElementById('btn-manage-users')) return;

  const btnUsers = el('button', 'btn-manage-users', '👥 Tài khoản');
  btnUsers.type = 'button';
  btnUsers.id = 'btn-manage-users';
  btnUsers.title = 'Quản lý tài khoản đăng nhập của kỹ sư hiện trường, phân quyền & xem nhật ký truy cập';
  actions.prepend(btnUsers);

  const modal = createModalShell(
    'user-admin-modal',
    'Quản lý Tài khoản Đăng nhập & Phân quyền Kỹ sư',
    'Tạo tài khoản riêng cho từng kỹ sư hiện trường, phân quyền (Chỉ xem / Gửi lỗi BCF / Sửa tiến độ) và kiểm soát thiết bị truy cập.'
  );

  async function renderAdminModal() {
    modal.hidden = false;
    modal.body.replaceChildren(el('p', 'preview-loading', 'Đang tải danh sách tài khoản…'));
    modal.foot.replaceChildren();

    let data;
    try {
      const resp = await fetch('/api/admin/users');
      data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    } catch (err) {
      modal.body.replaceChildren(el('p', 'preview-error', `Lỗi tải tài khoản: ${err.message}`));
      return;
    }

    modal.body.replaceChildren();
    const roles = data.roles || {
      viewer: 'Chỉ xem hiện trường',
      bcf_reporter: 'Giám sát (Xem + Gửi lỗi BCF)',
      editor: 'Kỹ sư BIM (Xem + Sửa tiến độ & BCF)',
    };

    // 1. Thanh bật/tắt yêu cầu đăng nhập
    const toggleCard = el('div', 'auth-toggle-bar');
    const toggleLeft = el('label', 'auth-switch-label');
    const chkRequire = document.createElement('input');
    chkRequire.type = 'checkbox';
    chkRequire.checked = Boolean(data.requireRemoteLogin);
    chkRequire.addEventListener('change', async () => {
      await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requireRemoteLogin: chkRequire.checked }),
      });
      studio()?.setStatus?.(
        chkRequire.checked
          ? 'Đã BẬT yêu cầu đăng nhập khi mở link từ điện thoại.'
          : 'Đã TẮT yêu cầu đăng nhập (ai có link đều xem được ngay).'
      );
      renderAdminModal();
    });
    toggleLeft.append(
      chkRequire,
      el(
        'strong',
        '',
        data.requireRemoteLogin
          ? '🔒 Đang BẬT bắt buộc đăng nhập khi mở link trên điện thoại'
          : '🔓 Đang TẮT đăng nhập (ai có link đều mở xem tự do)'
      )
    );
    const defaultNote = el(
      'span',
      'hint',
      'Tài khoản tạo sẵn: kysu / Mật khẩu: 123456 (có thể đổi mật khẩu hoặc tạo thêm bên dưới)'
    );
    toggleCard.append(toggleLeft, defaultNote);
    modal.body.appendChild(toggleCard);

    // 2. Form tạo tài khoản mới
    const addForm = el('form', 'auth-add-form');
    const inUser = document.createElement('input');
    inUser.placeholder = 'Tên đăng nhập / SĐT (VD: kysu2)';
    inUser.required = true;

    const inPass = document.createElement('input');
    inPass.placeholder = 'Mật khẩu (>= 4 ký tự)';
    inPass.required = true;

    const inName = document.createElement('input');
    inName.placeholder = 'Họ tên & Chức vụ (VD: KS. Minh - Giám sát)';

    const selRole = document.createElement('select');
    for (const [rk, rv] of Object.entries(roles)) {
      const opt = document.createElement('option');
      opt.value = rk;
      opt.textContent = rv;
      selRole.appendChild(opt);
    }

    const btnCreate = el('button', 'btn-primary', '+ Tạo tài khoản');
    btnCreate.type = 'submit';
    addForm.append(inUser, inPass, inName, selRole, btnCreate);

    addForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      btnCreate.disabled = true;
      try {
        const r = await fetch('/api/admin/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: inUser.value.trim(),
            password: inPass.value,
            fullName: inName.value.trim() || inUser.value.trim(),
            role: selRole.value,
          }),
        });
        const j = await r.json();
        if (!r.ok || !j.ok) throw new Error(j.error || `HTTP ${r.status}`);
        studio()?.setStatus?.(`Đã tạo tài khoản "${j.user.username}" (${j.user.roleLabel}).`);
        await renderAdminModal();
      } catch (err) {
        alert(err.message);
        btnCreate.disabled = false;
      }
    });
    modal.body.appendChild(addForm);

    // 3. Bảng danh sách tài khoản kỹ sư
    const uTitle = el('h4', '', `Danh sách tài khoản (${data.users.length})`);
    uTitle.style.margin = '12px 0 8px';
    const uTbl = el('table', 'rates-table');
    const uHead = el('thead');
    const uHr = el('tr');
    for (const h of ['Tên đăng nhập', 'Họ tên / Chức vụ', 'Quyền hạn', 'Trạng thái', 'Đăng nhập cuối', 'Thao tác']) {
      uHr.appendChild(el('th', '', h));
    }
    uHead.appendChild(uHr);
    const uBody = el('tbody');

    for (const u of data.users) {
      const tr = el('tr');
      const tdUser = el('td');
      tdUser.appendChild(el('strong', '', u.username));

      const tdName = el('td');
      const nameEdit = document.createElement('input');
      nameEdit.value = u.fullName || '';
      nameEdit.addEventListener('change', async () => {
        await fetch(`/api/admin/users/${encodeURIComponent(u.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fullName: nameEdit.value.trim() }),
        });
      });
      tdName.appendChild(nameEdit);

      const tdRole = el('td');
      const roleSelect = document.createElement('select');
      roleSelect.style.cssText = 'padding:5px 7px;border:1px solid #cbd5e1;border-radius:6px;font:inherit;font-size:12px;width:100%';
      for (const [rk, rv] of Object.entries(roles)) {
        const opt = document.createElement('option');
        opt.value = rk;
        opt.textContent = rv;
        opt.selected = u.role === rk;
        roleSelect.appendChild(opt);
      }
      roleSelect.addEventListener('change', async () => {
        await fetch(`/api/admin/users/${encodeURIComponent(u.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: roleSelect.value }),
        });
        studio()?.setStatus?.(`Đã đổi quyền của "${u.username}" sang ${roles[roleSelect.value]}.`);
      });
      tdRole.appendChild(roleSelect);

      const tdStatus = el('td');
      const stBadge = el(
        'span',
        `user-status-badge ${u.active ? 'active' : 'locked'}`,
        u.active ? 'Đang mở' : 'Đã khóa'
      );
      tdStatus.appendChild(stBadge);

      const tdLogin = el(
        'td',
        '',
        u.loginCount > 0 ? `${fmtDateTimeVi(u.lastLoginAt)} (${u.loginCount} lần)` : 'Chưa đăng nhập'
      );
      tdLogin.style.fontSize = '11.5px';
      tdLogin.style.color = '#64748b';

      const tdAct = el('td');
      tdAct.style.whiteSpace = 'nowrap';
      const btnPass = el('button', '', 'Đổi MK');
      btnPass.type = 'button';
      btnPass.style.cssText = 'padding:4px 8px;font-size:11px;margin-right:4px';
      btnPass.addEventListener('click', async () => {
        const nextPw = window.prompt(`Nhập mật khẩu mới cho tài khoản "${u.username}" (>= 4 ký tự):`, '');
        if (!nextPw) return;
        const r = await fetch(`/api/admin/users/${encodeURIComponent(u.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: nextPw }),
        });
        const j = await r.json();
        if (!r.ok || !j.ok) {
          alert(j.error || 'Lỗi đổi mật khẩu');
          return;
        }
        studio()?.setStatus?.(`Đã đổi mật khẩu cho tài khoản "${u.username}".`);
      });

      const btnLock = el('button', '', u.active ? 'Khóa' : 'Mở khóa');
      btnLock.type = 'button';
      btnLock.style.cssText = 'padding:4px 8px;font-size:11px;margin-right:4px';
      btnLock.addEventListener('click', async () => {
        await fetch(`/api/admin/users/${encodeURIComponent(u.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ active: !u.active }),
        });
        renderAdminModal();
      });

      const btnDel = el('button', 'method-remove', 'Xóa');
      btnDel.type = 'button';
      btnDel.addEventListener('click', async () => {
        if (!window.confirm(`Xóa tài khoản "${u.username}"?`)) return;
        await fetch(`/api/admin/users/${encodeURIComponent(u.id)}`, { method: 'DELETE' });
        renderAdminModal();
      });

      tdAct.append(btnPass, btnLock, btnDel);
      tr.append(tdUser, tdName, tdRole, tdStatus, tdLogin, tdAct);
      uBody.appendChild(tr);
    }
    uTbl.append(uHead, uBody);
    modal.body.append(uTitle, uTbl);

    // 4. Phiên đang hoạt động & Nhật ký truy cập
    const sessHeader = el('div');
    sessHeader.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin:14px 0 8px;gap:8px';
    sessHeader.appendChild(
      el('h4', '', `Thiết bị đang đăng nhập (${data.activeSessions.length}) & Nhật ký truy cập gần đây`)
    );
    if (data.activeSessions.length > 0) {
      const btnRevokeAll = el('button', 'method-remove', 'Đăng xuất tất cả điện thoại');
      btnRevokeAll.type = 'button';
      btnRevokeAll.addEventListener('click', async () => {
        await fetch('/api/admin/sessions/revoke', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        renderAdminModal();
      });
      sessHeader.appendChild(btnRevokeAll);
    }
    modal.body.appendChild(sessHeader);

    if (data.logs.length === 0) {
      modal.body.appendChild(el('p', 'hint', 'Chưa có lượt đăng nhập nào từ điện thoại hiện trường.'));
    } else {
      const lTbl = el('table', 'rates-table');
      const lHead = el('thead');
      const lHr = el('tr');
      for (const h of ['Thời gian', 'Tài khoản', 'Họ tên', 'Thiết bị', 'Địa chỉ IP']) {
        lHr.appendChild(el('th', '', h));
      }
      lHead.appendChild(lHr);
      const lBody = el('tbody');
      for (const lg of data.logs.slice(0, 12)) {
        const tr = el('tr');
        tr.append(
          el('td', '', fmtDateTimeVi(lg.time)),
          el('td', '', lg.username),
          el('td', '', lg.fullName || '—'),
          el('td', '', lg.device || '—'),
          el('td', '', lg.ip || '—')
        );
        lBody.appendChild(tr);
      }
      lTbl.append(lHead, lBody);
      modal.body.appendChild(lTbl);
    }

    const btnPreviewLogin = el('button', '', '👁️ Xem thử màn hình đăng nhập');
    btnPreviewLogin.type = 'button';
    btnPreviewLogin.addEventListener('click', () => {
      window.open(`${location.origin}/?previewLogin=1`, '_blank');
    });

    const btnClose = el('button', 'btn-primary', 'Đóng');
    btnClose.type = 'button';
    btnClose.addEventListener('click', modal.close);
    modal.foot.append(btnPreviewLogin, btnClose);
  }

  openUserAdminModalFn = renderAdminModal;
  btnUsers.addEventListener('click', renderAdminModal);
}

function showFieldLoginOverlay(onSuccess) {
  let overlay = document.getElementById('field-login-overlay');
  if (!overlay) {
    overlay = el('div', 'field-login-overlay');
    overlay.id = 'field-login-overlay';
    document.body.appendChild(overlay);
  }
  overlay.hidden = false;
  overlay.replaceChildren();

  const card = el('form', 'field-login-card');
  const brandRow = el('div', 'field-login-brand');
  brandRow.append(
    el('span', 'brand-mark', 'IFC'),
    el('div', '', '')
  );
  brandRow.lastChild.append(
    el('strong', '', 'IFC 4D/5D Studio'),
    el('small', '', 'Cổng thông tin BIM Hiện trường')
  );

  const h2 = el('h2', '', 'Đăng nhập Kỹ sư Hiện trường');
  const desc = el('p', 'hint', 'Nhập tài khoản do Ban chỉ huy / Phòng BIM cấp để xem mô hình 3D, tiến độ 4D & dự toán.');

  const errBox = el('div', 'field-login-error');
  errBox.hidden = true;

  const lblUser = el('label', '', 'Tên đăng nhập / SĐT');
  const inUser = document.createElement('input');
  inUser.type = 'text';
  inUser.placeholder = 'VD: kysu';
  inUser.autocomplete = 'username';
  inUser.required = true;
  lblUser.appendChild(inUser);

  const lblPass = el('label', '', 'Mật khẩu');
  const inPass = document.createElement('input');
  inPass.type = 'password';
  inPass.placeholder = 'Nhập mật khẩu…';
  inPass.autocomplete = 'current-password';
  inPass.required = true;
  lblPass.appendChild(inPass);

  const btnSubmit = el('button', 'btn-primary field-login-btn', 'Đăng nhập xem dự án →');
  btnSubmit.type = 'submit';

  card.append(brandRow, h2, desc, errBox, lblUser, lblPass, btnSubmit);
  overlay.appendChild(card);

  setTimeout(() => inUser.focus(), 60);

  card.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errBox.hidden = true;
    btnSubmit.disabled = true;
    btnSubmit.textContent = 'Đang xác thực…';
    try {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: inUser.value.trim(), password: inPass.value }),
      });
      const res = await resp.json();
      if (!resp.ok || !res.ok) {
        throw new Error(res.error || 'Đăng nhập không thành công.');
      }
      try {
        localStorage.setItem('ifc_auth_token', res.token);
      } catch {}
      overlay.hidden = true;
      onSuccess?.(res.user);
    } catch (err) {
      errBox.textContent = err.message;
      errBox.hidden = false;
      btnSubmit.disabled = false;
      btnSubmit.textContent = 'Đăng nhập xem dự án →';
    }
  });
}

function mountMobileShare() {
  if (isFieldMode()) return;
  const actions = document.querySelector('.topbar-actions');
  if (!actions || document.getElementById('btn-share-mobile')) return;

  const btnShare = el('button', 'btn-share-mobile', '📱 Chia sẻ điện thoại');
  btnShare.type = 'button';
  btnShare.id = 'btn-share-mobile';
  btnShare.title = 'Tạo link gửi qua Zalo / Messenger để kỹ sư hiện trường mở xem trực tiếp trên điện thoại';
  actions.prepend(btnShare);

  const modal = createModalShell(
    'share-mobile-modal',
    'Chia sẻ link xem trên điện thoại (Kỹ sư hiện trường)',
    'Gửi link qua Zalo / Messenger. Kỹ sư ngoài công trường đăng nhập tài khoản được cấp để xem mô hình 3D, tiến độ 4D & dự toán.'
  );

  function linkRow(label, url, note, projectTitle = 'Dự án BIM 4D/5D', requireLogin = true) {
    const row = el('div', 'share-link-row');
    const head = el('div', 'share-link-head');
    head.append(el('strong', '', label));
    if (note) head.append(el('small', '', note));
    const box = el('div', 'share-link-box');
    const input = document.createElement('input');
    input.readOnly = true;
    input.value = url;
    input.addEventListener('focus', () => input.select());

    const btnCopy = el('button', 'btn-primary', 'Sao chép link');
    btnCopy.type = 'button';
    btnCopy.addEventListener('click', async () => {
      const ok = await copyText(url);
      btnCopy.textContent = ok ? '✓ Đã chép link' : 'Chép thủ công';
      setTimeout(() => (btnCopy.textContent = 'Sao chép link'), 1800);
    });

    const btnZalo = el('button', 'btn-accent', '📋 Chép tin gửi Zalo');
    btnZalo.type = 'button';
    btnZalo.title = 'Sao chép lời nhắn kèm link để dán thẳng vào nhóm Zalo công trường';
    btnZalo.addEventListener('click', async () => {
      const authLine = requireLogin ? '\n🔑 Đăng nhập bằng tài khoản kỹ sư được cấp (mặc định: kysu / 123456)' : '';
      const msg = `🏗️ Mô hình BIM 4D/5D & Tiến độ: ${projectTitle}\n👉 Bấm mở xem trực tiếp trên điện thoại: ${url}${authLine}`;
      const ok = await copyText(msg);
      btnZalo.textContent = ok ? '✓ Đã chép tin Zalo' : 'Đã chọn';
      setTimeout(() => (btnZalo.textContent = '📋 Chép tin gửi Zalo'), 1800);
    });

    box.append(input, btnCopy, btnZalo);
    if (navigator.share) {
      const btnSend = el('button', '', 'Gửi…');
      btnSend.type = 'button';
      btnSend.addEventListener('click', () =>
        navigator.share({ title: `BIM 4D/5D · ${projectTitle}`, url }).catch(() => {})
      );
      box.append(btnSend);
    }
    row.append(head, box);
    return row;
  }

  async function renderShareContent(shareData) {
    const st = studio();
    const [net, authInfo] = await Promise.all([
      fetch('/api/network').then((r) => r.json()).catch(() => ({ lan: [] })),
      fetch('/api/auth/me').then((r) => r.json()).catch(() => ({ requireLogin: true })),
    ]);
    const requireLogin = authInfo.requireLogin !== false;
    const q = `/?share=${encodeURIComponent(shareData.id)}`;

    modal.body.replaceChildren();
    modal.foot.replaceChildren();

    const info = el('div', 'share-info');
    info.append(
      document.createTextNode(
        `Dự án: ${shareData.title} · ${st?.state?.schedule?.tasks?.length || 0} công tác. Chế độ bảo mật: `
      ),
      el('strong', '', requireLogin ? '🔒 Yêu cầu tài khoản kỹ sư đăng nhập' : '🔓 Xem tự do không cần mật khẩu'),
      document.createTextNode(' ')
    );
    const btnJumpUsers = el('button', '', '👥 Quản lý tài khoản');
    btnJumpUsers.type = 'button';
    btnJumpUsers.style.cssText = 'padding:3px 9px;font-size:11.5px;margin-left:6px';
    btnJumpUsers.addEventListener('click', () => {
      modal.close();
      openUserAdminModalFn?.();
    });
    info.appendChild(btnJumpUsers);
    modal.body.appendChild(info);

    // 1. Khối Link Cố Định / Internet 4G / 5G (1 link duy nhất để kỹ sư lưu & đăng nhập mọi lúc)
    const internetSection = el('div', 'share-internet-card');
    if (net.publicUrl) {
      const fixedUrl = `${net.publicUrl.replace(/\/$/, '')}/`;
      internetSection.appendChild(
        linkRow(
          net.isCloud
            ? '🌐 Link cố định 24/7 (Lưu 1 lần — mở & đăng nhập kể cả khi tắt máy tính)'
            : '🌐 Link Internet 4G / 5G (Mở & đăng nhập từ xa)',
          fixedUrl,
          'Link cố định: chỉ cần lưu 1 lần trên điện thoại, luôn tự mở dự án mới nhất sau khi đăng nhập',
          shareData.title,
          requireLogin
        )
      );
      if (net.tunnelActive) {
        const btnStopTunnel = el('button', 'method-remove', 'Tắt kết nối Internet 4G');
        btnStopTunnel.type = 'button';
        btnStopTunnel.style.marginTop = '8px';
        btnStopTunnel.addEventListener('click', async () => {
          btnStopTunnel.disabled = true;
          await fetch('/api/tunnel/stop', { method: 'POST' }).catch(() => {});
          await renderShareContent(shareData);
        });
        internetSection.appendChild(btnStopTunnel);
      }
    } else {
      const iHead = el('div', 'share-internet-cta');
      const iText = el('div');
      iText.append(
        el('strong', '', '🌐 Kỹ sư ở ngoài công trường dùng 4G / khác mạng Wi-Fi?'),
        el(
          'p',
          'hint',
          'Bấm nút bên cạnh để tạo ngay đường link HTTPS trực tiếp vào app. Muốn 1 link cố định chạy 24/7 cả khi đóng laptop, hãy đưa app lên Render/Cloud (xem file render.yaml / HUONG-DAN.txt).'
        )
      );
      const btnStartTunnel = el('button', 'btn-primary', '⚡ Bật link Internet 4G ngay');
      btnStartTunnel.type = 'button';
      btnStartTunnel.addEventListener('click', async () => {
        btnStartTunnel.disabled = true;
        btnStartTunnel.textContent = 'Đang tạo link HTTPS (3–8s)…';
        try {
          const r = await fetch('/api/tunnel/start', { method: 'POST' });
          const j = await r.json();
          if (!r.ok || !j.ok) throw new Error(j.error || `HTTP ${r.status}`);
          await renderShareContent(shareData);
        } catch (err) {
          btnStartTunnel.disabled = false;
          btnStartTunnel.textContent = '⚡ Thử bật lại link 4G';
          internetSection.appendChild(el('p', 'preview-error', err.message));
        }
      });
      iHead.append(iText, btnStartTunnel);
      internetSection.appendChild(iHead);
    }
    modal.body.appendChild(internetSection);

    // 2. Khối Link mạng nội bộ Wi-Fi / LAN (1 link cố định không kèm ?share=)
    if (!/^(localhost|127\.0\.0\.1)$/i.test(location.hostname)) {
      modal.body.appendChild(
        linkRow('🔗 Link cố định hiện tại', `${location.origin}/`, 'Lưu link này để đăng nhập lại bất cứ lúc nào', shareData.title, requireLogin)
      );
    }
    for (const it of net.lan || []) {
      modal.body.appendChild(
        linkRow(
          `📶 Link Wi-Fi nội bộ cố định (${it.name})`,
          `${it.url}/`,
          'Lưu 1 link duy nhất này trên điện thoại khi dùng chung Wi-Fi văn phòng / lán trại',
          shareData.title,
          requireLogin
        )
      );
    }
    if (!(net.lan || []).length && !net.publicUrl) {
      modal.body.appendChild(el('p', 'preview-error', 'Máy tính chưa kết nối mạng Wi-Fi / LAN.'));
    }

    const btnClose = el('button', 'btn-primary', 'Đóng');
    btnClose.type = 'button';
    btnClose.addEventListener('click', modal.close);
    modal.foot.append(
      el(
        'span',
        'hint',
        net.isCloud
          ? 'Đang chạy trên Cloud 24/7: kỹ sư đăng nhập bằng 1 link cố định mọi lúc.'
          : `Link riêng của phiên này (tùy chọn): ${q} · Giữ Server IFC đang chạy nếu dùng trên laptop.`
      ),
      btnClose
    );
  }

  btnShare.addEventListener('click', async () => {
    const st = studio();
    if (!st?.state?.model) {
      st?.setStatus?.('Hãy mở file .ifc và lập tiến độ trước khi chia sẻ cho điện thoại.', true);
      return;
    }
    modal.hidden = false;
    modal.body.replaceChildren(el('p', 'preview-loading', 'Đang đóng gói phiên dự án & tạo link chia sẻ…'));
    modal.foot.replaceChildren();
    try {
      let payload = st.getSessionPayload?.();
      if (!payload?.model?.uploadedName) {
        await st.uploadModelCopy?.();
        payload = st.getSessionPayload?.();
      }
      const resp = await fetch('/api/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, title: st.state.model.fileName }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      await renderShareContent(data);
    } catch (err) {
      modal.body.replaceChildren(el('p', 'preview-error', `Không tạo được link: ${err.message}`));
    }
  });
}

let openModelPickerFn = null;

function ensureModelPickerModal() {
  if (openModelPickerFn) return openModelPickerFn;
  const modal = createModalShell(
    'mobile-model-picker-modal',
    'Thư viện Dự án .IFC — Lưu, Đổi file & Đồng bộ nhóm',
    'Lưu file .ifc đã nhập lên máy chủ, mở xem thêm file .ifc khác hoặc đồng bộ 1 file chung cho Admin & tất cả tài khoản con.'
  );

  async function openPicker() {
    modal.hidden = false;
    modal.body.replaceChildren();
    modal.foot.replaceChildren();

    const st = studio();
    const role = document.body.dataset.fieldRole || 'admin';
    const isAdminOrEditor = !isFieldMode() || role === 'editor' || role === 'admin';

    if (st?.state?.model || isFieldMode()) {
      const quickRow = el('div', 'auth-toggle-bar');
      const leftInfo = el(
        'span',
        'hint',
        st?.state?.model
          ? `Đang mở: ${st.state.model.fileName}${st.state.uploadedName ? ' (đã lưu trên máy chủ)' : ' (chưa lưu máy chủ)'}`
          : 'Chưa mở file .ifc nào trên trình duyệt này.'
      );
      const quickBtns = el('div', 'model-picker-actions');
      if (st?.state?.model && !st.state.uploadedName && st.uploadModelCopy) {
        const btnSaveCur = el('button', 'btn-accent', '💾 Lưu file IFC này lên Máy chủ');
        btnSaveCur.type = 'button';
        btnSaveCur.addEventListener('click', async () => {
          btnSaveCur.disabled = true;
          btnSaveCur.textContent = 'Đang lưu…';
          try {
            const up = await st.uploadModelCopy();
            if (up) {
              await window.__WORKSPACE_PUBLISH__?.({
                action: 'model',
                model: { fileName: st.state.model.fileName, uploadedName: up, size: st.state.modelBytes?.length || 0 },
                schedule: st.state.schedule || null,
                scheduleSource: st.state.scheduleSource || '',
              });
              st.setStatus?.(`Đã lưu "${st.state.model.fileName}" lên máy chủ.`);
              openPicker();
            }
          } catch (err) {
            st.setStatus?.(`Lỗi lưu file: ${err.message}`, true);
          }
        });
        quickBtns.appendChild(btnSaveCur);
      }
      const btnFollowAdmin = el('button', 'btn-primary', '🔄 Đồng bộ file Admin đang mở');
      btnFollowAdmin.type = 'button';
      btnFollowAdmin.addEventListener('click', async () => {
        modal.close();
        await window.__WORKSPACE_SYNC_NOW__?.({ forceModel: true });
      });
      quickBtns.appendChild(btnFollowAdmin);
      quickRow.append(leftInfo, quickBtns);
      modal.body.appendChild(quickRow);
    }

    const uploadCard = el('div', 'model-picker-upload');
    const uHead = el('div');
    const syncWrap = el('label', 'model-sync-check');
    const chkSyncAll = document.createElement('input');
    chkSyncAll.type = 'checkbox';
    chkSyncAll.checked = isAdminOrEditor;
    syncWrap.append(chkSyncAll, el('span', '', 'Đồng bộ file này làm mô hình chung cho Admin & tất cả TK con'));
    uHead.append(
      el('strong', '', '📂 Nhập & Lưu thêm file .ifc vào máy chủ'),
      el('p', 'hint', 'File sẽ được lưu vĩnh viễn vào Thư viện máy chủ để lần sau đăng nhập mở lại ngay.'),
      syncWrap
    );

    const pickLabel = el('label', 'btn-primary model-pick-file-btn', '📂 Chọn & Lưu file .ifc…');
    const pickInput = document.createElement('input');
    pickInput.type = 'file';
    pickInput.accept = '.ifc';
    pickInput.hidden = true;
    pickLabel.appendChild(pickInput);

    pickInput.addEventListener('change', async (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = '';
      if (!file) return;
      const syncTeam = chkSyncAll.checked;
      modal.close();
      try {
        window.__WORKSPACE_SET_OVERRIDE__?.(!syncTeam);
        st?.setStatus?.(`Đang mở và lưu ${file.name} lên máy chủ…`);
        await st?.loadIfcFile?.(file, {
          uploadCopy: true,
          saveSchedule: syncTeam,
        });
        if (st?.state?.uploadedName && st?.state?.model) {
          if (syncTeam) {
            await window.__WORKSPACE_PUBLISH__?.({
              action: 'model',
              model: {
                fileName: st.state.model.fileName,
                uploadedName: st.state.uploadedName,
                size: st.state.modelBytes?.length || 0,
              },
              schedule: st.state.schedule || null,
              scheduleSource: st.state.scheduleSource || '',
            });
            st.setStatus?.(`Đã lưu & đồng bộ "${file.name}" cho toàn bộ Admin và tài khoản con.`);
          } else {
            st.setStatus?.(`Đã lưu "${file.name}" vào thư viện máy chủ và đang mở trên màn hình của bạn.`);
          }
        }
      } catch (err) {
        st?.setStatus?.(`Lỗi mở file IFC: ${err.message}`, true);
      }
    });

    uploadCard.append(uHead, pickLabel);
    modal.body.appendChild(uploadCard);

    const srvTitle = el('h4', '', '☁️ Dự án .IFC đã lưu trên Máy chủ');
    srvTitle.style.margin = '14px 0 8px';
    const listWrap = el('div', 'model-picker-list');
    listWrap.appendChild(el('p', 'preview-loading', 'Đang tải danh sách dự án trên máy chủ…'));
    modal.body.append(srvTitle, listWrap);

    const btnClose = el('button', '', 'Đóng');
    btnClose.type = 'button';
    btnClose.addEventListener('click', modal.close);
    modal.foot.append(el('span', 'hint', `Đang mở: ${st?.state?.model?.fileName || 'Chưa có mô hình'}`), btnClose);

    async function loadSavedModel(m, syncTeam) {
      modal.close();
      try {
        window.__WORKSPACE_SET_OVERRIDE__?.(!syncTeam && !m.isActiveWorkspace);
        st?.setStatus?.(`Đang tải dự án ${m.fileName} từ máy chủ…`);
        let savedSched = null;
        let savedSrc = '';
        let savedSchedB = null;
        let savedSrcB = '';
        let recLoaded = false;

        try {
          const sr = await fetch(`/api/models/${encodeURIComponent(m.name)}/state`);
          const sj = await sr.json();
          if (sr.ok && sj?.state?.schedule?.tasks?.length) {
            savedSched = sj.state.schedule;
            savedSrc = sj.state.scheduleSource || '';
            savedSchedB = sj.state.scheduleB || null;
            savedSrcB = sj.state.scheduleBSource || '';
          }
        } catch {}

        if (m.isActiveWorkspace) {
          try {
            const wr = await fetch('/api/workspace/active');
            const wj = await wr.json();
            if (wr.ok && wj?.workspace?.schedule?.tasks?.length) {
              savedSched = wj.workspace.schedule;
              savedSrc = wj.workspace.scheduleSource || savedSrc;
              savedSchedB = wj.workspace.scheduleB || savedSchedB;
              savedSrcB = wj.workspace.scheduleBSource || savedSrcB;
            }
          } catch {}
        }

        if (!savedSched && m.shareId) {
          const r = await fetch(`/api/share/${encodeURIComponent(m.shareId)}`);
          const rec = await r.json();
          if (r.ok && rec.ok && rec.payload) {
            await window.__WORKSPACE_RUN_SILENT__?.(() => st?.loadSessionPayload?.(rec.payload, 'Chuyển dự án'));
            recLoaded = true;
          }
        }
        if (!recLoaded) {
          const r = await fetch(`/api/model/${encodeURIComponent(m.name)}`);
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const blob = await r.blob();
          const file = new File([blob], m.fileName.replace(/ \(Công trình mẫu\)$/, ''));
          await window.__WORKSPACE_RUN_SILENT__?.(async () => {
            await st?.loadIfcFile?.(file, {
              uploadCopy: false,
              uploadedName: m.name,
              saveSchedule: false,
              skipAutoSchedule: Boolean(savedSched),
            });
            if (savedSched) {
              st.applySchedule?.(savedSched, savedSrc || `Nguồn: đã lưu · ${savedSched.tasks.length} công tác`);
            }
            if (savedSchedB) {
              st.state.scheduleB = savedSchedB;
              st.state.scheduleBSource = savedSrcB;
            }
          });
        }
        if (syncTeam && st?.state?.model) {
          await window.__WORKSPACE_PUBLISH__?.({
            action: 'model',
            model: { fileName: st.state.model.fileName, uploadedName: m.name, size: m.size || 0 },
            schedule: st.state.schedule || null,
            scheduleSource: st.state.scheduleSource || '',
            scheduleB: st.state.scheduleB || null,
            scheduleBSource: st.state.scheduleBSource || '',
          });
          st.setStatus?.(`Đã chuyển & đồng bộ "${m.fileName}" cho Admin và mọi tài khoản con.`);
        } else {
          st?.setStatus?.(`Đang mở "${m.fileName}" (đã lưu trên máy chủ).`);
        }
      } catch (err) {
        st?.setStatus?.(`Không mở được dự án: ${err.message}`, true);
      }
    }

    try {
      const resp = await fetch('/api/models');
      const data = await resp.json();
      listWrap.replaceChildren();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      if (!data.models?.length) {
        listWrap.appendChild(el('p', 'hint', 'Chưa có file .ifc nào trên máy chủ.'));
        return;
      }
      const curUploaded = st?.state?.uploadedName || '';
      const curName = st?.state?.model?.fileName || '';
      for (const m of data.models) {
        const row = el('div', 'model-picker-item');
        const info = el('div', 'model-picker-info');
        const isCurrent = (curUploaded && curUploaded === m.name) || (!curUploaded && curName === m.name);
        const titleLine = el('strong', '', `${m.fileName}${isCurrent ? ' (Đang xem)' : ''}`);
        if (m.isActiveWorkspace) {
          titleLine.appendChild(el('span', 'model-badge-active', 'Đang đồng bộ nhóm'));
        }
        info.append(
          titleLine,
          el(
            'small',
            '',
            `${(m.size / 1048576).toFixed(2)} MB · ${fmtDateTimeVi(m.mtime)}${m.hasSavedSchedule ? ' · Có sẵn tiến độ' : ''}`
          )
        );
        const actWrap = el('div', 'model-picker-actions');
        const btnOpen = el('button', isCurrent ? '' : 'btn-primary', isCurrent ? 'Mở lại' : 'Mở xem');
        btnOpen.type = 'button';
        btnOpen.addEventListener('click', () => loadSavedModel(m, false));
        const btnSyncAll = el('button', 'btn-accent', 'Đồng bộ nhóm');
        btnSyncAll.type = 'button';
        btnSyncAll.title = 'Áp dụng file IFC này cho Admin và tất cả tài khoản con';
        btnSyncAll.addEventListener('click', () => loadSavedModel(m, true));
        actWrap.append(btnOpen, btnSyncAll);
        row.append(info, actWrap);
        listWrap.appendChild(row);
      }
    } catch (err) {
      listWrap.replaceChildren(el('p', 'preview-error', `Lỗi tải danh sách: ${err.message}`));
    }
  }

  openModelPickerFn = openPicker;
  return openPicker;
}

async function initFieldMode() {
  if (!isFieldMode()) return;
  document.body.classList.add('field-mode');
  const st = studio();
  const layout = document.querySelector('.layout');
  if (window.innerWidth > 900) {
    layout?.classList.add('left-collapsed');
    const expandBtn = document.getElementById('btn-expand-left');
    if (expandBtn) expandBtn.hidden = false;
  }

  const workspace = document.querySelector('.main-workspace');
  const bar = el('div', 'field-bar');
  const txt = el('div', 'field-bar-text');
  const userBadge = el('strong', '', '📍 Chế độ Kỹ sư Hiện trường');
  const dateSpan = el('span', '', ` · Hôm nay ${fmtViDate(todayLocalIso())}`);
  txt.append(userBadge, dateSpan);

  const quickBtns = el('div', 'field-bar-actions');
  const btnStart0 = el('button', '', 'Đầu kỳ (0%)');
  btnStart0.type = 'button';
  btnStart0.addEventListener('click', () => studio()?.setSimDay?.(0));

  const btnToday = el('button', 'btn-primary', 'Hôm nay');
  btnToday.type = 'button';
  btnToday.addEventListener('click', jumpSimToToday);

  const btnDone100 = el('button', 'btn-accent', '100%');
  btnDone100.type = 'button';
  btnDone100.title = 'Xem công trình hoàn thành 100%';
  btnDone100.addEventListener('click', () => {
    const maxD = Number(document.getElementById('sim-date')?.max) || 0;
    studio()?.setSimDay?.(maxD);
  });

  const btnSwitchIfc = el('button', 'btn-switch-ifc-field', '📁 Đổi IFC');
  btnSwitchIfc.type = 'button';
  btnSwitchIfc.title = 'Mở hoặc chuyển sang file .ifc khác ngay trên điện thoại';
  btnSwitchIfc.addEventListener('click', () => {
    ensureModelPickerModal()();
  });

  const btnLogout = el('button', 'method-remove', 'Đăng xuất');
  btnLogout.type = 'button';
  btnLogout.hidden = true;
  btnLogout.addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    try {
      localStorage.removeItem('ifc_auth_token');
    } catch {}
    location.reload();
  });

  if (/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname)) {
    const btnBackAdmin = el('button', '', '↩ Về Quản trị (Mở IFC khác)');
    btnBackAdmin.type = 'button';
    btnBackAdmin.title = 'Thoát chế độ xem hiện trường để quay về giao diện Quản trị và nhập file .ifc khác';
    btnBackAdmin.addEventListener('click', () => {
      location.href = '/';
    });
    quickBtns.appendChild(btnBackAdmin);
  }
  quickBtns.append(btnStart0, btnToday, btnDone100, btnSwitchIfc, btnLogout);
  bar.append(txt, quickBtns);
  workspace?.prepend(bar);

  let serverIsCloud = false;
  function applyFieldUser(user) {
    if (!user) return;
    document.body.dataset.fieldRole = user.role || 'viewer';
    userBadge.textContent = `👷 ${user.fullName || user.username}`;
    btnLogout.hidden = user.username === 'khach';
    if (serverIsCloud && user.role === 'editor') {
      mountUserAdmin(true);
    }
  }

  async function loadSharedProject() {
    const shareId = new URLSearchParams(location.search).get('share');
    const endpoint = shareId ? `/api/share/${encodeURIComponent(shareId)}` : '/api/share/latest';
    try {
      st?.setStatus?.('Đang tải mô hình 3D & tiến độ về điện thoại…');
      const resp = await fetch(endpoint);
      const rec = await resp.json();
      if (resp.status === 401 || rec?.needLogin) {
        showFieldLoginOverlay((u) => {
          applyFieldUser(u);
          loadSharedProject();
        });
        return;
      }
      if (!resp.ok || !rec.ok) throw new Error(rec.error || `HTTP ${resp.status}`);
      if (rec.empty || !rec.payload) {
        st?.setStatus?.('Chưa có dự án nào trên máy chủ. Bấm "📁 Đổi IFC" để chọn hoặc tải file .ifc lên.');
        return;
      }
      document.title = `${rec.title} · Hiện trường`;
      const ok = await window.__WORKSPACE_RUN_SILENT__?.(() => st.loadSessionPayload(rec.payload, 'Mở đồng bộ nhóm'));
      if (rec.workspaceVersion) window.__WORKSPACE_ACK_VERSION__?.(rec.workspaceVersion);
      if (ok !== false) {
        await window.__WORKSPACE_SYNC_NOW__?.({ forceModel: false, silent: true });
        if (!st?.state?.schedule && st?.state?.model) {
          await fetch('/api/schedule/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ elements: st.getPayload?.().elements || [], options: { save: false } }),
          })
            .then((r) => r.json())
            .then((sched) => {
              if (sched?.tasks?.length) st.applySchedule?.(sched, `Nguồn: tự động · ${sched.tasks.length} công tác`);
            })
            .catch(() => {});
        }
        jumpSimToToday();
        const curSim = Number(st.state.simDay) || 0;
        const unbuiltSel = document.getElementById('unbuilt-mode');
        if (curSim <= 1 && unbuiltSel && unbuiltSel.value === 'hide') {
          unbuiltSel.value = 'ghost';
          unbuiltSel.dispatchEvent(new Event('change'));
        }
        st.setStatus?.(`Đã mở ${rec.title} · Chạm cấu kiện để xem thông số, hoặc bấm "📁 Đổi IFC" để chuyển file.`);
      }
    } catch (err) {
      st?.setStatus?.(`Không mở được dự án chia sẻ: ${err.message}`, true);
    }
  }

  // Kiểm tra trạng thái đăng nhập trước khi tải mô hình
  try {
    const meResp = await fetch('/api/auth/me');
    const me = await meResp.json();
    serverIsCloud = Boolean(me?.isCloud);
    if (me?.needLogin) {
      st?.setStatus?.('Vui lòng đăng nhập tài khoản kỹ sư để xem mô hình dự án.');
      showFieldLoginOverlay((u) => {
        applyFieldUser(u);
        loadSharedProject();
      });
      return;
    }
    if (me?.user) applyFieldUser(me.user);
  } catch {}

  await loadSharedProject();
}

function mountMobileExperience() {
  if (document.getElementById('mobile-tab-bar')) return;

  // Thanh thông tin nhanh khi chạm vào cấu kiện 3D trên màn hình điện thoại
  const card4d = document.querySelector('.card-4d');
  const selPill = el('div', 'mobile-sel-pill');
  selPill.id = 'mobile-sel-pill';
  selPill.hidden = true;
  const selTxt = el('span', 'mobile-sel-text', '');
  const selBtn = el('button', 'btn-primary', 'Xem chi tiết');
  selBtn.type = 'button';
  selPill.append(selTxt, selBtn);
  if (card4d) card4d.prepend(selPill);

  const tabBar = el('nav', 'mobile-tab-bar');
  tabBar.id = 'mobile-tab-bar';
  tabBar.setAttribute('aria-label', 'Điều hướng di động');

  const tabs = [
    { key: '3d', label: '🏗️ 3D & 4D' },
    { key: 'gantt', label: '📊 Gantt' },
    { key: '5d', label: '💰 Dự toán' },
    { key: 'info', label: '🔍 Chi tiết' },
  ];

  function setMobileTab(key) {
    document.body.dataset.mtab = key;
    for (const b of tabBar.querySelectorAll('button')) {
      b.classList.toggle('active', b.dataset.mtab === key);
    }
    if (key === '3d') {
      requestAnimationFrame(() => {
        const st = studio();
        st?.viewerA.resize?.();
        if (st?.state?.compareOpen) st?.viewerB.resize?.();
      });
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  for (const t of tabs) {
    const b = el('button', t.key === '3d' ? 'active' : '', t.label);
    b.type = 'button';
    b.dataset.mtab = t.key;
    b.addEventListener('click', () => setMobileTab(t.key));
    tabBar.appendChild(b);
  }

  document.body.dataset.mtab = '3d';
  document.body.appendChild(tabBar);

  selBtn.addEventListener('click', () => {
    setMobileTab('info');
    setTimeout(() => {
      document.querySelector('.card-props')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  });

  // Lắng nghe khi người dùng chạm chọn cấu kiện trên 3D để hiện tóm tắt nhanh trên điện thoại
  const propsDiv = document.getElementById('properties');
  if (propsDiv) {
    const obs = new MutationObserver(() => {
      const st = studio();
      const id = st?.state?.selectedID;
      if (id == null || !st?.state?.model) {
        selPill.hidden = true;
        return;
      }
      const item = st.state.model.elements.find((x) => x.expressID === id);
      if (!item) {
        selPill.hidden = true;
        return;
      }
      const volTxt = Number(item.volume) > 0 ? ` · ${decFmt.format(item.volume)} m³` : '';
      selTxt.textContent = `📌 ${item.name || item.ifcType}${item.storey ? ` (${item.storey})` : ''}${volTxt}`;
      selPill.hidden = false;
    });
    obs.observe(propsDiv, { childList: true });
  }
}

function mountModelSwitcher() {
  const actions = document.querySelector('.topbar-actions');
  const fileLabel = actions?.querySelector('.file-label:not(.file-label-session)');
  if (!actions || !fileLabel || document.getElementById('btn-close-model')) return;

  const labelSpan = fileLabel.querySelector('span');
  const btnLib = el('button', 'btn-models-library', '☁️ Thư viện IFC');
  btnLib.type = 'button';
  btnLib.id = 'btn-open-model-library';
  btnLib.title = 'Lưu file IFC đã nhập, mở thêm file IFC khác hoặc đồng bộ giữa Admin & tài khoản con';
  btnLib.addEventListener('click', () => ensureModelPickerModal()());

  const btnClose = el('button', 'btn-close-model', '✕ Đóng IFC');
  btnClose.type = 'button';
  btnClose.id = 'btn-close-model';
  btnClose.hidden = true;
  btnClose.title = 'Thoát khỏi mô hình IFC hiện tại để nhập file .ifc khác';

  fileLabel.insertAdjacentElement('afterend', btnLib);
  btnLib.insertAdjacentElement('afterend', btnClose);

  function syncModelControls() {
    const st = studio();
    const model = st?.state?.model;
    const hasAny = Boolean(model || st?.state?.schedule || st?.state?.pendingSession);
    if (hasAny) {
      btnClose.hidden = false;
      btnClose.title = `Đóng "${model?.fileName || 'dự án hiện tại'}" để làm trống hoặc mở file .ifc khác`;
      if (labelSpan) labelSpan.textContent = '📂 Mở & Lưu IFC';
    } else {
      btnClose.hidden = true;
      if (labelSpan) labelSpan.textContent = 'Mở file .ifc';
    }
  }

  btnClose.addEventListener('click', async () => {
    const st = studio();
    if (!st?.state?.model && !st?.state?.schedule && !st?.state?.pendingSession) return;
    await st.closeModel?.({ clearStored: true });
    syncModelControls();
  });

  window.addEventListener('ifc-studio-model', syncModelControls);
  window.addEventListener('ifc-studio-schedule', syncModelControls);
  syncModelControls();
}

// ============================================================================
// 7. ĐỒNG BỘ MÔ HÌNH & TIẾN ĐỘ CHUNG (ADMIN <-> TÀI KHOẢN CON)
// ============================================================================
function mountWorkspaceSync() {
  let lastSyncedVersion = 0;
  let suppressPush = false;
  let localOverride = false;
  let syncInFlight = false;
  let pendingSync = false;
  let pendingForceModel = false;
  let initialized = false;

  function scheduleSig(sched, src) {
    if (!sched?.tasks?.length) return '';
    return `${src || ''}|${sched.projectStart || ''}|${sched.projectEnd || ''}|${sched.tasks.map((t) => `${t.id}:${t.name}:${t.start}:${t.end}:${t.elementIDs?.length || 0}`).join(',')}`;
  }

  window.__WORKSPACE_ACK_VERSION__ = (v) => {
    const num = Number(v) || 0;
    if (num > lastSyncedVersion) lastSyncedVersion = num;
  };
  window.__WORKSPACE_SET_OVERRIDE__ = (flag) => {
    localOverride = Boolean(flag);
  };
  window.__WORKSPACE_RUN_SILENT__ = async (fn) => {
    suppressPush = true;
    try {
      return await fn();
    } finally {
      suppressPush = false;
    }
  };

  async function refreshDailyReports() {
    try {
      const r = await fetch('/api/daily-reports');
      const d = await r.json();
      if (r.ok && d.ok) {
        cachedDailyReports = { version: d.version || 1, byDate: d.byDate || {} };
        window.dispatchEvent(new CustomEvent('ifc-studio-daily'));
      }
    } catch {}
  }

  async function publishWorkspace(patch = {}) {
    if (suppressPush) return null;
    try {
      const r = await fetch('/api/workspace/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const d = await r.json();
      if (r.ok && d.ok && d.workspace?.version) {
        lastSyncedVersion = Math.max(lastSyncedVersion, Number(d.workspace.version) || 0);
        return d.workspace;
      }
    } catch {}
    return null;
  }
  window.__WORKSPACE_PUBLISH__ = publishWorkspace;

  async function applyServerWorkspace({ forceModel = false, silent = false } = {}) {
    if (syncInFlight) {
      pendingSync = true;
      if (forceModel) pendingForceModel = true;
      return;
    }
    syncInFlight = true;
    try {
      const st = studio();
      const resp = await fetch('/api/workspace/active');
      const data = await resp.json();
      if (!resp.ok || !data.ok) return;
      if (data.dailyReports) {
        cachedDailyReports = data.dailyReports;
        window.dispatchEvent(new CustomEvent('ifc-studio-daily'));
      }
      const ws = data.workspace;
      if (!ws) return;
      lastSyncedVersion = Math.max(lastSyncedVersion, Number(ws.version) || 0);
      if (!st) return;

      const curUp = st.state?.uploadedName || '';
      const srvUp = ws.model?.uploadedName || '';
      const modelChanged = Boolean(srvUp && srvUp !== curUp && (!localOverride || forceModel));

      if (modelChanged) {
        localOverride = false;
        suppressPush = true;
        try {
          const rModel = await fetch(`/api/model/${encodeURIComponent(srvUp)}`);
          if (rModel.ok) {
            const blob = await rModel.blob();
            const file = new File([blob], ws.model.fileName || srvUp);
            await st.loadIfcFile?.(file, {
              uploadCopy: false,
              uploadedName: srvUp,
              saveSchedule: false,
              skipAutoSchedule: Boolean(ws.schedule?.tasks?.length),
            });
            if (ws.schedule?.tasks?.length) {
              st.applySchedule?.(ws.schedule, ws.scheduleSource || `Đồng bộ từ ${ws.updatedBy}`);
            }
            if (ws.scheduleB?.tasks?.length) {
              st.state.scheduleB = ws.scheduleB;
              st.state.scheduleBSource = ws.scheduleBSource || '';
            }
            if (!silent) {
              st.setStatus?.(`🔄 Đã đồng bộ mô hình "${ws.model.fileName}" (${ws.updatedBy}).`);
            }
          }
        } finally {
          suppressPush = false;
        }
        return;
      }

      const sameModel = !srvUp || !curUp || srvUp === curUp;
      const ganttModalOpen = document.getElementById('gantt-editor-modal')?.hidden === false;
      if (sameModel && ws.schedule?.tasks?.length && !ganttModalOpen) {
        const srvSrc = ws.scheduleSource || `Đồng bộ từ ${ws.updatedBy}`;
        const localSig = scheduleSig(st.state?.schedule, st.state?.scheduleSource);
        const srvSig = scheduleSig(ws.schedule, srvSrc);
        if (localSig !== srvSig) {
          suppressPush = true;
          try {
            st.applySchedule?.(ws.schedule, srvSrc);
            if (ws.scheduleB !== undefined) {
              st.state.scheduleB = ws.scheduleB;
              st.state.scheduleBSource = ws.scheduleBSource || '';
            }
            if (!silent) {
              st.setStatus?.(`🔄 Đã đồng bộ nguồn tiến độ (${ws.schedule.tasks.length} công tác) từ ${ws.updatedBy}.`);
            }
          } finally {
            suppressPush = false;
          }
        }
      }
    } catch {
    } finally {
      syncInFlight = false;
      if (pendingSync) {
        const nextForce = pendingForceModel;
        pendingSync = false;
        pendingForceModel = false;
        applyServerWorkspace({ forceModel: nextForce, silent: false });
      }
    }
  }
  window.__WORKSPACE_SYNC_NOW__ = applyServerWorkspace;

  window.addEventListener('ifc-studio-model', async () => {
    if (suppressPush || localOverride) return;
    const st = studio();
    if (!st?.state?.model || !st?.state?.uploadedName) return;
    await publishWorkspace({
      action: 'model',
      model: {
        fileName: st.state.model.fileName,
        uploadedName: st.state.uploadedName,
        size: st.state.modelBytes?.length || 0,
      },
      schedule: st.state.schedule || null,
      scheduleSource: st.state.scheduleSource || '',
    });
  });

  window.addEventListener('ifc-studio-schedule', async (ev) => {
    if (suppressPush || localOverride) return;
    const st = studio();
    const sched = st?.state?.schedule || ev?.detail;
    if (!sched?.tasks?.length) return;
    await publishWorkspace({
      action: 'schedule',
      ...(st?.state?.uploadedName && st?.state?.model
        ? {
            model: {
              fileName: st.state.model.fileName,
              uploadedName: st.state.uploadedName,
              size: st.state.modelBytes?.length || 0,
            },
          }
        : {}),
      schedule: sched,
      scheduleSource: st?.state?.scheduleSource || '',
      scheduleB: st?.state?.scheduleB || null,
      scheduleBSource: st?.state?.scheduleBSource || '',
      compareOpen: Boolean(st?.state?.compareOpen),
    });
  });

  window.addEventListener('ifc-studio-workspace-push', async (ev) => {
    const st = studio();
    if (!st?.state?.schedule) return;
    await publishWorkspace({
      action: ev?.detail?.action || 'schedule',
      schedule: st.state.schedule,
      scheduleSource: st.state.scheduleSource || '',
      scheduleB: st.state.scheduleB || null,
      scheduleBSource: st.state.scheduleBSource || '',
      compareOpen: Boolean(st.state?.compareOpen),
    });
  });

  setTimeout(async () => {
    await refreshDailyReports();
    try {
      const vr = await fetch('/api/workspace/version');
      const vData = await vr.json();
      if (vr.ok && vData.ok) {
        const st = studio();
        if (!isFieldMode() && (!vData.version || !vData.uploadedName) && st?.state?.model && st?.state?.uploadedName) {
          await publishWorkspace({
            action: 'model',
            model: {
              fileName: st.state.model.fileName,
              uploadedName: st.state.uploadedName,
              size: st.state.modelBytes?.length || 0,
            },
            schedule: st.state.schedule || null,
            scheduleSource: st.state.scheduleSource || '',
          });
        } else if (vData.version > 0) {
          lastSyncedVersion = Math.max(lastSyncedVersion, Number(vData.version) || 0);
          if (st?.state?.model) {
            await applyServerWorkspace({ forceModel: false, silent: true });
          }
        }
      }
    } catch {}
    initialized = true;
  }, 1600);

  setInterval(async () => {
    if (!initialized || document.hidden) return;
    try {
      const vr = await fetch('/api/workspace/version');
      if (!vr.ok) return;
      const vData = await vr.json();
      if (!vData?.ok) return;
      const srvVer = Number(vData.version) || 0;
      if (srvVer > lastSyncedVersion) {
        await applyServerWorkspace({ forceModel: vData.action === 'model', silent: false });
      }
    } catch {}
  }, 4000);
}

// ============================================================================
// 8. BÁO CÁO TIẾN ĐỘ THỰC TẾ THEO NGÀY SO VỚI BIỂU ĐỒ GANTT (MẪU ZALO HIỆN TRƯỜNG)
// ============================================================================
function computeCriticalTaskIds(tasks, sched) {
  const crit = new Set();
  if (!tasks?.length) return crit;
  const byId = new Map();
  const adj = new Map();
  let hasDeps = false;
  let maxEnd = sched?.projectEnd || '';
  for (const t of tasks) {
    const tid = String(t.id || t.name);
    byId.set(tid, t);
    adj.set(tid, []);
    if (t.end && (!maxEnd || t.end > maxEnd)) maxEnd = t.end;
    if (t.isCritical === true || t.critical === true || Number(t.totalFloat) === 0 || Number(t.totalSlack) === 0) {
      crit.add(tid);
    }
  }
  for (const t of tasks) {
    const tid = String(t.id || t.name);
    const deps = t.predecessors || t.dependsOn || t.predIds || [];
    if (Array.isArray(deps) && deps.length > 0) {
      hasDeps = true;
      for (const d of deps) {
        const pid = String(typeof d === 'object' ? d.id ?? d.taskId ?? '' : d).trim();
        if (pid && adj.has(pid)) adj.get(pid).push(tid);
      }
    }
  }
  if (hasDeps) {
    const ls = new Map();
    const sortedDesc = [...tasks].sort((a, b) => String(b.end || '').localeCompare(String(a.end || '')));
    for (const t of sortedDesc) {
      const tid = String(t.id || t.name);
      const succs = adj.get(tid) || [];
      let finish = maxEnd || t.end;
      if (succs.length > 0) {
        for (const sid of succs) {
          const sStart = ls.get(sid) || byId.get(sid)?.start;
          if (sStart) {
            const cand = addCalendarDays(sStart, -1);
            if (!finish || cand < finish) finish = cand;
          }
        }
      }
      const dur = Math.max(1, daysBetweenIso(t.start, t.end) + 1);
      ls.set(tid, addCalendarDays(finish, -(dur - 1)));
      if (t.end && finish && daysBetweenIso(t.end, finish) <= 1) crit.add(tid);
    }
  } else if (crit.size === 0) {
    for (const t of tasks) {
      const tid = String(t.id || t.name);
      if (t.end && maxEnd && daysBetweenIso(t.end, maxEnd) <= 1) crit.add(tid);
    }
  }
  return crit;
}

function suggestAreaFromTasks(tasks, dateIso) {
  const active = tasks.filter((t) => dateIso >= t.start && dateIso <= t.end);
  const src = active.length ? active : tasks;
  const storeys = [...new Set(src.map((t) => String(t.storey || '').trim()).filter((s) => s && !/^toàn|all|general/i.test(s)))];
  if (storeys.length > 0) return storeys.slice(0, 3).join(', ');
  return 'Toàn công trình';
}

function suggestTomorrowPlan(tasks, dateIso, criticalIds) {
  const tmr = addCalendarDays(dateIso, 1);
  const activeTmr = tasks.filter((t) => tmr >= t.start && tmr <= t.end);
  const src = activeTmr.length
    ? activeTmr
    : tasks.filter((t) => t.start > dateIso).sort((a, b) => String(a.start).localeCompare(String(b.start)));
  const prioritized = [...src]
    .sort((a, b) => {
      const ca = criticalIds.has(String(a.id || a.name)) ? 0 : 1;
      const cb = criticalIds.has(String(b.id || b.name)) ? 0 : 1;
      if (ca !== cb) return ca - cb;
      if (a.end === tmr && b.end !== tmr) return -1;
      if (b.end === tmr && a.end !== tmr) return 1;
      return String(a.start || '').localeCompare(String(b.start || ''));
    })
    .slice(0, 4);
  if (!prioritized.length) {
    return '- Theo dõi hoàn thiện các hạng mục còn lại theo tiến độ Gantt';
  }
  return prioritized
    .map((t, idx) => {
      const tid = String(t.id || t.name);
      const loc = t.storey && !String(t.name || '').includes(t.storey) ? ` (${t.storey})` : '';
      const isCrit = criticalIds.has(tid);
      if (t.end === tmr || isCrit || idx === 0) {
        return `- ${t.name}${loc} - Bắt buộc xong/bám sát để giữ mốc Gantt (${fmtShortDate(t.end)})`;
      }
      if (/bê tông|đổ|nghiệm thu|cốt thép|ván khuôn/i.test(String(t.name || ''))) {
        return `- ${t.name}${loc} - Nghiệm thu/triển khai theo lịch lúc [Xh]`;
      }
      return `- ${t.name}${loc}`;
    })
    .join('\n');
}

function mountDailyProgressReport() {
  const modal = createModalShell(
    'daily-report-modal',
    'Báo cáo Tiến độ Thực tế theo Ngày so với Biểu đồ Gantt (Mẫu Zalo)',
    'Số liệu Kế hoạch Gantt (KH %, Đường găng, Nhân công KH, Kế hoạch ngày mai) được web app tự điền. Kỹ sư hiện trường nhập phần Thực tế để đồng bộ nhóm & copy gửi Zalo.'
  );

  let selectedDate = todayLocalIso();
  let currentAuthUser = '';

  function planPctAtDate(task, dateIso) {
    if (!dateIso || dateIso < task.start) return 0;
    if (dateIso > task.end) return 100;
    const tot = Math.max(1, workdaysCount(task.start, task.end));
    const elp = workdaysCount(task.start, dateIso);
    return Math.round(Math.min(100, (elp / tot) * 100) * 10) / 10;
  }

  function buildComparisonChartSvg(sched, dateIso, currentDraftMap) {
    const tasks = sched?.tasks || [];
    const start = sched.projectStart || tasks[0]?.start || dateIso;
    const end = sched.projectEnd || tasks[tasks.length - 1]?.end || start;
    const span = Math.max(1, daysBetweenIso(start, end) + 1);
    const totalWeight = tasks.reduce((s, t) => s + Math.max(1, Number(t.durationDays) || workdaysCount(t.start, t.end)), 0) || 1;

    const W = 760;
    const H = 165;
    const padL = 38;
    const padR = 16;
    const padT = 14;
    const padB = 24;
    const cw = W - padL - padR;
    const ch = H - padT - padB;
    const xOf = (dOff) => padL + (Math.max(0, Math.min(span, dOff)) / span) * cw;
    const yOf = (pct) => padT + (1 - Math.max(0, Math.min(100, pct)) / 100) * ch;

    const samples = Math.min(40, Math.max(8, span));
    const planPts = [];
    for (let i = 0; i <= samples; i += 1) {
      const off = Math.round((i / samples) * span);
      const dIso = addCalendarDays(start, Math.max(0, off - 1));
      const pSum = tasks.reduce((s, t) => {
        const w = Math.max(1, Number(t.durationDays) || workdaysCount(t.start, t.end));
        return s + w * (off === 0 ? 0 : planPctAtDate(t, dIso));
      }, 0);
      planPts.push(`${xOf(off).toFixed(1)},${yOf(pSum / totalWeight).toFixed(1)}`);
    }

    const reportDates = Object.keys(cachedDailyReports?.byDate || {}).sort();
    const actMap = new Map();
    for (const dIso of reportDates) {
      if (dIso < start || dIso > end) continue;
      const aSum = tasks.reduce((s, t) => {
        const w = Math.max(1, Number(t.durationDays) || workdaysCount(t.start, t.end));
        const rec = resolveActualTaskEntry(t, dIso, cachedDailyReports);
        return s + w * (rec ? Number(rec.actualPct) || 0 : 0);
      }, 0);
      actMap.set(dIso, aSum / totalWeight);
    }
    if (dateIso >= start && dateIso <= end) {
      const curSum = tasks.reduce((s, t) => {
        const w = Math.max(1, Number(t.durationDays) || workdaysCount(t.start, t.end));
        const tid = String(t.id || t.name);
        return s + w * (Number(currentDraftMap.get(tid)?.actualPct) || 0);
      }, 0);
      actMap.set(dateIso, curSum / totalWeight);
    }
    const actEntries = [...actMap.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const actPts = actEntries.map(([dIso, pct]) => {
      const off = Math.max(0, Math.min(span, daysBetweenIso(start, dIso) + 1));
      return { x: xOf(off), y: yOf(pct), dIso, pct };
    });

    const curOff = Math.max(0, Math.min(span, daysBetweenIso(start, dateIso) + 1));
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.style.width = '100%';
    svg.style.height = '165px';
    svg.style.display = 'block';

    for (const gp of [0, 25, 50, 75, 100]) {
      const y = yOf(gp);
      const ln = document.createElementNS(ns, 'line');
      ln.setAttribute('x1', String(padL));
      ln.setAttribute('x2', String(W - padR));
      ln.setAttribute('y1', y.toFixed(1));
      ln.setAttribute('y2', y.toFixed(1));
      ln.setAttribute('stroke', '#e2e8f0');
      ln.setAttribute('stroke-width', '1');
      svg.appendChild(ln);

      const tx = document.createElementNS(ns, 'text');
      tx.setAttribute('x', '4');
      tx.setAttribute('y', (y + 3).toFixed(1));
      tx.setAttribute('font-size', '10');
      tx.setAttribute('fill', '#64748b');
      tx.textContent = `${gp}%`;
      svg.appendChild(tx);
    }

    const planPoly = document.createElementNS(ns, 'polyline');
    planPoly.setAttribute('fill', 'none');
    planPoly.setAttribute('stroke', '#2563eb');
    planPoly.setAttribute('stroke-width', '2.2');
    planPoly.setAttribute('stroke-dasharray', '6 4');
    planPoly.setAttribute('points', planPts.join(' '));
    svg.appendChild(planPoly);

    if (actPts.length > 0) {
      if (actPts.length > 1) {
        const actPoly = document.createElementNS(ns, 'polyline');
        actPoly.setAttribute('fill', 'none');
        actPoly.setAttribute('stroke', '#10b981');
        actPoly.setAttribute('stroke-width', '2.8');
        actPoly.setAttribute('points', actPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
        svg.appendChild(actPoly);
      }
      for (const p of actPts) {
        const c = document.createElementNS(ns, 'circle');
        c.setAttribute('cx', p.x.toFixed(1));
        c.setAttribute('cy', p.y.toFixed(1));
        c.setAttribute('r', p.dIso === dateIso ? '5' : '3.5');
        c.setAttribute('fill', p.dIso === dateIso ? '#059669' : '#10b981');
        c.setAttribute('stroke', '#fff');
        c.setAttribute('stroke-width', '1.5');
        svg.appendChild(c);
      }
    }

    const curLine = document.createElementNS(ns, 'line');
    curLine.setAttribute('x1', xOf(curOff).toFixed(1));
    curLine.setAttribute('x2', xOf(curOff).toFixed(1));
    curLine.setAttribute('y1', String(padT));
    curLine.setAttribute('y2', String(H - padB));
    curLine.setAttribute('stroke', '#ef4444');
    curLine.setAttribute('stroke-width', '1.6');
    svg.appendChild(curLine);

    for (const [ratio, lbl] of [[0, fmtShortDate(start)], [0.5, fmtShortDate(addCalendarDays(start, Math.floor(span / 2)))], [1, fmtShortDate(end)]]) {
      const tx = document.createElementNS(ns, 'text');
      tx.setAttribute('x', (padL + ratio * cw).toFixed(1));
      tx.setAttribute('y', String(H - 6));
      tx.setAttribute('font-size', '10');
      tx.setAttribute('fill', '#475569');
      tx.setAttribute('text-anchor', ratio === 0 ? 'start' : ratio === 1 ? 'end' : 'middle');
      tx.textContent = lbl;
      svg.appendChild(tx);
    }

    return svg;
  }

  async function openDailyReportModal(initialDate = null) {
    const st = studio();
    modal.hidden = false;
    modal.body.replaceChildren(el('p', 'preview-loading', 'Đang tải dữ liệu báo cáo thực tế theo ngày…'));
    modal.foot.replaceChildren();

    const [repRes, authRes] = await Promise.allSettled([fetch('/api/daily-reports'), fetch('/api/auth/session')]);
    if (repRes.status === 'fulfilled') {
      try {
        const d = await repRes.value.json();
        if (repRes.value.ok && d.ok) cachedDailyReports = { version: d.version || 1, byDate: d.byDate || {} };
      } catch {}
    }
    if (authRes.status === 'fulfilled') {
      try {
        const a = await authRes.value.json();
        if (a?.user?.displayName || a?.user?.username) {
          currentAuthUser = a.user.displayName || a.user.username;
        }
      } catch {}
    }

    const sched = st?.state?.schedule;
    if (!sched?.tasks?.length) {
      modal.body.replaceChildren(el('p', 'preview-loading', 'Hãy mở file IFC và lập hoặc nhập tiến độ trước khi lập báo cáo ngày.'));
      return;
    }

    if (initialDate) {
      selectedDate = initialDate;
    } else if (st?.state?.range?.start) {
      const simD = Number(st.state.simDay) || 0;
      const today = todayLocalIso();
      selectedDate = simD > 0 ? addCalendarDays(st.state.range.start, simD - 1) : today >= sched.projectStart && today <= sched.projectEnd ? today : sched.projectStart;
    }

    function renderDailyBody() {
      modal.body.replaceChildren();
      modal.foot.replaceChildren();

      const tasks = sched.tasks || [];
      const criticalIds = computeCriticalTaskIds(tasks, sched);
      const daySaved = cachedDailyReports?.byDate?.[selectedDate] || null;
      const exactEntries = daySaved?.entries || {};
      const attachedPhotos = [];
      let manualTotalWorkers = daySaved?.totalActualWorkers != null && daySaved.totalActualWorkers !== '' ? Number(daySaved.totalActualWorkers) : null;

      const draftMap = new Map();
      let anyActive = false;
      for (const t of tasks) {
        if (selectedDate >= t.start && selectedDate <= t.end) {
          anyActive = true;
          break;
        }
      }

      for (let i = 0; i < tasks.length; i += 1) {
        const t = tasks[i];
        const tid = String(t.id || t.name);
        const planPct = planPctAtDate(t, selectedDate);
        const planWorkers = estimateTaskLabor(t).workers;
        const resolved = resolveActualTaskEntry(t, selectedDate, cachedDailyReports);
        const savedExact = exactEntries[tid] || null;
        const isActiveOnDate = selectedDate >= t.start && selectedDate <= t.end;
        const defaultIncluded =
          savedExact?.includeInReport != null
            ? Boolean(savedExact.includeInReport)
            : isActiveOnDate || (planPct > 0 && planPct < 100) || (resolved && resolved.actualPct > 0 && resolved.actualPct < 100) || (!anyActive && i < 3);

        draftMap.set(tid, {
          actualPct: resolved ? Number(resolved.actualPct) || 0 : 0,
          actualWorkers: resolved?.exact ? Number(resolved.actualWorkers) || 0 : isActiveOnDate ? planWorkers : 0,
          note: resolved?.exact ? resolved.note || '' : '',
          location: savedExact?.location ?? (t.storey || ''),
          riskLevel: savedExact?.riskLevel || 'auto',
          reason: savedExact?.reason ?? (resolved?.exact ? resolved.note || '' : ''),
          remedy: savedExact?.remedy || '',
          includeInReport: defaultIncluded,
          isCritical: savedExact?.isCritical != null ? Boolean(savedExact.isCritical) : criticalIds.has(tid),
          updatedBy: resolved?.updatedBy || '',
          inheritedFrom: resolved && !resolved.exact ? resolved.date : '',
          planPct,
          planWorkers: isActiveOnDate ? planWorkers : 0,
        });
      }

      const tools = el('div', 'daily-tools-bar');
      const inDate = document.createElement('input');
      inDate.type = 'date';
      inDate.value = selectedDate;
      inDate.addEventListener('change', () => {
        if (inDate.value) {
          selectedDate = inDate.value;
          renderDailyBody();
        }
      });

      const btnToday = el('button', '', '📅 Hôm nay');
      btnToday.type = 'button';
      btnToday.addEventListener('click', () => {
        selectedDate = todayLocalIso();
        renderDailyBody();
      });

      const btnMatchSim = el('button', '', '🕒 Theo thanh 4D');
      btnMatchSim.type = 'button';
      btnMatchSim.addEventListener('click', () => {
        const sd = Number(st.state.simDay) || 1;
        selectedDate = addCalendarDays(sched.projectStart, Math.max(0, sd - 1));
        renderDailyBody();
      });

      const btnPrefillPlan = el('button', '', '↺ Điền theo KH Gantt');
      btnPrefillPlan.type = 'button';
      btnPrefillPlan.title = 'Điền nhanh % thực tế bằng % kế hoạch Gantt tới ngày đang chọn để chỉnh sửa nhanh';
      btnPrefillPlan.addEventListener('click', () => {
        manualTotalWorkers = null;
        for (const t of tasks) {
          const tid = String(t.id || t.name);
          const item = draftMap.get(tid);
          if (item) {
            item.actualPct = item.planPct;
            item.actualWorkers = item.planWorkers;
          }
        }
        updateLiveMetricsAndRows();
      });

      const btnExport = el('button', 'btn-accent', '📥 Xuất Excel');
      btnExport.type = 'button';

      const metaSpan = el(
        'span',
        'hint',
        daySaved?.updatedBy ? `Đã lưu bởi: ${daySaved.updatedBy} (${fmtDateTimeVi(daySaved.updatedAt)})` : 'Chưa lưu báo cáo riêng cho ngày này'
      );
      tools.append(el('strong', '', 'Ngày báo cáo:'), inDate, btnToday, btnMatchSim, btnPrefillPlan, btnExport, metaSpan);

      // Header mẫu báo cáo Zalo (Tự điền Khu vực / KS từ Gantt & Auth, KS điền Thời tiết & Quân số TT)
      const formGrid = el('div', 'zalo-form-grid');

      const fArea = el('div', 'zalo-field');
      fArea.appendChild(el('label', '', 'Khu vực / Tầng (Gantt tự gợi ý)'));
      const inArea = document.createElement('input');
      inArea.placeholder = 'VD: Tầng 2 - Khu A';
      inArea.value = daySaved?.area || suggestAreaFromTasks(tasks, selectedDate);
      fArea.appendChild(inArea);

      const fEng = el('div', 'zalo-field');
      fEng.appendChild(el('label', '', 'Kỹ sư hiện trường (KS)'));
      const inEng = document.createElement('input');
      inEng.placeholder = 'Họ tên KS trực chỉ huy';
      inEng.value = daySaved?.engineer || currentAuthUser || (!isFieldMode() ? 'Admin / Chỉ huy trưởng' : 'Kỹ sư hiện trường');
      fEng.appendChild(inEng);

      const fWeather = el('div', 'zalo-field');
      fWeather.appendChild(el('label', '', 'Thời tiết công trường'));
      const inWeather = document.createElement('input');
      inWeather.placeholder = 'VD: Nắng / Mưa - Ngưng 2h';
      inWeather.value = daySaved?.weather || 'Nắng ráo';
      const wChips = el('div', 'zalo-chip-row');
      for (const preset of ['Nắng ráo', 'Mưa - Ngưng 2h', 'Mưa nhỏ - Làm bình thường', 'Âm u']) {
        const ch = el('button', '', preset);
        ch.type = 'button';
        ch.addEventListener('click', () => {
          inWeather.value = preset;
          refreshZaloPreview();
        });
        wChips.appendChild(ch);
      }
      fWeather.append(inWeather, wChips);

      const fWorkers = el('div', 'zalo-field');
      const workersLabel = el('label', '', 'Quân số (Thực tế TT / KH Gantt)');
      const inWorkers = document.createElement('input');
      inWorkers.type = 'number';
      inWorkers.min = '0';
      inWorkers.step = '1';
      fWorkers.append(workersLabel, inWorkers);

      formGrid.append(fArea, fEng, fWeather, fWorkers);

      const kpiWrap = el('div', 'daily-kpi-grid');
      const chartBox = el('div', 'daily-chart-box');

      const tblWrap = el('div', 'gantt-table-wrap');
      tblWrap.style.maxHeight = '38vh';
      tblWrap.style.overflow = 'auto';
      const tbl = el('table', 'rates-table');
      const thead = el('thead');
      const hr = el('tr');
      for (const h of ['Gửi BC', 'Mã', 'Công việc - Vị trí (Đường găng)', 'KH (%)', 'Thực tế (%)', 'Đánh giá / Mức độ', 'NC (TT/KH)', 'Nguyên nhân (KS điền)', 'Biện pháp bù (KS điền)']) {
        hr.appendChild(el('th', '', h));
      }
      thead.appendChild(hr);
      const tbody = el('tbody');
      tbl.append(thead, tbody);
      tblWrap.appendChild(tbl);

      // Mục 2 & 3 mẫu báo cáo Zalo
      const secGrid = el('div', 'zalo-section-grid');
      const tmrIso = addCalendarDays(selectedDate, 1);
      const tmrShort = fmtShortDate(tmrIso);

      const sec2Box = el('div', 'zalo-section-box');
      const sec2Head = el('div', 'zalo-section-head');
      const btnSuggestTmr = el('button', '', '↺ Gợi ý từ Gantt ngày mai');
      btnSuggestTmr.type = 'button';
      sec2Head.append(el('strong', '', `2. KẾ HOẠCH NGÀY MAI (${tmrShort})`), btnSuggestTmr);
      const inTomorrow = document.createElement('textarea');
      inTomorrow.rows = 4;
      inTomorrow.placeholder = '- Công việc ưu tiên 1 - Bắt buộc xong để giữ mốc Gantt\n- Công việc 2 - Nghiệm thu/Đổ bê tông lúc Xh';
      inTomorrow.value = daySaved?.tomorrowPlan?.trim() ? daySaved.tomorrowPlan : suggestTomorrowPlan(tasks, selectedDate, criticalIds);
      sec2Box.append(sec2Head, inTomorrow);

      const sec3Box = el('div', 'zalo-section-box');
      const sec3Head = el('div', 'zalo-section-head');
      const photoInput = document.createElement('input');
      photoInput.type = 'file';
      photoInput.accept = 'image/*';
      photoInput.multiple = true;
      photoInput.style.display = 'none';
      const btnPickPhotos = el('button', '', '📷 Kèm ảnh hiện trường (0)');
      btnPickPhotos.type = 'button';
      btnPickPhotos.addEventListener('click', () => photoInput.click());
      sec3Head.append(el('strong', '', '3. CẦN BCH HỖ TRỢ GẤP'), btnPickPhotos, photoInput);
      const inUrgent = document.createElement('textarea');
      inUrgent.rows = 4;
      inUrgent.placeholder = '- Vật tư / Thiết bị / Chốt thiết kế - ghi rõ thời hạn cần\n(Để trống nếu không có vướng mắc)';
      inUrgent.value = daySaved?.urgentSupport || daySaved?.summaryNote || '';
      sec3Box.append(sec3Head, inUrgent);

      secGrid.append(sec2Box, sec3Box);

      // Xem trước mẫu gửi Zalo
      const previewWrap = el('div', 'zalo-preview-wrap');
      const previewHead = el('div', 'zalo-preview-head');
      const previewBtns = el('div', 'zalo-chip-row');
      const btnCopyZalo = el('button', 'btn-primary', '📋 Copy mẫu gửi Zalo');
      btnCopyZalo.type = 'button';
      const btnShareZalo = el('button', '', '📤 Chia sẻ Zalo / Ảnh');
      btnShareZalo.type = 'button';
      previewBtns.append(btnCopyZalo, btnShareZalo);
      previewHead.append(el('strong', '', 'Xem trước tin nhắn Báo cáo Ngày (chuẩn Zalo nhóm BCH)'), previewBtns);
      const previewPre = el('pre', 'zalo-preview-box');
      previewPre.id = 'zalo-report-preview';
      previewWrap.append(previewHead, previewPre);

      function resolveTaskRiskAndText(t, item) {
        const dur = Math.max(1, workdaysCount(t.start, t.end));
        const dayDelta = Math.round(((item.actualPct - item.planPct) / 100) * dur);
        let risk = item.riskLevel || 'auto';
        if (risk === 'auto') {
          if (item.planPct > 0 && item.actualPct + 5 < item.planPct) risk = 'red';
          else if (item.reason?.trim() && item.actualPct <= item.planPct) risk = 'yellow';
          else risk = 'green';
        }
        const icon = risk === 'red' ? '🔴' : risk === 'yellow' ? '🟡' : '🟢';
        let parenText = 'Đúng tiến độ';
        if (risk === 'green') {
          if ((item.actualPct >= 100 && item.planPct < 100) || dayDelta >= 1) {
            parenText = `Vượt ${Math.max(1, dayDelta)} ngày`;
          } else {
            parenText = 'Đúng tiến độ';
          }
        } else if (risk === 'red') {
          parenText = `Trễ ${Math.max(1, Math.abs(dayDelta))} ngày`;
        } else {
          parenText = item.reason?.trim() ? `Nguy cơ trễ (${item.reason.trim()})` : 'Nguy cơ trễ nếu không có vật tư';
        }
        const badgeLabel =
          risk === 'red'
            ? `🔴 Trễ (${Math.max(1, Math.abs(dayDelta))}n)`
            : risk === 'yellow'
            ? '🟡 Nguy cơ trễ'
            : dayDelta >= 1
            ? `🟢 Vượt ${Math.max(1, dayDelta)}n`
            : '🟢 Đúng tiến độ';
        return { risk, icon, parenText, badgeLabel, dayDelta };
      }

      function computeTotals() {
        let totW = 0;
        let sumPlan = 0;
        let sumAct = 0;
        let sumPlanWorkers = 0;
        let sumActWorkers = 0;
        let lateCount = 0;
        let doneActCount = 0;
        const rows = tasks.map((t) => {
          const tid = String(t.id || t.name);
          const dur = Math.max(1, Number(t.durationDays) || workdaysCount(t.start, t.end));
          const d = draftMap.get(tid);
          const varPct = Math.round((d.actualPct - d.planPct) * 10) / 10;
          const rk = resolveTaskRiskAndText(t, d);
          totW += dur;
          sumPlan += dur * d.planPct;
          sumAct += dur * d.actualPct;
          sumPlanWorkers += d.planWorkers;
          sumActWorkers += Number(d.actualWorkers) || 0;
          if (d.actualPct >= 100) doneActCount += 1;
          if (rk.risk === 'red') lateCount += 1;
          const statusLabel = rk.parenText;
          return {
            id: t.id || '',
            name: t.name || '',
            location: d.location || '',
            isCritical: Boolean(d.isCritical),
            includeInReport: Boolean(d.includeInReport),
            riskLevel: d.riskLevel || 'auto',
            resolvedRisk: rk.risk,
            start: t.start,
            end: t.end,
            planPct: d.planPct,
            actualPct: d.actualPct,
            variancePct: varPct,
            statusLabel,
            planWorkers: d.planWorkers,
            actualWorkers: Number(d.actualWorkers) || 0,
            reason: d.reason || '',
            remedy: d.remedy || '',
            note: d.reason || d.note || '',
            updatedBy: d.updatedBy || '',
            inheritedFrom: d.inheritedFrom || '',
          };
        });
        const planPct = totW ? sumPlan / totW : 0;
        const actualPct = totW ? sumAct / totW : 0;
        const variancePct = actualPct - planPct;
        const effWorkers = manualTotalWorkers != null && !Number.isNaN(manualTotalWorkers) ? manualTotalWorkers : sumActWorkers;
        return { rows, planPct, actualPct, variancePct, sumPlanWorkers, sumActWorkers: effWorkers, lateCount, doneActCount };
      }

      function normalizeBulletLines(raw, fallback) {
        const lines = String(raw || '')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => (l.startsWith('-') || l.startsWith('•') ? l : `- ${l}`));
        return lines.length ? lines.join('\n') : fallback;
      }

      function formatZaloReportText(summary) {
        const dStr = fmtViDate(selectedDate);
        const areaStr = inArea.value.trim() || 'Toàn công trình';
        const ksStr = inEng.value.trim() || 'Kỹ sư hiện trường';
        const weatherStr = inWeather.value.trim() || 'Nắng ráo';
        const workersActual = summary.sumActWorkers;
        const workersPlan = summary.sumPlanWorkers;

        const out = [];
        out.push(`[BC TIẾN ĐỘ NGÀY ${dStr}] - ${areaStr} - KS: ${ksStr}`);
        out.push(`Thời tiết: ${weatherStr} | Quân số: ${workersActual}/${workersPlan} người`);
        out.push('');
        out.push('1. ĐỐI CHIẾU TIẾN ĐỘ (THỰC TẾ vs GANTT):');

        let included = tasks.filter((t) => draftMap.get(String(t.id || t.name))?.includeInReport);
        if (!included.length) included = tasks.slice(0, 3);

        for (const t of included) {
          const tid = String(t.id || t.name);
          const item = draftMap.get(tid);
          const rk = resolveTaskRiskAndText(t, item);
          const loc = item.location?.trim();
          const title = loc && !String(t.name || '').includes(loc) ? `${t.name} - ${loc}` : String(t.name || '');
          const critSuffix = item.isCritical ? ' *(Đường găng)*' : '';
          out.push(`${rk.icon} ${title}${critSuffix}:`);
          out.push(`   - KH Gantt: ${Math.round(item.planPct)}% | Thực tế: ${Math.round(item.actualPct)}% (${rk.parenText})`);
          if (rk.risk === 'red' || item.reason?.trim()) {
            out.push(`   - Nguyên nhân: ${item.reason?.trim() || '[Cần KS ghi rõ nguyên nhân]'}`);
          }
          if (rk.risk === 'red' || item.remedy?.trim()) {
            out.push(`   - Biện pháp bù: ${item.remedy?.trim() || '[Tăng ca / Bổ sung nhân lực]'}`);
          }
        }

        out.push('');
        out.push(`2. KẾ HOẠCH NGÀY MAI (${tmrShort}):`);
        out.push(normalizeBulletLines(inTomorrow.value, '- Triển khai theo biểu đồ Gantt'));
        out.push('');
        out.push('3. CẦN BCH HỖ TRỢ GẤP:');
        out.push(normalizeBulletLines(inUrgent.value, '- Không có vướng mắc phát sinh'));
        out.push(attachedPhotos.length ? `(Kèm ${attachedPhotos.length} ảnh hiện trường)` : '(Kèm ảnh hiện trường)');
        return out.join('\n');
      }

      function refreshZaloPreview(summaryArg) {
        const s = summaryArg || computeTotals();
        workersLabel.textContent = `Quân số: TT / KH ${s.sumPlanWorkers} người`;
        if (document.activeElement !== inWorkers) {
          inWorkers.value = String(s.sumActWorkers);
        }
        previewPre.textContent = formatZaloReportText(s);
      }

      function renderChartAndKpis(summary) {
        kpiWrap.replaceChildren();
        const kpis = [
          ['Kế hoạch Gantt (%)', `${summary.planPct.toFixed(1)}%`],
          ['Thực tế báo cáo (%)', `${summary.actualPct.toFixed(1)}% (${summary.doneActCount}/${tasks.length} xong)`],
          [
            'Chênh lệch vs Gantt',
            `${summary.variancePct >= 0 ? '+' : ''}${summary.variancePct.toFixed(1)}% (${summary.variancePct >= 2 ? 'Vượt' : summary.lateCount > 0 ? `Trễ ${summary.lateCount} việc` : 'Đạt KH'})`,
          ],
          ['Quân số công trường', `TT ${summary.sumActWorkers} / KH ${summary.sumPlanWorkers} người`],
        ];
        for (const [k, v] of kpis) {
          const card = el('div', 'daily-kpi-card');
          card.append(el('small', '', k), el('strong', '', v));
          kpiWrap.appendChild(card);
        }

        chartBox.replaceChildren();
        const cHead = el('div', 'daily-chart-head');
        cHead.append(
          el('strong', '', 'Biểu đồ Tích lũy S-Curve: Kế hoạch Gantt (xanh nét đứt) vs Thực tế (xanh ngọc)'),
          el('span', 'hint', `Kỳ Gantt: ${fmtViDate(sched.projectStart)} → ${fmtViDate(sched.projectEnd)}`)
        );
        chartBox.append(cHead, buildComparisonChartSvg(sched, selectedDate, draftMap));
        refreshZaloPreview(summary);
      }

      function updateLiveMetricsAndRows() {
        const summary = computeTotals();
        renderChartAndKpis(summary);
        tbody.replaceChildren();
        tasks.forEach((t, idx) => {
          const tid = String(t.id || t.name);
          const item = draftMap.get(tid);
          const rowInfo = summary.rows[idx];
          const tr = el('tr');

          const tdInc = el('td');
          tdInc.style.textAlign = 'center';
          const chkInc = document.createElement('input');
          chkInc.type = 'checkbox';
          chkInc.checked = Boolean(item.includeInReport);
          chkInc.title = 'Đưa công việc này vào mẫu tin nhắn Zalo';
          chkInc.addEventListener('change', () => {
            item.includeInReport = chkInc.checked;
            refreshZaloPreview();
          });
          tdInc.appendChild(chkInc);

          const tdName = el('td');
          const nameLine = el('div', '');
          nameLine.style.display = 'flex';
          nameLine.style.alignItems = 'center';
          nameLine.style.gap = '6px';
          nameLine.style.flexWrap = 'wrap';
          nameLine.appendChild(el('strong', '', t.name || ''));
          const critBtn = el('button', `daily-crit-pill${item.isCritical ? '' : ' off'}`, item.isCritical ? 'Đường găng' : '+ Găng');
          critBtn.type = 'button';
          critBtn.title = 'Bấm để bật/tắt nhãn *(Đường găng)* trong báo cáo Zalo';
          critBtn.addEventListener('click', () => {
            item.isCritical = !item.isCritical;
            critBtn.textContent = item.isCritical ? 'Đường găng' : '+ Găng';
            critBtn.className = `daily-crit-pill${item.isCritical ? '' : ' off'}`;
            refreshZaloPreview();
          });
          nameLine.appendChild(critBtn);
          const inLoc = document.createElement('input');
          inLoc.className = 'daily-note-input';
          inLoc.style.marginTop = '4px';
          inLoc.placeholder = 'Vị trí / Tầng (VD: Trục A-D, Tầng 2)…';
          inLoc.value = item.location || '';
          inLoc.addEventListener('input', () => {
            item.location = inLoc.value;
            refreshZaloPreview();
          });
          tdName.append(nameLine, inLoc);

          const tdPct = el('td');
          const inPct = document.createElement('input');
          inPct.type = 'number';
          inPct.min = '0';
          inPct.max = '100';
          inPct.step = '1';
          inPct.className = 'daily-tbl-input';
          inPct.value = String(item.actualPct);
          if (item.inheritedFrom) inPct.title = `Kế thừa từ ngày ${fmtViDate(item.inheritedFrom)}`;
          tdPct.appendChild(inPct);

          const tdRisk = el('td');
          const selRisk = document.createElement('select');
          selRisk.className = 'zalo-risk-select';
          for (const [val, txt] of [
            ['auto', 'Tự động (vs Gantt)'],
            ['green', '🟢 Đúng / Vượt tiến độ'],
            ['yellow', '🟡 Nguy cơ trễ'],
            ['red', '🔴 Trễ tiến độ'],
          ]) {
            const o = document.createElement('option');
            o.value = val;
            o.textContent = txt;
            selRisk.appendChild(o);
          }
          selRisk.value = item.riskLevel || 'auto';
          const statusSub = el('div', 'hint', resolveTaskRiskAndText(t, item).parenText);
          statusSub.style.fontSize = '11px';
          statusSub.style.marginTop = '3px';
          tdRisk.append(selRisk, statusSub);

          function syncRowUI() {
            const s2 = computeTotals();
            renderChartAndKpis(s2);
            statusSub.textContent = resolveTaskRiskAndText(t, item).parenText;
          }

          inPct.addEventListener('input', () => {
            item.actualPct = Math.max(0, Math.min(100, Number(inPct.value) || 0));
            syncRowUI();
          });
          selRisk.addEventListener('change', () => {
            item.riskLevel = selRisk.value;
            syncRowUI();
          });

          const tdW = el('td');
          tdW.style.whiteSpace = 'nowrap';
          const inW = document.createElement('input');
          inW.type = 'number';
          inW.min = '0';
          inW.step = '1';
          inW.className = 'daily-tbl-input';
          inW.style.width = '54px';
          inW.value = String(item.actualWorkers);
          inW.addEventListener('input', () => {
            item.actualWorkers = Math.max(0, Math.round(Number(inW.value) || 0));
            manualTotalWorkers = null;
            renderChartAndKpis(computeTotals());
          });
          tdW.append(inW, document.createTextNode(` / ${item.planWorkers}`));

          const tdReason = el('td');
          const inReason = document.createElement('input');
          inReason.className = 'daily-note-input';
          inReason.placeholder = 'Thiếu thợ / mưa / chờ bản vẽ…';
          inReason.value = item.reason || '';
          inReason.addEventListener('input', () => {
            item.reason = inReason.value;
            item.note = inReason.value;
            statusSub.textContent = resolveTaskRiskAndText(t, item).parenText;
            refreshZaloPreview();
          });
          tdReason.appendChild(inReason);

          const tdRemedy = el('td');
          const inRemedy = document.createElement('input');
          inRemedy.className = 'daily-note-input';
          inRemedy.placeholder = 'Tăng ca đến 21h / bổ sung thợ…';
          inRemedy.value = item.remedy || '';
          inRemedy.addEventListener('input', () => {
            item.remedy = inRemedy.value;
            refreshZaloPreview();
          });
          tdRemedy.appendChild(inRemedy);

          tr.append(
            tdInc,
            el('td', '', t.id || String(idx + 1)),
            tdName,
            el('td', 'num', `${item.planPct}%`),
            tdPct,
            tdRisk,
            tdW,
            tdReason,
            tdRemedy
          );
          tbody.appendChild(tr);
        });
      }

      // Live bindings for header + section inputs
      for (const inp of [inArea, inEng, inWeather, inTomorrow, inUrgent]) {
        inp.addEventListener('input', () => refreshZaloPreview());
      }
      inWorkers.addEventListener('input', () => {
        manualTotalWorkers = inWorkers.value === '' ? null : Math.max(0, Math.round(Number(inWorkers.value) || 0));
        renderChartAndKpis(computeTotals());
      });
      btnSuggestTmr.addEventListener('click', () => {
        inTomorrow.value = suggestTomorrowPlan(tasks, selectedDate, criticalIds);
        refreshZaloPreview();
      });
      photoInput.addEventListener('change', () => {
        attachedPhotos.length = 0;
        if (photoInput.files?.length) attachedPhotos.push(...Array.from(photoInput.files));
        btnPickPhotos.textContent = `📷 Kèm ảnh hiện trường (${attachedPhotos.length})`;
        refreshZaloPreview();
      });

      btnCopyZalo.addEventListener('click', async () => {
        const text = formatZaloReportText(computeTotals());
        const ok = await copyText(text);
        if (ok) {
          btnCopyZalo.textContent = '✅ Đã copy! Mở Zalo dán & gửi';
          st?.setStatus?.(`Đã copy mẫu Báo cáo Ngày ${fmtViDate(selectedDate)} vào Clipboard — mở Zalo và Ctrl+V để gửi.`);
          setTimeout(() => {
            btnCopyZalo.textContent = '📋 Copy mẫu gửi Zalo';
          }, 2600);
        } else {
          st?.setStatus?.('Không tự copy được, vui lòng bôi đen khung xem trước Zalo để copy.', true);
        }
      });

      btnShareZalo.addEventListener('click', async () => {
        const text = formatZaloReportText(computeTotals());
        if (navigator.share) {
          try {
            const payload = { title: `BC Tiến độ ngày ${fmtViDate(selectedDate)}`, text };
            if (attachedPhotos.length && navigator.canShare?.({ files: attachedPhotos })) {
              payload.files = attachedPhotos;
            }
            await navigator.share(payload);
            return;
          } catch (err) {
            if (err?.name === 'AbortError') return;
          }
        }
        await copyText(text);
        st?.setStatus?.('Trình duyệt không hỗ trợ chia sẻ trực tiếp — đã copy mẫu báo cáo, bạn hãy dán vào Zalo.');
      });

      btnExport.addEventListener('click', async () => {
        const s = computeTotals();
        const zaloText = formatZaloReportText(s);
        try {
          const resp = await fetch('/api/daily-reports/export', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              date: selectedDate,
              fileName: st?.state?.model?.fileName || 'Du_an_IFC',
              rows: s.rows,
              summary: {
                planPct: s.planPct,
                actualPct: s.actualPct,
                variancePct: s.variancePct,
                planWorkers: s.sumPlanWorkers,
                actualWorkers: s.sumActWorkers,
                area: inArea.value.trim(),
                engineer: inEng.value.trim(),
                weather: inWeather.value.trim(),
                totalActualWorkers: s.sumActWorkers,
                tomorrowPlan: inTomorrow.value,
                urgentSupport: inUrgent.value,
                summaryNote: inUrgent.value,
                zaloText,
              },
            }),
          });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const blob = await resp.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `Bao_cao_ngay_${selectedDate}.xlsx`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          st?.setStatus?.(`Đã xuất Excel báo cáo ngày ${fmtViDate(selectedDate)} so với Biểu đồ Gantt.`);
        } catch (err) {
          st?.setStatus?.(`Lỗi xuất Excel báo cáo ngày: ${err.message}`, true);
        }
      });

      updateLiveMetricsAndRows();
      modal.body.append(tools, formGrid, kpiWrap, chartBox, tblWrap, secGrid, previewWrap);

      const rightBtns = el('div', 'model-picker-actions');
      const btnClose = el('button', '', 'Đóng');
      btnClose.type = 'button';
      btnClose.addEventListener('click', modal.close);

      const btnSave = el('button', 'btn-primary', '💾 Lưu Báo cáo Ngày (Đồng bộ nhóm)');
      btnSave.type = 'button';
      btnSave.addEventListener('click', async () => {
        btnSave.disabled = true;
        const summary = computeTotals();
        const zaloText = formatZaloReportText(summary);
        const entries = {};
        for (const [tid, item] of draftMap.entries()) {
          entries[tid] = {
            actualPct: Number(item.actualPct) || 0,
            actualWorkers: Number(item.actualWorkers) || 0,
            note: item.reason || item.note || '',
            riskLevel: item.riskLevel || 'auto',
            location: item.location || '',
            reason: item.reason || '',
            remedy: item.remedy || '',
            includeInReport: Boolean(item.includeInReport),
            isCritical: Boolean(item.isCritical),
          };
        }
        try {
          const resp = await fetch('/api/daily-reports', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              date: selectedDate,
              summaryNote: inUrgent.value || '',
              area: inArea.value.trim(),
              engineer: inEng.value.trim(),
              weather: inWeather.value.trim(),
              totalActualWorkers: summary.sumActWorkers,
              tomorrowPlan: inTomorrow.value,
              urgentSupport: inUrgent.value,
              zaloText,
              entries,
            }),
          });
          const data = await resp.json();
          if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
          cachedDailyReports = data.allReports || cachedDailyReports;
          if (data.workspaceVersion) window.__WORKSPACE_ACK_VERSION__?.(data.workspaceVersion);
          window.dispatchEvent(new CustomEvent('ifc-studio-daily'));
          st?.setStatus?.(`Đã lưu & đồng bộ báo cáo Zalo ngày ${fmtViDate(selectedDate)}.`);
          renderDailyBody();
        } catch (err) {
          st?.setStatus?.(`Lỗi lưu báo cáo ngày: ${err.message}`, true);
          btnSave.disabled = false;
        }
      });

      rightBtns.append(btnClose, btnSave);
      modal.foot.append(el('span', 'hint', 'Dữ liệu đồng bộ tự động giữa Admin và mọi TK con. Bấm "Copy mẫu gửi Zalo" để dán gửi ngay.'), rightBtns);
    }

    renderDailyBody();
  }

  openDailyReportFn = openDailyReportModal;
  window.addEventListener('ifc-studio-daily', () => {
    if (!modal.hidden) openDailyReportModal(selectedDate);
  });
}

function initProFeatures() {
  mountModelSwitcher();
  mountLeftPanelToggle();
  mount3DToolsOverlay();
  mount5DProFeatures();
  mount4DGanttEditor();
  mountInlineGanttBoard();
  mountUserAdmin();
  mountMobileExperience();
  mountDailyProgressReport();
  mountWorkspaceSync();
  initFieldMode();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initProFeatures);
} else {
  initProFeatures();
}
