// Tổng hợp khối lượng và dự toán 5D từ danh sách element IFC.
// Ưu tiên khối lượng chuẩn từ Qto_*BaseQuantities (qtoVolume, qtoArea) khi có sẵn, fallback về mesh hình học.
// Đơn vị: volume m³, area m², khối lượng thép kg và kN, tiền VNĐ.

export const STEEL_RATIO_DEFAULT = {
  IFCCOLUMN: 180,
  IFCBEAM: 200,
  IFCSLAB: 120,
  IFCFOOTING: 100,
  IFCSTAIR: 130,
  IFCROOF: 80,
  IFCWALL: 25,
};

const G_KN_PER_KG = 9.81 / 1000; // 1 kg = 0.00981 kN

export function classifyElement(el) {
  switch (el.ifcType) {
    case 'IFCCOLUMN':
    case 'IFCBEAM':
    case 'IFCSLAB':
    case 'IFCFOOTING':
    case 'IFCSTAIR':
    case 'IFCROOF':
    case 'IFCMEMBER':
    case 'IFCPLATE':
      return 'concrete';
    case 'IFCWALL':
    case 'IFCWALLSTANDARDCASE':
    case 'IFCCURTAINWALL':
      return 'wall';
    case 'IFCDOOR':
    case 'IFCWINDOW':
    case 'IFCOPENINGELEMENT':
      return 'opening';
    default:
      return 'other';
  }
}

function resolveVolume(el) {
  const qto = Number(el.qtoVolume);
  if (Number.isFinite(qto) && qto > 0) return { val: qto, fromQto: true };
  return { val: Math.max(0, Number(el.volume) || 0), fromQto: false };
}

function resolveArea(el) {
  const qto = Number(el.qtoArea);
  if (Number.isFinite(qto) && qto > 0) return { val: qto, fromQto: true };
  return { val: Math.max(0, Number(el.area) || 0), fromQto: false };
}

/**
 * Tính tổng khối lượng theo loại cấu kiện và theo hạng mục công tác định mức VN.
 */
