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

  const proBar = el('div', 'pro-bar');
  proBar.id = 'pro-5d-controls';
  const btnRates = el('button', '', '⚙️ Đơn giá & Định mức');
  btnRates.type = 'button';
  btnRates.id = 'btn-open-rates';

  const btnScurve = el('button', 'btn-accent', '📈 Dòng tiền S-Curve');
  btnScurve.type = 'button';
  btnScurve.id = 'btn-open-scurve';

  proBar.append(btnRates, btnScurve);

  card.insertBefore(qtoChip, qtyContainer);
  const exportBar = card.querySelector('.export-bar');
  if (exportBar) {
    card.insertBefore(liveCashStrip, exportBar);
    card.insertBefore(proBar, exportBar);
  } else {
    card.append(liveCashStrip, proBar);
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
          const { qtoVolume, qtoArea } = extractQtoFromPsets(props?.psets, scale);
          if (qtoVolume > 0 || qtoArea > 0) {
            if (qtoVolume > 0) item.qtoVolume = qtoVolume;
            if (qtoArea > 0) item.qtoArea = qtoArea;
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
      return;
    }
    syncQtoQuantities(true);
  });
  window.addEventListener('ifc-studio-quantities', () => {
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

  // ---------------- Modal Chỉnh Đơn Giá & Hệ Số Thép ----------------
  const ratesModal = createModalShell(
    'rates-editor-modal',
    'Chỉnh sửa Bảng đơn giá & Hệ số cốt thép (5D)',
    'Cập nhật trực tiếp vào bim tc/data/don_gia.json và tự động tính lại toàn bộ dự toán & dòng tiền.'
  );

  async function openRatesModal() {
    ratesModal.hidden = false;
    ratesModal.body.replaceChildren(el('p', 'hint', 'Đang tải bảng đơn giá…'));
    ratesModal.foot.replaceChildren();

    let rates;
    try {
      const resp = await fetch('/api/rates');
      rates = await resp.json();
    } catch (err) {
      ratesModal.body.replaceChildren(el('p', 'preview-error', `Lỗi tải đơn giá: ${err.message}`));
      return;
    }

    ratesModal.body.replaceChildren();
    const items = Array.isArray(rates.items) ? rates.items.map((x) => ({ ...x })) : [];
    const steelRatio = { ...(rates.steelRatio || {}) };

    const tbl = el('table', 'rates-table');
    const thead = el('thead');
    const hr = el('tr');
    for (const h of ['Mã hạng mục', 'Nội dung công tác', 'Đơn vị', 'Đơn giá (VNĐ)', '']) {
      hr.appendChild(el('th', '', h));
    }
    thead.appendChild(hr);
    const tbody = el('tbody');
    tbl.append(thead, tbody);

    function renderRateRows() {
      tbody.replaceChildren();
      items.forEach((it, idx) => {
        const tr = el('tr');
        const tdWork = el('td');
        const inWork = document.createElement('input');
        inWork.value = it.work || '';
        inWork.addEventListener('input', () => (it.work = inWork.value.trim()));
        tdWork.appendChild(inWork);

        const tdDesc = el('td');
        const inDesc = document.createElement('input');
        inDesc.value = it.description || '';
        inDesc.addEventListener('input', () => (it.description = inDesc.value));
        tdDesc.appendChild(inDesc);

        const tdUnit = el('td');
        tdUnit.style.width = '88px';
        const inUnit = document.createElement('input');
        inUnit.value = it.unit || '';
        inUnit.addEventListener('input', () => (it.unit = inUnit.value.trim()));
        tdUnit.appendChild(inUnit);

        const tdPrice = el('td');
        tdPrice.style.width = '150px';
        const inPrice = document.createElement('input');
        inPrice.type = 'number';
        inPrice.min = '0';
        inPrice.step = '1000';
        inPrice.value = String(it.unitPrice ?? 0);
        inPrice.addEventListener('input', () => (it.unitPrice = Number(inPrice.value) || 0));
        tdPrice.appendChild(inPrice);

        const tdAct = el('td');
        tdAct.style.width = '54px';
        const btnDel = el('button', 'method-remove', 'Xóa');
        btnDel.type = 'button';
        btnDel.addEventListener('click', () => {
          items.splice(idx, 1);
          renderRateRows();
        });
        tdAct.appendChild(btnDel);

        tr.append(tdWork, tdDesc, tdUnit, tdPrice, tdAct);
        tbody.appendChild(tr);
      });
    }
    renderRateRows();

    const btnAddRow = el('button', '', '+ Thêm dòng đơn giá');
    btnAddRow.type = 'button';
    btnAddRow.style.marginBottom = '14px';
    btnAddRow.addEventListener('click', () => {
      items.push({ work: 'Hang_muc_moi', description: 'Hạng mục bổ sung', unit: 'm²', unitPrice: 150000 });
      renderRateRows();
    });

    const steelTitle = el('h4', '', 'Hệ số hàm lượng cốt thép ước tính (kg thép / m³ bê tông)');
    steelTitle.style.margin = '6px 0 8px';
    const steelGrid = el('div', 'steel-grid');
    const steelTypes = ['IFCCOLUMN', 'IFCBEAM', 'IFCSLAB', 'IFCFOOTING', 'IFCSTAIR', 'IFCROOF', 'IFCWALL'];
    const steelInputs = {};
    for (const tp of steelTypes) {
      const lbl = el('label', '', tp);
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.min = '0';
      inp.step = '5';
      inp.value = String(steelRatio[tp] ?? 0);
      steelInputs[tp] = inp;
      lbl.appendChild(inp);
      steelGrid.appendChild(lbl);
    }

    ratesModal.body.append(tbl, btnAddRow, steelTitle, steelGrid);

    const btnResetDefault = el('button', '', 'Khôi phục mặc định');
    btnResetDefault.type = 'button';
    btnResetDefault.addEventListener('click', async () => {
      await fetch('/api/rates/reset', { method: 'POST' });
      await studio()?.recomputeQuantities?.();
      await openRatesModal();
      studio()?.setStatus?.('Đã khôi phục bảng đơn giá mặc định và tính lại dự toán 5D.');
    });

    const rightBtns = el('div');
    rightBtns.style.display = 'flex';
    rightBtns.style.gap = '8px';
    const btnCancel = el('button', '', 'Đóng');
    btnCancel.type = 'button';
    btnCancel.addEventListener('click', ratesModal.close);

    const btnSave = el('button', 'btn-primary', 'Lưu & Tính lại dự toán 5D');
    btnSave.type = 'button';
    btnSave.addEventListener('click', async () => {
      const nextSteel = {};
      for (const [tp, inp] of Object.entries(steelInputs)) {
        nextSteel[tp] = Math.max(0, Number(inp.value) || 0);
      }
      btnSave.disabled = true;
      try {
        const resp = await fetch('/api/rates', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            don_vi_tien: rates.don_vi_tien || 'VNĐ',
            ghi_chu: rates.ghi_chu || '',
            items,
            steelRatio: nextSteel,
          }),
        });
        const resJson = await resp.json();
        if (!resp.ok || !resJson.ok) throw new Error(resJson.error || `HTTP ${resp.status}`);
        ratesModal.close();
        await studio()?.recomputeQuantities?.();
        studio()?.setStatus?.('Đã lưu bảng đơn giá mới và cập nhật dự toán 5D + dòng tiền S-Curve.');
      } catch (err) {
        studio()?.setStatus?.(`Lỗi lưu đơn giá: ${err.message}`, true);
      } finally {
        btnSave.disabled = false;
      }
    });

    rightBtns.append(btnCancel, btnSave);
    ratesModal.foot.append(btnResetDefault, rightBtns);
  }

  btnRates.addEventListener('click', openRatesModal);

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
        ganttModal.close();
        st.setStatus?.(
          `Đã lưu Tiến độ B (${nextSchedule.tasks.length} công tác, ${nextBounds.projectStart} → ${nextBounds.projectEnd}).`
        );
      } else {
        try {
          await fetch('/api/schedule', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(nextSchedule),
          });
        } catch {}
        st.applySchedule?.(nextSchedule, `Nguồn: chỉnh sửa Tiến độ A · ${nextSchedule.tasks.length} công tác`);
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
  if (task?.progress !== null && task?.progress !== undefined && task?.progress !== '') {
    const v = Number(task.progress);
    if (Number.isFinite(v)) return Math.max(0, Math.min(1, v));
  }
  if (!dateIso || dateIso < task.start) return 0;
  if (dateIso > task.end) return 1;
  const totW = workdaysCount(task.start, task.end);
  const elW = workdaysCount(task.start, dateIso);
  return Math.max(0, Math.min(1, elW / Math.max(1, totW)));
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

  headActions.append(modeBadge);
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
    'Đổi / Mở file mô hình .IFC',
    'Chọn dự án IFC có sẵn trên máy chủ hoặc tải file .ifc mới trực tiếp từ điện thoại / máy tính.'
  );

  async function openPicker() {
    modal.hidden = false;
    modal.body.replaceChildren();
    modal.foot.replaceChildren();

    const st = studio();
    const role = document.body.dataset.fieldRole || 'admin';
    const isEditorOrLocal = !isFieldMode() || role === 'editor' || role === 'admin';

    // Khối 1: Tải file .ifc mới từ điện thoại / máy tính
    const uploadCard = el('div', 'model-picker-upload');
    const uHead = el('div');
    uHead.append(
      el('strong', '', '📱 Mở file .ifc từ thiết bị của bạn'),
      el(
        'p',
        'hint',
        isEditorOrLocal
          ? 'File sẽ được mở ngay và tự đồng bộ lên máy chủ cho các kỹ sư khác cùng xem.'
          : 'Mở file .ifc trực tiếp trong trình duyệt điện thoại để xem 3D/4D/5D.'
      )
    );

    const pickLabel = el('label', 'btn-primary model-pick-file-btn', '📂 Chọn file .ifc…');
    const pickInput = document.createElement('input');
    pickInput.type = 'file';
    pickInput.accept = '.ifc';
    pickInput.hidden = true;
    pickLabel.appendChild(pickInput);

    pickInput.addEventListener('change', async (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = '';
      if (!file) return;
      modal.close();
      try {
        st?.setStatus?.(`Đang mở ${file.name}…`);
        await st?.loadIfcFile?.(file, {
          uploadCopy: isEditorOrLocal,
          saveSchedule: isEditorOrLocal,
        });
        if (isEditorOrLocal && isFieldMode() && st?.state?.model) {
          const payload = st.getSessionPayload?.();
          if (payload?.model?.uploadedName) {
            await fetch('/api/share', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ payload, title: st.state.model.fileName }),
            }).catch(() => {});
          }
        }
      } catch (err) {
        st?.setStatus?.(`Lỗi mở file IFC: ${err.message}`, true);
      }
    });

    uploadCard.append(uHead, pickLabel);
    modal.body.appendChild(uploadCard);

    // Khối 2: Danh sách các dự án .ifc có sẵn trên Server
    const srvTitle = el('h4', '', '☁️ Dự án .IFC đã có trên Máy chủ');
    srvTitle.style.margin = '14px 0 8px';
    const listWrap = el('div', 'model-picker-list');
    listWrap.appendChild(el('p', 'preview-loading', 'Đang tải danh sách dự án trên máy chủ…'));
    modal.body.append(srvTitle, listWrap);

    const btnClose = el('button', '', 'Đóng');
    btnClose.type = 'button';
    btnClose.addEventListener('click', modal.close);
    modal.foot.append(el('span', 'hint', `Đang mở: ${st?.state?.model?.fileName || 'Chưa có mô hình'}`), btnClose);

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
        info.append(
          el('strong', '', `${m.fileName}${isCurrent ? ' (Đang xem)' : ''}`),
          el('small', '', `${(m.size / 1048576).toFixed(2)} MB · ${fmtDateTimeVi(m.mtime)}`)
        );
        const btnOpen = el('button', isCurrent ? '' : 'btn-primary', isCurrent ? 'Mở lại' : 'Mở dự án');
        btnOpen.type = 'button';
        btnOpen.addEventListener('click', async () => {
          modal.close();
          try {
            if (m.shareId) {
              st?.setStatus?.(`Đang tải dự án ${m.fileName}…`);
              const r = await fetch(`/api/share/${encodeURIComponent(m.shareId)}`);
              const rec = await r.json();
              if (!r.ok || !rec.ok) throw new Error(rec.error || `HTTP ${r.status}`);
              await st?.loadSessionPayload?.(rec.payload, 'Chuyển dự án');
            } else {
              st?.setStatus?.(`Đang tải file ${m.fileName} từ máy chủ…`);
              const r = await fetch(`/api/model/${encodeURIComponent(m.name)}`);
              if (!r.ok) throw new Error(`HTTP ${r.status}`);
              const blob = await r.blob();
              const file = new File([blob], m.fileName.replace(/ \(Công trình mẫu\)$/, ''));
              await st?.loadIfcFile?.(file, {
                uploadCopy: false,
                uploadedName: m.name,
                saveSchedule: false,
              });
            }
          } catch (err) {
            st?.setStatus?.(`Không mở được dự án: ${err.message}`, true);
          }
        });
        row.append(info, btnOpen);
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
      const ok = await st.loadSessionPayload(rec.payload, 'Mở link hiện trường');
      if (ok !== false) {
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
  if (isFieldMode()) return;
  const actions = document.querySelector('.topbar-actions');
  const fileLabel = actions?.querySelector('.file-label:not(.file-label-session)');
  if (!actions || !fileLabel || document.getElementById('btn-close-model')) return;

  const labelSpan = fileLabel.querySelector('span');
  const btnClose = el('button', 'btn-close-model', '✕ Đóng IFC');
  btnClose.type = 'button';
  btnClose.id = 'btn-close-model';
  btnClose.hidden = true;
  btnClose.title = 'Thoát khỏi mô hình IFC hiện tại, xóa phiên lưu tạm để nhập file .ifc khác';

  fileLabel.insertAdjacentElement('afterend', btnClose);

  function syncModelControls() {
    const st = studio();
    const model = st?.state?.model;
    const hasAny = Boolean(model || st?.state?.schedule || st?.state?.pendingSession);
    if (hasAny) {
      btnClose.hidden = false;
      btnClose.title = `Đóng "${model?.fileName || 'dự án hiện tại'}" để làm trống hoặc mở file .ifc khác`;
      if (labelSpan) labelSpan.textContent = '📂 Mở file .ifc khác';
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

function initProFeatures() {
  mountModelSwitcher();
  mountLeftPanelToggle();
  mount3DToolsOverlay();
  mount5DProFeatures();
  mount4DGanttEditor();
  mountInlineGanttBoard();
  mountMobileShare();
  mountUserAdmin();
  mountMobileExperience();
  initFieldMode();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initProFeatures);
} else {
  initProFeatures();
}
