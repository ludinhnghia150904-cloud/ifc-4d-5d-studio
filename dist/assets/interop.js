// Addon client cho Tương tác thông minh (Truy vấn IFC ngôn ngữ tự nhiên) & Kết nối quy trình BCF 2.1.
const numFmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 });
const moneyFmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const slimElementsCache = new WeakMap();

function getCachedSlimElements(model) {
  if (!model?.elements) return [];
  let cached = slimElementsCache.get(model);
  if (!cached) {
    cached = model.elements.map((e) => ({
      expressID: e.expressID,
      globalId: e.globalId,
      ifcType: e.ifcType,
      name: e.name,
      type: e.type,
      material: e.material,
      storey: e.storey,
      volume: e.volume,
      area: e.area,
    }));
    slimElementsCache.set(model, cached);
  }
  return cached;
}

function getStudio() {
  return window.__IFC_STUDIO__ || null;
}

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function setMsg(text, isError = false) {
  const studio = getStudio();
  if (studio?.setStatus) studio.setStatus(text, isError);
}

function buildSmartQueryCard() {
  const card = createEl('section', 'card interop-card');
  card.id = 'smart-query-card';

  const head = createEl('div', 'interop-head');
  const title = createEl('h2', '', 'Truy vấn thông minh (AI / IFC)');
  const badge = createEl('span', 'interop-badge', 'NLP → 3D');
  head.append(title, badge);

  const form = createEl('form', 'nlq-form');
  const input = createEl('input', 'nlq-input');
  input.type = 'text';
  input.id = 'nlq-input';
  input.placeholder = 'VD: Cô lập cột tầng 1, Tô đỏ dầm > 0.5 m³…';
  const submitBtn = createEl('button', 'btn-primary', 'Hỏi');
  submitBtn.type = 'submit';
  form.append(input, submitBtn);

  const chips = createEl('div', 'nlq-chips');
  const presets = [
    'Cô lập cột tầng 1',
    'Tổng thể tích bê tông',
    'Tô đỏ dầm > 0.3 m³',
    'Top 5 sàn lớn nhất',
    'Tìm cửa tầng 1',
    'Hiện tất cả',
  ];
  for (const label of presets) {
    const chip = createEl('button', 'nlq-chip', label);
    chip.type = 'button';
    chip.addEventListener('click', () => {
      input.value = label;
      executeQuery(label);
    });
    chips.appendChild(chip);
  }

  const resultBox = createEl('div', 'nlq-result');
  resultBox.hidden = true;

  card.append(head, form, chips, resultBox);

  let lastResult = null;

  function applyIdsToView(mode, ids, color) {
    const studio = getStudio();
    if (!studio?.state?.model) {
      setMsg('Hãy mở file .ifc trước khi thực thi truy vấn.', true);
      return;
    }
    const Q = studio.state;
    const idSet = new Set(ids);

    if (mode === 'show_all') {
      studio.clearHiddenAndIsolated();
      studio.resetColors();
      setMsg('Đã khôi phục hiển thị và màu gốc toàn bộ mô hình.');
      return;
    }
    if (mode === 'clear_color') {
      studio.resetColors();
      setMsg('Đã trả lại màu gốc cho toàn bộ cấu kiện.');
      return;
    }
    if (mode === 'isolate') {
      Q.isolated = idSet;
      studio.applyVisibility();
      if (ids.length > 0) studio.viewerA.focusElements?.(ids);
      setMsg(`Đã cô lập ${ids.length} cấu kiện khớp truy vấn.`);
      return;
    }
    if (mode === 'hide') {
      for (const id of ids) Q.hidden.add(id);
      studio.applyVisibility();
      setMsg(`Đã ẩn ${ids.length} cấu kiện khớp truy vấn.`);
      return;
    }
    if (mode === 'color') {
      studio.resetColors();
      const hex = color || '#ef4444';
      for (const id of ids) {
        studio.viewerA.setColor(id, hex);
        studio.viewerB.setColor(id, hex);
      }
      if (ids.length > 0) studio.viewerA.focusElements?.(ids);
      setMsg(`Đã tô màu ${hex} cho ${ids.length} cấu kiện khớp truy vấn.`);
      return;
    }
    if (mode === 'focus') {
      if (ids.length > 0) {
        studio.viewerA.focusElements?.(ids);
        if (ids.length === 1) studio.selectElement(ids[0]);
      }
      setMsg(`Đã đưa camera tới ${ids.length} cấu kiện.`);
    }
  }

  function renderResult(data) {
    lastResult = data;
    resultBox.hidden = false;
    resultBox.replaceChildren();

    const understoodWrap = createEl('div', 'nlq-understood');
    const actionTag = createEl('span', 'nlq-tag', `Lệnh: ${data.actionLabel}`);
    understoodWrap.appendChild(actionTag);
    for (const item of data.understood || []) {
      understoodWrap.appendChild(createEl('span', 'nlq-tag', item));
    }
    resultBox.appendChild(understoodWrap);

    const stats = data.stats || {};
    const statsGrid = createEl('div', 'nlq-stats');
    const statItems = [
      ['Số cấu kiện', `${stats.count || 0}`],
      ['Tổng thể tích', `${numFmt.format(stats.totalVolume || 0)} m³`],
      ['Tổng diện tích', `${numFmt.format(stats.totalArea || 0)} m²`],
      ['Dự toán ước tính', `${moneyFmt.format(stats.totalCost || 0)} ${stats.currency || 'VNĐ'}`],
    ];
    for (const [k, v] of statItems) {
      const box = createEl('div', 'nlq-stat');
      box.append(createEl('small', '', k), createEl('strong', '', v));
      statsGrid.appendChild(box);
    }
    resultBox.appendChild(statsGrid);

    const actions = createEl('div', 'nlq-actions');
    const btnIsolate = createEl('button', 'btn-primary', 'Cô lập');
    btnIsolate.type = 'button';
    btnIsolate.addEventListener('click', () => applyIdsToView('isolate', data.matchedIDs));

    const btnColor = createEl('button', '', 'Tô đỏ');
    btnColor.type = 'button';
    btnColor.addEventListener('click', () => applyIdsToView('color', data.matchedIDs, data.color || '#ef4444'));

    const btnFocus = createEl('button', '', 'Zoom nhóm');
    btnFocus.type = 'button';
    btnFocus.addEventListener('click', () => applyIdsToView('focus', data.matchedIDs));

    const btnReset = createEl('button', '', 'Hiện tất cả');
    btnReset.type = 'button';
    btnReset.addEventListener('click', () => applyIdsToView('show_all', []));

    const btnBcf = createEl('button', 'btn-accent', '+ BCF từ kết quả');
    btnBcf.type = 'button';
    btnBcf.addEventListener('click', () => {
      window.dispatchEvent(
        new CustomEvent('ifc-bcf-prefill', {
          detail: {
            title: `Kiểm tra: ${data.query}`,
            description: `${data.understood.join(' | ')} — ${data.matchedCount} cấu kiện (${numFmt.format(stats.totalVolume || 0)} m³).`,
            elements: data.elements,
          },
        })
      );
    });

    actions.append(btnIsolate, btnColor, btnFocus, btnReset, btnBcf);
    resultBox.appendChild(actions);

    const list = createEl('div', 'nlq-list');
    if (!data.elements?.length) {
      list.appendChild(createEl('p', 'hint', 'Không có cấu kiện nào khớp điều kiện.'));
    } else {
      for (const el of data.elements.slice(0, 60)) {
        const row = createEl('button', 'nlq-item');
        row.type = 'button';
        row.title = `GlobalId: ${el.globalId || '—'} · Tầng: ${el.storey || '—'}`;
        const left = createEl('span', '', `${el.name || el.ifcType} (${el.storey || '—'})`);
        const right = createEl('small', '', `${numFmt.format(el.volume)} m³`);
        row.append(left, right);
        row.addEventListener('click', () => {
          const studio = getStudio();
          if (!studio) return;
          studio.selectElement(el.expressID);
          studio.viewerA.focusElements?.([el.expressID]);
        });
        list.appendChild(row);
      }
      if (data.matchedCount > 60) {
        list.appendChild(createEl('p', 'hint', `Hiển thị 60/${data.matchedCount} cấu kiện đầu tiên.`));
      }
    }
    resultBox.appendChild(list);
  }

  async function executeQuery(rawText) {
    const query = String(rawText || input.value || '').trim();
    if (!query) return;
    const studio = getStudio();
    const model = studio?.state?.model;
    if (!model?.elements?.length) {
      setMsg('Hãy mở file .ifc trước khi thực hiện truy vấn.', true);
      return;
    }

    submitBtn.disabled = true;
    try {
      const payload = {
        query,
        elements: getCachedSlimElements(model),
      };
      const resp = await fetch('/api/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);

      renderResult(data);
      if (['isolate', 'hide', 'color', 'clear_color', 'show_all'].includes(data.action)) {
        applyIdsToView(data.action, data.matchedIDs, data.color);
      } else if (data.matchedIDs?.length) {
        applyIdsToView('color', data.matchedIDs, '#2563eb');
      } else {
        setMsg(`Truy vấn "${query}": không tìm thấy cấu kiện khớp.`);
      }
    } catch (err) {
      setMsg(`Lỗi truy vấn thông minh: ${err.message}`, true);
    } finally {
      submitBtn.disabled = false;
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    executeQuery();
  });

  window.addEventListener('ifc-studio-model', () => {
    if (!getStudio()?.state?.model) {
      lastResult = null;
      resultBox.hidden = true;
      resultBox.replaceChildren();
    }
  });

  return { card, getLastResult: () => lastResult };
}

function buildBcfCard() {
  const card = createEl('section', 'card interop-card');
  card.id = 'bcf-card';

  const head = createEl('div', 'interop-head');
  const title = createEl('h2', '', 'Trao đổi lỗi BIM (BCF 2.1)');
  const badge = createEl('span', 'interop-badge bcf', '0 issue');
  head.append(title, badge);

  const toolbar = createEl('div', 'bcf-toolbar');
  const btnNew = createEl('button', 'btn-primary', '+ Tạo BCF');
  btnNew.type = 'button';
  const btnExport = createEl('button', 'btn-accent', 'Xuất .bcfzip');
  btnExport.type = 'button';

  const importLabel = createEl('label', 'file-inline', 'Nhập .bcfzip');
  const importInput = createEl('input');
  importInput.type = 'file';
  importInput.accept = '.bcfzip,.bcf,.zip';
  importLabel.appendChild(importInput);

  toolbar.append(btnNew, btnExport, importLabel);

  // Form tạo BCF Issue
  const form = createEl('form', 'bcf-form');
  form.hidden = true;

  const titleLabel = createEl('label', '', 'Tiêu đề vấn đề');
  const titleInput = createEl('input');
  titleInput.type = 'text';
  titleInput.required = true;
  titleInput.placeholder = 'VD: Va chạm dầm D1 với ống kỹ thuật tầng 2';
  titleLabel.appendChild(titleInput);

  const grid2 = createEl('div', 'bcf-grid-2');
  const typeLabel = createEl('label', '', 'Phân loại');
  const typeSelect = createEl('select');
  for (const t of ['Error', 'Warning', 'Info', 'Request']) {
    const opt = createEl('option', '', t);
    opt.value = t;
    typeSelect.appendChild(opt);
  }
  typeLabel.appendChild(typeSelect);

  const prioLabel = createEl('label', '', 'Mức ưu tiên');
  const prioSelect = createEl('select');
  for (const p of ['Critical', 'Major', 'Normal', 'Minor']) {
    const opt = createEl('option', '', p);
    opt.value = p;
    if (p === 'Normal') opt.selected = true;
    prioSelect.appendChild(opt);
  }
  prioLabel.appendChild(prioSelect);
  grid2.append(typeLabel, prioLabel);

  const grid2b = createEl('div', 'bcf-grid-2');
  const authorLabel = createEl('label', '', 'Người tạo');
  const authorInput = createEl('input');
  authorInput.type = 'text';
  authorInput.value = 'Kỹ sư BIM';
  authorLabel.appendChild(authorInput);

  const assignLabel = createEl('label', '', 'Giao cho');
  const assignInput = createEl('input');
  assignInput.type = 'text';
  assignInput.placeholder = 'VD: Kết cấu / MEP';
  assignLabel.appendChild(assignInput);
  grid2b.append(authorLabel, assignLabel);

  const descLabel = createEl('label', '', 'Mô tả chi tiết');
  const descInput = createEl('textarea');
  descInput.placeholder = 'Ghi chú xử lý, cao độ, bản vẽ liên quan…';
  descLabel.appendChild(descInput);

  const targetHint = createEl('p', 'hint', 'Tự động chụp ảnh 3D, lưu camera & GlobalId cấu kiện đang chọn.');
  targetHint.style.margin = '4px 0 0';

  const formActions = createEl('div', 'bcf-form-actions');
  const btnSave = createEl('button', 'btn-primary', 'Lưu Topic & Snapshot');
  btnSave.type = 'submit';
  const btnCancel = createEl('button', '', 'Hủy');
  btnCancel.type = 'button';
  formActions.append(btnSave, btnCancel);

  form.append(titleLabel, grid2, grid2b, descLabel, targetHint, formActions);

  const listWrap = createEl('div', 'bcf-topics');
  card.append(head, toolbar, form, listWrap);

  let topics = [];
  let activeGuid = null;
  let prefilledElements = null;

  function resolveElementsByGlobalIds(guids = []) {
    const studio = getStudio();
    const elements = studio?.state?.model?.elements || [];
    if (!guids.length || !elements.length) return [];
    const guidSet = new Set(guids);
    return elements.filter((e) => e.globalId && guidSet.has(e.globalId));
  }

  function focusTopicIn3D(topic) {
    activeGuid = topic.guid;
    renderTopics();
    const studio = getStudio();
    if (!studio) return;

    if (topic.camera && studio.viewerA.setCameraState) {
      studio.viewerA.setCameraState(topic.camera);
    }

    const matched = resolveElementsByGlobalIds(topic.elementGlobalIds || []);
    if (matched.length > 0) {
      studio.resetColors();
      for (const el of matched) {
        studio.viewerA.setColor(el.expressID, '#ef4444');
        studio.viewerB.setColor(el.expressID, '#ef4444');
      }
      studio.selectElement(matched[0].expressID);
      if (!topic.camera) {
        studio.viewerA.focusElements?.(matched.map((e) => e.expressID));
      }
      setMsg(`BCF "${topic.title}": đã nhảy camera & đánh dấu ${matched.length} cấu kiện theo GlobalId.`);
    } else if (topic.camera) {
      setMsg(`BCF "${topic.title}": đã khôi phục góc nhìn camera 3D.`);
    } else {
      setMsg(`BCF "${topic.title}": chưa có cấu kiện khớp trong mô hình hiện tại.`);
    }
  }

  function statusClass(s) {
    const v = String(s || 'Open').toLowerCase();
    if (v.includes('progress')) return 'status-in-progress';
    if (v.includes('close') || v.includes('resolve')) return 'status-closed';
    return 'status-open';
  }

  function typeClass(t) {
    const v = String(t || 'Error').toLowerCase();
    if (v.includes('warn')) return 'type-warning';
    if (v.includes('info') || v.includes('req')) return 'type-info';
    return 'type-error';
  }

  function renderTopics() {
    badge.textContent = `${topics.length} issue`;
    btnExport.disabled = topics.length === 0;
    listWrap.replaceChildren();

    if (topics.length === 0) {
      listWrap.appendChild(
        createEl('p', 'hint', 'Chưa có ghi chú BCF. Bấm "+ Tạo BCF" hoặc "Nhập .bcfzip" từ Revit/Navisworks.')
      );
      return;
    }

    for (const topic of topics) {
      const box = createEl('div', `bcf-topic${topic.guid === activeGuid ? ' active' : ''}`);
      const top = createEl('div', 'bcf-topic-top');

      let thumb;
      if (topic.snapshotFile) {
        thumb = createEl('img', 'bcf-thumb');
        thumb.loading = 'lazy';
        thumb.decoding = 'async';
        thumb.src = `/api/bcf/snapshots/${encodeURIComponent(topic.snapshotFile)}?t=${encodeURIComponent(topic.modifiedDate || '')}`;
        thumb.alt = topic.title;
      } else {
        thumb = createEl('div', 'bcf-thumb bcf-thumb-empty', 'No img');
      }

      const info = createEl('div', 'bcf-topic-info');
      info.appendChild(createEl('div', 'bcf-topic-title', topic.title));

      const meta = createEl('div', 'bcf-meta');
      meta.appendChild(createEl('span', `bcf-pill ${statusClass(topic.topicStatus)}`, topic.topicStatus));
      meta.appendChild(createEl('span', `bcf-pill ${typeClass(topic.topicType)}`, topic.topicType));
      meta.appendChild(createEl('span', '', `${(topic.elementGlobalIds || []).length} GlobalId`));
      if (topic.assignedTo) meta.appendChild(createEl('span', '', `→ ${topic.assignedTo}`));
      info.appendChild(meta);

      if (topic.description) {
        const desc = createEl('div', 'hint', topic.description);
        desc.style.marginTop = '3px';
        desc.style.fontSize = '11px';
        info.appendChild(desc);
      }

      top.append(thumb, info);
      top.addEventListener('click', () => focusTopicIn3D(topic));
      box.appendChild(top);

      const controls = createEl('div', 'bcf-topic-controls');
      const statusSel = createEl('select');
      for (const st of ['Open', 'In Progress', 'Closed']) {
        const opt = createEl('option', '', st);
        opt.value = st;
        if (st === topic.topicStatus) opt.selected = true;
        statusSel.appendChild(opt);
      }
      statusSel.addEventListener('change', async () => {
        try {
          const resp = await fetch(`/api/bcf/topics/${encodeURIComponent(topic.guid)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ topicStatus: statusSel.value }),
          });
          const data = await resp.json();
          if (data.ok) {
            topics = data.topics;
            renderTopics();
          }
        } catch (err) {
          setMsg(`Lỗi cập nhật BCF: ${err.message}`, true);
        }
      });

      const btnView = createEl('button', '', 'Xem 3D');
      btnView.type = 'button';
      btnView.addEventListener('click', () => focusTopicIn3D(topic));

      const btnDel = createEl('button', 'method-remove', 'Xóa');
      btnDel.type = 'button';
      btnDel.addEventListener('click', async () => {
        try {
          const resp = await fetch(`/api/bcf/topics/${encodeURIComponent(topic.guid)}`, { method: 'DELETE' });
          const data = await resp.json();
          if (data.ok) {
            topics = data.topics;
            renderTopics();
            setMsg(`Đã xóa BCF "${topic.title}".`);
          }
        } catch (err) {
          setMsg(`Lỗi xóa BCF: ${err.message}`, true);
        }
      });

      controls.append(statusSel, btnView, btnDel);
      box.appendChild(controls);

      const commentsWrap = createEl('div', 'bcf-comments');
      for (const c of topic.comments || []) {
        const item = createEl('div', 'bcf-comment-item');
        const who = createEl('strong', '', `${c.author || 'BIM'}: `);
        const txt = createEl('span', '', c.comment);
        item.append(who, txt);
        commentsWrap.appendChild(item);
      }

      const cForm = createEl('form', 'bcf-comment-form');
      const cInput = createEl('input');
      cInput.type = 'text';
      cInput.placeholder = 'Thêm bình luận…';
      const cBtn = createEl('button', '', 'Gửi');
      cBtn.type = 'submit';
      cForm.append(cInput, cBtn);
      cForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = cInput.value.trim();
        if (!text) return;
        try {
          const resp = await fetch(`/api/bcf/topics/${encodeURIComponent(topic.guid)}/comments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ author: authorInput.value.trim() || 'Kỹ sư BIM', comment: text }),
          });
          const data = await resp.json();
          if (data.ok) {
            topics = data.topics;
            renderTopics();
          }
        } catch (err) {
          setMsg(`Lỗi gửi bình luận: ${err.message}`, true);
        }
      });
      commentsWrap.appendChild(cForm);
      box.appendChild(commentsWrap);

      listWrap.appendChild(box);
    }
  }

  async function loadTopics() {
    try {
      const resp = await fetch('/api/bcf/topics');
      const data = await resp.json();
      if (data.ok) {
        topics = data.topics || [];
        renderTopics();
      }
    } catch {
      // Server offline -> giữ UI trống
    }
  }

  function openNewForm(prefill = null) {
    prefilledElements = prefill?.elements || null;
    if (prefill?.title) titleInput.value = prefill.title;
    else titleInput.value = '';
    if (prefill?.description) descInput.value = prefill.description;
    else descInput.value = '';

    const studio = getStudio();
    const selId = studio?.state?.selectedID;
    const selEl = selId != null ? studio?.state?.model?.elements?.find((e) => e.expressID === selId) : null;
    if (prefilledElements?.length) {
      targetHint.textContent = `Sẽ gắn ${prefilledElements.length} cấu kiện từ truy vấn + góc nhìn 3D hiện tại.`;
    } else if (selEl) {
      targetHint.textContent = `Sẽ gắn cấu kiện: ${selEl.name || selEl.ifcType} (${selEl.globalId || 'no GlobalId'}).`;
    } else {
      targetHint.textContent = 'Chưa chọn cấu kiện — vẫn lưu được góc nhìn camera & snapshot 3D.';
    }
    form.hidden = false;
    titleInput.focus();
  }

  btnNew.addEventListener('click', () => openNewForm());
  btnCancel.addEventListener('click', () => {
    form.hidden = true;
    prefilledElements = null;
  });

  window.addEventListener('ifc-bcf-prefill', (e) => {
    openNewForm(e.detail || {});
    card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const studio = getStudio();
    const model = studio?.state?.model;
    const camera = studio?.viewerA?.getCameraState ? studio.viewerA.getCameraState() : null;
    const snapshotDataUrl = studio?.viewerA?.captureSnapshot ? studio.viewerA.captureSnapshot() : null;

    let attached = [];
    if (prefilledElements?.length) {
      attached = prefilledElements;
    } else if (studio?.state?.selectedID != null && model?.elements) {
      const found = model.elements.find((el) => el.expressID === studio.state.selectedID);
      if (found) attached = [found];
    }

    const payload = {
      title: titleInput.value.trim(),
      description: descInput.value.trim(),
      topicType: typeSelect.value,
      priority: prioSelect.value,
      author: authorInput.value.trim() || 'Kỹ sư BIM',
      assignedTo: assignInput.value.trim(),
      modelName: model?.fileName || '',
      elementGlobalIds: attached.map((el) => el.globalId).filter(Boolean),
      elementNames: attached.map((el) => el.name || el.ifcType).slice(0, 20),
      camera,
      snapshotDataUrl,
    };

    btnSave.disabled = true;
    try {
      const resp = await fetch('/api/bcf/topics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      topics = data.topics || [];
      activeGuid = data.topic?.guid || null;
      form.hidden = true;
      prefilledElements = null;
      renderTopics();
      setMsg(`Đã tạo BCF Topic "${data.topic.title}" kèm snapshot & tọa độ camera.`);
    } catch (err) {
      setMsg(`Lỗi tạo BCF Topic: ${err.message}`, true);
    } finally {
      btnSave.disabled = false;
    }
  });

  btnExport.addEventListener('click', () => {
    if (!topics.length) return;
    window.location.href = '/api/bcf/export';
    setMsg(`Đang tải file chuẩn BCF 2.1 (.bcfzip) gồm ${topics.length} topic.`);
  });

  importInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const resp = await fetch('/api/bcf/import', { method: 'POST', body: fd });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      topics = data.topics || [];
      renderTopics();
      setMsg(`Đã nhập ${data.importedCount} topic từ ${file.name}. Click vào topic để nhảy camera 3D.`);
    } catch (err) {
      setMsg(`Lỗi nhập BCF: ${err.message}`, true);
    } finally {
      e.target.value = '';
    }
  });

  loadTopics();
  return { card, reload: loadTopics };
}

function mountInteropUI() {
  const rightPanel = document.querySelector('.right-panel');
  if (!rightPanel) return;
  if (document.querySelector('#smart-query-card')) return;

  const { card: queryCard } = buildSmartQueryCard();
  const { card: bcfCard } = buildBcfCard();

  const firstCard = rightPanel.querySelector('.card');
  if (firstCard && firstCard.nextSibling) {
    rightPanel.insertBefore(queryCard, firstCard.nextSibling);
    rightPanel.insertBefore(bcfCard, queryCard.nextSibling);
  } else {
    rightPanel.append(queryCard, bcfCard);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountInteropUI);
} else {
  mountInteropUI();
}