export function computeQuantities(elements, opts = {}) {
  const steelRatio = { ...STEEL_RATIO_DEFAULT, ...(opts.steelRatio || {}) };
  const byTypeMap = new Map();
  let qtoElementCount = 0;

  let footingVolume = 0;
  let formworkArea = 0;
  let plasterWallArea = 0;
  let floorTileArea = 0;
  let doorWindowCount = 0;
  let openingVoidCount = 0;

  const hasRealRebar = (Array.isArray(elements) ? elements : []).some(
    (e) => e.ifcType === 'IFCREINFORCINGBAR' || e.ifcType === 'IFCREINFORCINGMESH'
  );

  for (const el of elements) {
    const tp = el.ifcType || 'IFCUNKNOWN';
    if (tp === 'IFCOPENINGELEMENT') {
      openingVoidCount += 1;
      continue;
    }
    const vRes = resolveVolume(el);
    const aRes = resolveArea(el);
    if (vRes.fromQto || aRes.fromQto) qtoElementCount += 1;

    const volume = vRes.val;
    const area = aRes.val;
    const isRebarEl = tp === 'IFCREINFORCINGBAR' || tp === 'IFCREINFORCINGMESH';
    const steelKg = isRebarEl ? volume * 7850 : hasRealRebar ? 0 : volume * (steelRatio[tp] ?? 0);

    let row = byTypeMap.get(tp);
    if (!row) {
      row = { ifcType: tp, count: 0, volume: 0, area: 0, steelKg: 0 };
      byTypeMap.set(tp, row);
    }
    row.count += 1;
    row.volume += volume;
    row.area += area;
    row.steelKg += steelKg;

    if (tp === 'IFCFOOTING') footingVolume += volume;
    if (['IFCCOLUMN', 'IFCBEAM', 'IFCSLAB', 'IFCFOOTING', 'IFCSTAIR'].includes(tp)) {
      // Diện tích ván khuôn tiếp xúc bê tông ước tính theo hệ số hình học từng cấu kiện
      const fwFactor = tp === 'IFCSLAB' ? 0.52 : tp === 'IFCFOOTING' ? 0.45 : 0.82;
      formworkArea += area * fwFactor;
    }
    if (tp === 'IFCWALL' || tp === 'IFCWALLSTANDARDCASE') {
      plasterWallArea += area * 0.9;
    }
    if (tp === 'IFCSLAB') {
      floorTileArea += area * 0.45;
    }
    if (tp === 'IFCDOOR' || tp === 'IFCWINDOW') {
      doorWindowCount += 1;
    }
  }

  const byType = [...byTypeMap.values()].map((r) => ({
    ...r,
    steelKn: r.steelKg * G_KN_PER_KG,
  }));

  const concreteTypes = ['IFCCOLUMN', 'IFCBEAM', 'IFCSLAB', 'IFCFOOTING', 'IFCSTAIR', 'IFCROOF', 'IFCMEMBER', 'IFCPLATE'];
  const wallTypes = ['IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCCURTAINWALL'];
  const openingTypes = ['IFCDOOR', 'IFCWINDOW', 'IFCOPENINGELEMENT'];

  const sumByTypes = (types, field) =>
    byType.filter((r) => types.includes(r.ifcType)).reduce((s, r) => s + r[field], 0);

  const concreteVol = sumByTypes(concreteTypes, 'volume');
  const concreteSteel = sumByTypes(concreteTypes, 'steelKg');
  const wallArea = sumByTypes(wallTypes, 'area');
  const wallSteel = sumByTypes(wallTypes, 'steelKg');
  const allOpenings = doorWindowCount > 0 ? doorWindowCount : openingVoidCount;

  const byWork = [
    { work: 'Dao_dap_mong', unit: 'm³', quantity: footingVolume * 1.35, steelKg: 0, steelKn: 0 },
    { work: 'BT_cot_thep', unit: 'm³', quantity: concreteVol, steelKg: concreteSteel, steelKn: concreteSteel * G_KN_PER_KG },
    { work: 'Van_khuon', unit: 'm²', quantity: formworkArea, steelKg: 0, steelKn: 0 },
    { work: 'Xay_tuong', unit: 'm²', quantity: wallArea, steelKg: wallSteel, steelKn: wallSteel * G_KN_PER_KG },
    { work: 'Trat_son_hoan_thien', unit: 'm²', quantity: plasterWallArea, steelKg: 0, steelKn: 0 },
    { work: 'Lat_san', unit: 'm²', quantity: floorTileArea, steelKg: 0, steelKn: 0 },
    { work: 'Cua', unit: 'cái', quantity: doorWindowCount > 0 ? doorWindowCount : allOpenings, steelKg: 0, steelKn: 0 },
  ].filter((w) => w.quantity > 0 || ['BT_cot_thep', 'Xay_tuong', 'Cua'].includes(w.work));

  const totals = byType.reduce(
    (acc, r) => ({
      count: acc.count + r.count,
      volume: acc.volume + r.volume,
      area: acc.area + r.area,
      steelKg: acc.steelKg + r.steelKg,
      steelKn: acc.steelKn + r.steelKn,
    }),
    { count: 0, volume: 0, area: 0, steelKg: 0, steelKn: 0 }
  );
  totals.qtoCount = qtoElementCount;

  return { byType, byWork, totals };
}

const WORK_BY_KIND = {
  concrete: { work: 'BT_cot_thep', unit: 'm³', metric: 'volume' },
  wall: { work: 'Xay_tuong', unit: 'm²', metric: 'area' },
  opening: { work: 'Cua', unit: 'cái', metric: 'count' },
};

/**
 * Dự toán chi tiết theo từng cấu kiện (khối lượng + ván khuôn/hoàn thiện/đào đắp + thép + thành tiền).
 * Dùng cho thuyết minh Word và tổng hợp dòng tiền 5D S-Curve theo từng công tác tiến độ.
 */
export function buildElementEstimates(elements, rateTable = [], steelRatio = {}) {
  const ratios = { ...STEEL_RATIO_DEFAULT, ...steelRatio };
  const prices = new Map(rateTable.map((item) => [item.work, Number(item.unitPrice) || 0]));
  const steelPrice = prices.get('Thep') || 0;
  const fwPrice = prices.get('Van_khuon') || 0;
  const earthPrice = prices.get('Dao_dap_mong') || 0;
  const finishPrice = prices.get('Trat_son_hoan_thien') || 0;
  const tilePrice = prices.get('Lat_san') || 0;

  const hasRealDoorWin = (Array.isArray(elements) ? elements : []).some(
    (el) => el.ifcType === 'IFCDOOR' || el.ifcType === 'IFCWINDOW'
  );

  const hasRealRebar = (Array.isArray(elements) ? elements : []).some(
    (el) => el.ifcType === 'IFCREINFORCINGBAR' || el.ifcType === 'IFCREINFORCINGMESH'
  );

  const filteredElements = (Array.isArray(elements) ? elements : []).filter(
    (el) => !(hasRealDoorWin && el.ifcType === 'IFCOPENINGELEMENT')
  );

  return filteredElements.map((el, index) => {
    const tp = el.ifcType || 'IFCUNKNOWN';
    const kind = classifyElement(el);
    const def = WORK_BY_KIND[kind];
    const volume = resolveVolume(el).val;
    const area = resolveArea(el).val;
    const isRebarEl = tp === 'IFCREINFORCINGBAR' || tp === 'IFCREINFORCINGMESH';

    let quantity = isRebarEl
      ? volume * 7850
      : def
      ? def.metric === 'count'
        ? 1
        : def.metric === 'area'
        ? area
        : volume
      : volume;
    if (tp === 'IFCOPENINGELEMENT' && hasRealDoorWin) quantity = 0;

    const steelKg = isRebarEl ? volume * 7850 : hasRealRebar ? 0 : volume * (ratios[tp] ?? 0);
    const unitPrice = isRebarEl ? 0 : def ? prices.get(def.work) || 0 : 0;
    const workCost = quantity * unitPrice;
    const steelCost = steelKg * steelPrice;

    let auxCost = 0;
    if (['IFCCOLUMN', 'IFCBEAM', 'IFCSLAB', 'IFCFOOTING', 'IFCSTAIR'].includes(tp)) {
      const fwFactor = tp === 'IFCSLAB' ? 0.52 : tp === 'IFCFOOTING' ? 0.45 : 0.82;
      auxCost += area * fwFactor * fwPrice;
    }
    if (tp === 'IFCFOOTING') auxCost += volume * 1.35 * earthPrice;
    if (tp === 'IFCWALL' || tp === 'IFCWALLSTANDARDCASE') auxCost += area * 0.9 * finishPrice;
    if (tp === 'IFCSLAB') auxCost += area * 0.45 * tilePrice;

    return {
      index: index + 1,
      expressID: el.expressID,
      name: el.name || '',
      ifcType: tp,
      storey: el.storey || '',
      volume,
      area,
      work: isRebarEl ? 'Thep' : def ? def.work : 'Khac',
      unit: isRebarEl ? 'kg' : def ? def.unit : 'm³',
      quantity,
      steelKg,
      unitPrice: isRebarEl ? steelPrice : unitPrice,
      workCost: workCost + auxCost,
      steelCost,
      cost: workCost + auxCost + steelCost,
    };
  });
}

export function buildBOQ(quantities, rateTable) {
  const rows = [];
  for (const item of rateTable) {
    if (item.work === 'Thep') {
      const steelKg = quantities.totals.steelKg;
      rows.push({
        ma: item.work,
        mo_ta: item.description,
        don_vi: item.unit || 'kg',
        khoi_luong: steelKg,
        don_gia: Number(item.unitPrice) || 0,
        thanh_tien: steelKg * (Number(item.unitPrice) || 0),
      });
      continue;
    }
    const q = quantities.byWork.find((w) => w.work === item.work);
    if (!q) {
      if (Number(item.customQuantity) > 0) {
        const kl = Number(item.customQuantity);
        const dg = Number(item.unitPrice) || 0;
        rows.push({
          ma: item.work,
          mo_ta: item.description,
          don_vi: item.unit || 'hạng mục',
          khoi_luong: kl,
          don_gia: dg,
          thanh_tien: kl * dg,
        });
      }
      continue;
    }
    const quantity = item.steelKg ? q.steelKg : q.quantity;
    const unit = item.steelKg ? 'kg' : item.unit || q.unit;
    const thanhTien = quantity * (Number(item.unitPrice) || 0);
    rows.push({
      ma: item.work,
      mo_ta: item.description,
      don_vi: unit,
      khoi_luong: quantity,
      don_gia: Number(item.unitPrice) || 0,
      thanh_tien: thanhTien,
    });
  }
  return rows;
}

export function sumBOQ(rows) {
  return rows.reduce((s, r) => s + r.thanh_tien, 0);
}
