// Module Đo bóc khối lượng (QTO TT 36/2026/TT-BXD), Ánh xạ Định mức (TT 12/2021 & 09/2024/TT-BXD),
// Bảng giá địa phương (prices.json) và Tổng hợp Dự toán theo Nghị định 206/2026/NĐ-CP.
import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';
import { DATA_DIR, ESTIMATE_CONFIG_FILE, NORMS_FILE, PRICES_FILE } from './config.js';

const STEEL_DENSITY_KG_M3 = 7850;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const fmt3 = (n) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(Number(n) || 0);
const fmt0 = (n) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(Math.round(Number(n) || 0));

const DEFAULT_CONFIG = {
  legalBasis: 'Nghị định 206/2026/NĐ-CP & Thông tư 36/2026/TT-BXD',
  projectType: 'dan_dung',
  vatRate: 8,
  indirectRates: {
    dan_dung: { label: 'Công trình Dân dụng', cpc: 7.3, nt: 1.1, kxd: 2.0, tl: 5.5 },
    cong_nghiep: { label: 'Công trình Công nghiệp', cpc: 6.2, nt: 1.1, kxd: 2.0, tl: 6.0 },
    giao_thong: { label: 'Công trình Giao thông', cpc: 5.8, nt: 2.2, kxd: 2.0, tl: 6.0 },
    ha_tang: { label: 'Hạ tầng kỹ thuật', cpc: 5.2, nt: 1.1, kxd: 2.0, tl: 5.5 },
    nong_nghiep: { label: 'Nông nghiệp & PTNT', cpc: 5.5, nt: 1.3, kxd: 2.0, tl: 5.5 },
  },
  customRates: null,
  qtoFactors: {
    steelRatio: {
      IFCCOLUMN: 180,
      IFCBEAM: 200,
      IFCSLAB: 120,
      IFCFOOTING: 100,
      IFCSTAIR: 130,
      IFCROOF: 80,
      IFCWALL: 25,
    },
    formworkRatio: {
      IFCCOLUMN: 0.82,
      IFCBEAM: 0.82,
      IFCSLAB: 0.52,
      IFCFOOTING: 0.45,
      IFCSTAIR: 0.82,
      IFCROOF: 0.52,
    },
    earthworkFactor: 1.35,
    plasterFactor: 0.9,
    paintFactor: 0.9,
    tileFactor: 0.45,
  },
};

function readJsonSafe(file, fallback) {
  try {
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  } catch {}
  return structuredClone(fallback);
}

export function loadNorms(file = NORMS_FILE) {
  return readJsonSafe(file, { legalBasis: 'Thông tư 12/2021/TT-BXD & Thông tư 09/2024/TT-BXD', norms: {}, ifcMapping: {} });
}

export function saveNorms(data, file = NORMS_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

export function loadPrices(file = PRICES_FILE) {
  return readJsonSafe(file, { activeRegion: 'HCM_KV1', announcementRef: '', regions: {}, items: [] });
}

export function savePrices(data, file = PRICES_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

export function loadEstimateConfig(file = ESTIMATE_CONFIG_FILE) {
  const cfg = readJsonSafe(file, DEFAULT_CONFIG);
  return {
    ...DEFAULT_CONFIG,
    ...cfg,
    indirectRates: { ...DEFAULT_CONFIG.indirectRates, ...(cfg.indirectRates || {}) },
    qtoFactors: {
      ...DEFAULT_CONFIG.qtoFactors,
      ...(cfg.qtoFactors || {}),
      steelRatio: { ...DEFAULT_CONFIG.qtoFactors.steelRatio, ...(cfg.qtoFactors?.steelRatio || {}) },
      formworkRatio: { ...DEFAULT_CONFIG.qtoFactors.formworkRatio, ...(cfg.qtoFactors?.formworkRatio || {}) },
    },
  };
}

export function saveEstimateConfig(data, file = ESTIMATE_CONFIG_FILE) {
  const merged = { ...loadEstimateConfig(file), ...data };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

export function computeUnitPriceBreakdown(norm, pricesData) {
  const priceMap = new Map((pricesData?.items || []).map((it) => [it.id, it]));
  const region = pricesData?.regions?.[pricesData?.activeRegion] || { multiplier: { vl: 1, nc: 1, m: 1 } };
  const mult = region.multiplier || { vl: 1, nc: 1, m: 1 };

  const calcGroup = (list, mFactor, typeLabel) => {
    const rows = [];
    let sum = 0;
    for (const comp of list || []) {
      const pItem = priceMap.get(comp.id);
      const basePrice = Number(pItem?.price) || 0;
      const effPrice = basePrice * (Number(mFactor) || 1);
      const qty = Number(comp.qty) || 0;
      const amount = qty * effPrice;
      sum += amount;
      rows.push({
        type: typeLabel,
        id: comp.id,
        name: comp.name || pItem?.name || comp.id,
        unit: comp.unit || pItem?.unit || '',
        qty,
        basePrice,
        multiplier: Number(mFactor) || 1,
        unitPrice: effPrice,
        amount,
      });
    }
    return { sum, rows };
  };

  const vl = calcGroup(norm?.vl, mult.vl, 'VL');
  const nc = calcGroup(norm?.nc, mult.nc, 'NC');
  const m = calcGroup(norm?.m, mult.m, 'M');

  return {
    code: norm?.code || '',
    mac: norm?.mac || '',
    name: norm?.name || '',
    unit: norm?.unit || '',
    dgVL: Math.round(vl.sum),
    dgNC: Math.round(nc.sum),
    dgM: Math.round(m.sum),
    unitPrice: Math.round(vl.sum + nc.sum + m.sum),
    details: [...vl.rows, ...nc.rows, ...m.rows],
  };
}

function elemVol(el) {
  const q = Number(el.qtoVolume);
  if (Number.isFinite(q) && q > 0) return { val: q, fromQto: true };
  return { val: Math.max(0, Number(el.volume) || 0), fromQto: false };
}

function elemArea(el) {
  const q = Number(el.qtoArea);
  if (Number.isFinite(q) && q > 0) return { val: q, fromQto: true };
  return { val: Math.max(0, Number(el.area) || 0), fromQto: false };
}

function elemLen(el) {
  const q = Number(el.qtoLength);
  if (Number.isFinite(q) && q > 0) return { val: q, fromQto: true };
  return { val: Math.max(0, Number(el.length) || 0), fromQto: false };
}

/**
 * Đo bóc khối lượng chuẩn Thông tư 36/2026/TT-BXD và ánh xạ sang Mã hiệu định mức.
 */
export function buildQtoAndBoq({ elements = [], normsData, pricesData, configData }) {
  const norms = normsData?.norms || {};
  const mapping = normsData?.ifcMapping || {};
  const qf = configData?.qtoFactors || DEFAULT_CONFIG.qtoFactors;
  const steelRatio = qf.steelRatio || {};
  const formworkRatio = qf.formworkRatio || {};

  const realRebarElements = elements.filter(
    (e) => e.ifcType === 'IFCREINFORCINGBAR' || e.ifcType === 'IFCREINFORCINGMESH'
  );
  const hasRealRebar = realRebarElements.length > 0;
  const realRebarPhysicalCount = realRebarElements.reduce(
    (s, e) => s + Math.max(1, Number(e.barCount) || 1),
    0
  );

  // Gom nhóm theo IfcClass
  const IFC_VI_LABELS = {
    IFCCOLUMN: 'Cột',
    IFCBEAM: 'Dầm',
    IFCSLAB: 'Sàn',
    IFCROOF: 'Mái',
    IFCFOOTING: 'Móng',
    IFCSTAIR: 'Cầu thang',
    IFCMEMBER: 'Thanh kết cấu',
    IFCPLATE: 'Bản kết cấu',
    IFCWALL: 'Tường',
    IFCWALLSTANDARDCASE: 'Tường',
    IFCCURTAINWALL: 'Vách kính',
    IFCREINFORCINGBAR: 'Cốt thép thanh',
    IFCREINFORCINGMESH: 'Cốt thép lưới',
    IFCDOOR: 'Cửa đi',
    IFCWINDOW: 'Cửa sổ',
    IFCRAILING: 'Lan can',
  };

  const typeStats = new Map();
  for (const el of elements) {
    const tp = el.ifcType || 'IFCUNKNOWN';
    if (tp === 'IFCOPENINGELEMENT') continue;
    const v = elemVol(el);
    const a = elemArea(el);
    const l = elemLen(el);
    let st = typeStats.get(tp);
    if (!st) {
      st = { ifcType: tp, ifcLabel: IFC_VI_LABELS[tp] || tp, count: 0, netVolume: 0, netArea: 0, length: 0, qtoCount: 0 };
      typeStats.set(tp, st);
    }
    st.count += 1;
    st.netVolume += v.val;
    st.netArea += a.val;
    st.length += l.val;
    if (v.fromQto || a.fromQto || l.fromQto) st.qtoCount += 1;
  }

  // Cộng dồn khối lượng vào từng công tác theo (Mã hiệu + Loại cấu kiện) để tách riêng Cột / Dầm / Sàn / Móng / Mái / Cầu thang
  const boqMap = new Map();
  let totalConcreteVol = 0;
  function pushWork(code, qty, formulaPart, isEstimated, ifcTypes = [], splitLabel = '') {
    if (!code || qty <= 0) return;
    const norm = norms[code];
    if (!norm) return;
    const mapKey = splitLabel ? `${code}::${splitLabel}` : code;
    let row = boqMap.get(mapKey);
    if (!row) {
      row = {
        code,
        group: norm.group || '',
        mac: norm.mac || '',
        mo_ta: splitLabel ? `${norm.name} — [${splitLabel}]` : norm.name,
        don_vi: norm.unit,
        khoi_luong: 0,
        formulaParts: [],
        isEstimated: false,
        ifcTypes: new Set(),
      };
      boqMap.set(mapKey, row);
    }
    row.khoi_luong += qty;
    if (formulaPart) row.formulaParts.push(formulaPart);
    if (isEstimated) row.isEstimated = true;
    for (const t of ifcTypes) row.ifcTypes.add(t);
  }

  const concreteTypes = ['IFCFOOTING', 'IFCCOLUMN', 'IFCBEAM', 'IFCSLAB', 'IFCROOF', 'IFCSTAIR', 'IFCMEMBER', 'IFCPLATE'];
  const wallTypes = ['IFCWALL', 'IFCWALLSTANDARDCASE', 'IFCCURTAINWALL'];

  function extractSpecLabel(el) {
    let raw = String(el?.type || '').trim();
    if (!raw || /^(NOTDEFINED|USERDEFINED|ELEMENT|STANDARD)$/i.test(raw)) {
      raw = String(el?.name || '').trim();
    }
    raw = raw.replace(/:\d{3,}$/, '').trim();
    if (raw.includes(':')) {
      const parts = raw.split(':').map((s) => s.trim()).filter(Boolean);
      raw = parts.length > 1 ? parts.slice(1).join(':') : parts[0];
    }
    raw = raw.replace(/^BIM_[A-Z0-9]+-/i, '').trim();
    return raw || '';
  }

  function groupElementsBySpec(tp) {
    const els = elements.filter((e) => (e.ifcType || 'IFCUNKNOWN') === tp);
    const bySpec = new Map();
    for (const el of els) {
      const spec = extractSpecLabel(el) || IFC_VI_LABELS[tp] || tp;
      let g = bySpec.get(spec);
      if (!g) {
        g = { spec, count: 0, netVolume: 0, netArea: 0, qtoCount: 0, byStorey: new Map() };
        bySpec.set(spec, g);
      }
      const v = elemVol(el);
      const a = elemArea(el);
      g.count += 1;
      g.netVolume += v.val;
      g.netArea += a.val;
      if (v.fromQto || a.fromQto) g.qtoCount += 1;
      const stName = el.storey || 'Không phân tầng';
      const stRec = g.byStorey.get(stName) || { count: 0, vol: 0, area: 0 };
      stRec.count += 1;
      stRec.vol += v.val;
      stRec.area += a.val;
      g.byStorey.set(stName, stRec);
    }
    // Nếu 1 loại có quá nhiều tên biến thể (> 20), gộp gọn theo Tầng để bảng BOQ dễ đọc
    if (bySpec.size > 20) {
      const bySt = new Map();
      for (const el of els) {
        const spec = el.storey || (IFC_VI_LABELS[tp] || tp);
        let g = bySt.get(spec);
        if (!g) {
          g = { spec, count: 0, netVolume: 0, netArea: 0, qtoCount: 0, byStorey: new Map() };
          bySt.set(spec, g);
        }
        const v = elemVol(el);
        const a = elemArea(el);
        g.count += 1;
        g.netVolume += v.val;
        g.netArea += a.val;
        if (v.fromQto || a.fromQto) g.qtoCount += 1;
      }
      return [...bySt.values()];
    }
    return [...bySpec.values()];
  }

  function resolveWallThicknessM(el) {
    const txt = `${el?.type || ''} ${el?.name || ''}`;
    const m = /(?:^|[-_\s:])(\d{2,3})\s*mm\b/i.exec(txt) || /\bT\d+[-_](\d{2,3})\b/i.exec(txt);
    if (m) {
      const mm = Number(m[1]);
      if (mm >= 50 && mm <= 600) return mm / 1000;
    }
    const v = elemVol(el).val;
    const a = elemArea(el).val;
    if (v > 0 && a > 0) {
      const est = (2 * v) / a;
      if (est >= 0.05 && est <= 0.6) return est;
    }
    return 0.2;
  }

  function resolveOpeningAreaM2(el) {
    const oa = Number(el?.openingArea);
    if (Number.isFinite(oa) && oa > 0.05) return oa;
    const txt = `${el?.type || ''} ${el?.name || ''}`;
    const m = /(\d{3,4})\s*[xX×]\s*(\d{3,4})/.exec(txt);
    if (m) {
      const w = Number(m[1]) / 1000;
      const h = Number(m[2]) / 1000;
      if (w > 0.2 && w < 10 && h > 0.2 && h < 10) return w * h;
    }
    return 1.6;
  }

  function isTiledRoofSpec(tp, specText) {
    const s = String(specText || '');
    if (tp === 'IFCROOF') return !/BTCT|BE\s*TONG/i.test(s);
    if (tp === 'IFCSLAB') return /MAI[-_ ]?GACH|BASIC\s*ROOF|NGOI/i.test(s) && !/BTCT|BE\s*TONG/i.test(s);
    return false;
  }

  for (const st of typeStats.values()) {
    const tp = st.ifcType;
    const mp = mapping[tp] || {};
    const srcTag = st.qtoCount > 0 ? 'Qto IFC' : 'Mesh 3D';

    if (concreteTypes.includes(tp)) {
      const specGroups = groupElementsBySpec(tp);
      for (const sg of specGroups) {
        const isRoofTile = isTiledRoofSpec(tp, sg.spec);
        if (isRoofTile) {
          // Mái lợp ngói (AK.11200, đơn vị 100m²): không tính đổ bê tông hay ván khuôn
          const roofCode = norms['AK.11200'] ? 'AK.11200' : mp.main;
          const roofM2 = sg.netArea > 0 ? sg.netArea * 0.46 : sg.netVolume / 0.125;
          const roof100m2 = roofM2 / 100;
          if (roofCode && roof100m2 > 0) {
            pushWork(
              roofCode,
              roof100m2,
              `${sg.spec} (${sg.count} tấm · ${srcTag}): S mái = ${fmt3(roofM2)} m² = ${fmt3(roof100m2)} (100m²)`,
              false,
              [tp],
              `${sg.spec} (${sg.count} tấm)`
            );
          }
          continue;
        }

        const mainCode =
          tp === 'IFCROOF'
            ? mp.concrete || (norms['AF.12424'] ? 'AF.12424' : mp.main)
            : mp.main;
        const fwCode = mp.formwork;
        const storeySummary = [...sg.byStorey.entries()]
          .map(([k, v]) => `${k}: ${v.count} CK=${fmt3(v.vol)}m³`)
          .join(', ');

        // 1. Bê tông chia cụ thể theo từng chủng loại cấu kiện (C1, D1, D2, S1, S2...)
        if (mainCode && sg.netVolume > 0) {
          totalConcreteVol += sg.netVolume;
          pushWork(
            mainCode,
            sg.netVolume,
            `${sg.spec} (${sg.count} CK · ${srcTag}${storeySummary ? ` · ${storeySummary}` : ''}) = ${fmt3(sg.netVolume)} m³`,
            false,
            [tp],
            `${sg.spec} (${sg.count} CK)`
          );
        }
        // 1b. Bê tông lót móng M100 (B7.5) dày 10cm cho móng
        if (tp === 'IFCFOOTING' && mp.leanConcrete && sg.netVolume > 0) {
          const leanFootprint = sg.netArea > 0 ? sg.netArea * 0.3 : sg.netVolume / 0.45;
          const leanVol = leanFootprint * 0.1;
          if (leanVol > 0) {
            pushWork(
              mp.leanConcrete,
              leanVol,
              `${sg.spec} (${sg.count} CK): S đáy≈${fmt3(leanFootprint)} m² × 0,10m = ${fmt3(leanVol)} m³ [Lót móng M100]`,
              true,
              [tp],
              `${sg.spec} (Lót M100)`
            );
          }
        }
        // 2. Đào đất móng (nếu là móng)
        if (tp === 'IFCFOOTING' && mp.earthwork && sg.netVolume > 0) {
          const ewFactor = Number(qf.earthworkFactor) || 1.35;
          const ewVol = sg.netVolume * ewFactor;
          pushWork(
            mp.earthwork,
            ewVol,
            `${sg.spec} (${sg.count} CK): ${fmt3(sg.netVolume)} m³ × ${ewFactor} [ước tính hệ số]`,
            true,
            [tp],
            `${sg.spec} (${sg.count} CK)`
          );
        }
        // 3. Ván khuôn chia cụ thể theo từng chủng loại cấu kiện (đơn vị chuẩn ĐM: 100m²)
        if (fwCode && sg.netArea > 0) {
          const fwFactor = Number(formworkRatio[tp] ?? 0.75);
          const fwM2 = sg.netArea * fwFactor;
          const fw100m2 = fwM2 / 100;
          pushWork(
            fwCode,
            fw100m2,
            `${sg.spec}: S=${fmt3(sg.netArea)} m² × ${fwFactor} / 100 = ${fmt3(fw100m2)} (100m²) [ước tính hệ số]`,
            true,
            [tp],
            `${sg.spec} (${sg.count} CK)`
          );
        }
        // 4. Cốt thép ước tính theo hệ số kg/m³ (CHỈ khi mô hình chưa dựng thanh thép 3D)
        if (!hasRealRebar && mp.rebar && sg.netVolume > 0) {
          const sr = Number(steelRatio[tp] ?? 0);
          if (sr > 0) {
            const tons = (sg.netVolume * sr) / 1000;
            pushWork(
              mp.rebar,
              tons,
              `${sg.spec}: ${fmt3(sg.netVolume)} m³ × ${sr} kg/m³ / 1000 = ${fmt3(tons)} tấn [ước tính hệ số]`,
              true,
              [tp],
              `${sg.spec}`
            );
          }
        }
        // 5. Lát sàn
        if (tp === 'IFCSLAB' && mp.tile && sg.netArea > 0) {
          const tf = Number(qf.tileFactor) || 0.45;
          const tileArea = sg.netArea * tf;
          pushWork(
            mp.tile,
            tileArea,
            `${sg.spec} (${sg.count} CK): ${fmt3(sg.netArea)} m² × ${tf} = ${fmt3(tileArea)} m² [ước tính hệ số]`,
            true,
            [tp],
            `${sg.spec}`
          );
        }
      }
    } else if (wallTypes.includes(tp)) {
      // Đo tường xây bằng thể tích m³ và tách riêng tường <= 11cm (AE.22114) và > 11cm (AE.22214)
      const wallEls = elements.filter((e) => (e.ifcType || 'IFCUNKNOWN') === tp);
      let thinVol = 0, thinCnt = 0, thinSide = 0;
      let thickVol = 0, thickCnt = 0, thickSide = 0;
      for (const el of wallEls) {
        const v = elemVol(el).val;
        const thickM = resolveWallThicknessM(el);
        const sideArea = thickM > 0 ? v / thickM : 0;
        if (thickM <= 0.115) {
          thinVol += v;
          thinCnt += 1;
          thinSide += sideArea;
        } else {
          thickVol += v;
          thickCnt += 1;
          thickSide += sideArea;
        }
      }
      const thinCode = mp.thin || (norms['AE.22114'] ? 'AE.22114' : mp.main);
      const thickCode = mp.main || (norms['AE.22214'] ? 'AE.22214' : 'AE.73210');
      if (thinCode && thinVol > 0) {
        pushWork(
          thinCode,
          thinVol,
          `${tp} dày ≤10cm (${thinCnt} đoạn · ${srcTag} · ${fmt3(thinSide)} m² mặt tường) = ${fmt3(thinVol)} m³`,
          false,
          [tp],
          'Tường ≤10cm'
        );
      }
      if (thickCode && thickVol > 0) {
        pushWork(
          thickCode,
          thickVol,
          `${tp} dày >10cm (${thickCnt} đoạn · ${srcTag} · ${fmt3(thickSide)} m² mặt tường) = ${fmt3(thickVol)} m³`,
          false,
          [tp],
          'Tường >10cm'
        );
      }
      // Trát & Sơn tính theo 2 mặt đứng thực tế (V / bề dày × 2 mặt), không nhân đôi 6 mặt hộp Mesh
      const totalSideArea = thinSide + thickSide;
      if (mp.plaster && totalSideArea > 0) {
        const pf = Number(qf.plasterFactor) || 0.9;
        const pArea = totalSideArea * 2 * pf;
        pushWork(
          mp.plaster,
          pArea,
          `Trát 2 mặt ${tp}: ${fmt3(totalSideArea)} m² × 2 × ${pf} = ${fmt3(pArea)} m² [ước tính theo hệ số]`,
          true,
          [tp]
        );
      }
      if (mp.paint && totalSideArea > 0) {
        const paf = Number(qf.paintFactor) || 0.9;
        const paArea = totalSideArea * 2 * paf;
        pushWork(
          mp.paint,
          paArea,
          `Sơn 2 mặt ${tp}: ${fmt3(totalSideArea)} m² × 2 × ${paf} = ${fmt3(paArea)} m² [ước tính theo hệ số]`,
          true,
          [tp]
        );
      }
    } else if (tp === 'IFCREINFORCINGBAR' || tp === 'IFCREINFORCINGMESH') {
      // Tách riêng cốt thép theo từng đường kính Ø & mã định mức TT 12/2021 (AF.61411, AF.61711, AF.61421, AF.61532)
      const barsOfType = realRebarElements.filter((e) => e.ifcType === tp);
      const groups = new Map();
      for (const b of barsOfType) {
        let d = Math.round(Number(b.diameterMm) || 0);
        if (!d) {
          const mDia = /(\d+)\s*mm/i.exec(String(b.name || ''));
          if (mDia) d = Number(mDia[1]);
        }
        let normCode = mp.main || 'AF.61421';
        if (tp === 'IFCREINFORCINGMESH') {
          normCode = norms['AF.61711'] ? 'AF.61711' : normCode;
        } else if (d > 0 && d <= 8) {
          normCode = mp.d10_dai || (norms['AF.61411'] ? 'AF.61411' : normCode);
        } else if (d > 8 && d <= 11) {
          normCode = mp.d10_san || (norms['AF.61711'] ? 'AF.61711' : normCode);
        } else if (d > 11 && d <= 18) {
          normCode = mp.d18 || (norms['AF.61421'] ? 'AF.61421' : normCode);
        } else if (d > 18) {
          normCode = mp.d20 || (norms['AF.61532'] ? 'AF.61532' : normCode);
        }
        const diaLabel = d > 0 ? `Ø${d}` : 'Khác';
        const gKey = `${normCode}::${diaLabel}`;
        let g = groups.get(gKey);
        if (!g) {
          g = { normCode, diaLabel, d: d || 999, sets: 0, bars: 0, lenM: 0, kg: 0 };
          groups.set(gKey, g);
        }
        g.sets += 1;
        g.bars += Math.max(1, Number(b.barCount) || 1);
        g.lenM += Number(b.length) || 0;
        g.kg += (Number(b.volume) || 0) * STEEL_DENSITY_KG_M3;
      }
      for (const g of [...groups.values()].sort((a, b) => a.d - b.d)) {
        const tons = g.kg / 1000;
        if (tons <= 0) continue;
        pushWork(
          g.normCode,
          tons,
          `Đo thực tế ${g.diaLabel}: ${g.bars} thanh (${g.sets} nhóm · dài ${fmt3(g.lenM)}m) × 7.850 kg/m³ = ${fmt3(g.kg)} kg (${fmt3(tons)} tấn)`,
          false,
          [tp],
          g.diaLabel
        );
      }
    } else if (tp === 'IFCDOOR' || tp === 'IFCWINDOW') {
      const doorEls = elements.filter((e) => (e.ifcType || 'IFCUNKNOWN') === tp);
      const totalOpenM2 = doorEls.reduce((s, el) => s + resolveOpeningAreaM2(el), 0);
      const qty = norms[mp.main]?.unit === 'm²' ? totalOpenM2 : st.count;
      if (mp.main && qty > 0) {
        pushWork(
          mp.main,
          qty,
          `${tp}: ${st.count} bộ · Tổng S lỗ cửa (W×H) = ${fmt3(totalOpenM2)} m²`,
          false,
          [tp]
        );
      }
    }
  }

  // Tính chiết tính đơn giá & thành tiền từng công tác
  const bdCache = new Map();
  const getBreakdown = (code) => {
    if (!code || !norms[code]) return null;
    let bd = bdCache.get(code);
    if (!bd) {
      bd = computeUnitPriceBreakdown(norms[code], pricesData);
      bdCache.set(code, bd);
    }
    return bd;
  };

  const boq = [];
  let sumVL = 0;
  let sumNC = 0;
  let sumM = 0;

  for (const row of boqMap.values()) {
    const bd = getBreakdown(row.code);
    if (!bd) continue;

    const kl = round3(row.khoi_luong);
    const ttVL = Math.round(kl * bd.dgVL);
    const ttNC = Math.round(kl * bd.dgNC);
    const ttM = Math.round(kl * bd.dgM);
    const thanhTien = ttVL + ttNC + ttM;

    sumVL += ttVL;
    sumNC += ttNC;
    sumM += ttM;

    boq.push({
      ma: row.code,
      code: row.code,
      group: row.group,
      mac: row.mac || bd.mac || '',
      mo_ta: row.mo_ta,
      don_vi: row.don_vi,
      khoi_luong: kl,
      formulaNote: row.formulaParts.join(' ; '),
      isEstimated: row.isEstimated,
      ifcTypes: [...row.ifcTypes],
      dgVL: bd.dgVL,
      dgNC: bd.dgNC,
      dgM: bd.dgM,
      don_gia: bd.unitPrice,
      ttVL,
      ttNC,
      ttM,
      thanh_tien: thanhTien,
    });
  }

  // Đo bóc & dự toán chi tiết TỪNG CẤU KIỆN MỘT (từng cột C1/C2, từng dầm, từng sàn + ván khuôn riêng của cấu kiện đó)
  const elementQtoDetails = [];
  let elIdx = 0;
  for (const el of elements) {
    const tp = el.ifcType || 'IFCUNKNOWN';
    if (tp === 'IFCOPENINGELEMENT') continue;
    elIdx += 1;
    const mp = mapping[tp] || {};
    const vRes = elemVol(el);
    const aRes = elemArea(el);
    const lRes = elemLen(el);
    const vol = round3(vRes.val);
    const area = round3(aRes.val);
    const len = round3(lRes.val);

    const specStr = extractSpecLabel(el);
    const isRoofTile = isTiledRoofSpec(tp, specStr);

    let mainCode = mp.main || '';
    if (isRoofTile && norms['AK.11200']) mainCode = 'AK.11200';
    else if (tp === 'IFCROOF' && !isRoofTile) mainCode = mp.concrete || (norms['AF.12424'] ? 'AF.12424' : mp.main || '');
    else if (wallTypes.includes(tp)) {
      mainCode = resolveWallThicknessM(el) <= 0.115 ? (mp.thin || 'AE.22114') : (mp.main || 'AE.22214');
    } else if (tp === 'IFCREINFORCINGBAR' || tp === 'IFCREINFORCINGMESH') {
      let d = Math.round(Number(el.diameterMm) || 0);
      if (!d) {
        const md = /(\d+)\s*mm/i.exec(String(el.name || ''));
        if (md) d = Number(md[1]);
      }
      if (d > 0 && d <= 8) mainCode = mp.d10_dai || 'AF.61411';
      else if (d > 8 && d <= 11) mainCode = mp.d10_san || 'AF.61711';
      else if (d > 11 && d <= 18) mainCode = mp.d18 || 'AF.61421';
      else if (d > 18) mainCode = mp.d20 || 'AF.61532';
    }

    const bdMain = getBreakdown(mainCode);
    const fwCode = isRoofTile ? '' : mp.formwork || '';
    const bdFw = getBreakdown(fwCode);

    let mainQty = vol;
    let mainUnit = bdMain?.unit || 'm³';
    let steelKg = 0;
    let rebarCost = 0;

    if (tp === 'IFCREINFORCINGBAR' || tp === 'IFCREINFORCINGMESH') {
      steelKg = round3(vRes.val * STEEL_DENSITY_KG_M3);
      mainQty = round3(steelKg / 1000);
      mainUnit = 'tấn';
    } else if (isRoofTile) {
      const roofM2 = aRes.val > 0 ? aRes.val * 0.46 : vRes.val / 0.125;
      mainQty = Math.round((roofM2 / 100) * 10000) / 10000;
      mainUnit = '100m²';
    } else if (wallTypes.includes(tp)) {
      mainQty = vol;
      mainUnit = bdMain?.unit || 'm³';
      steelKg = hasRealRebar ? 0 : round3(vRes.val * (Number(steelRatio[tp]) || 0));
    } else if (tp === 'IFCDOOR' || tp === 'IFCWINDOW') {
      mainQty = bdMain?.unit === 'm²' ? round3(resolveOpeningAreaM2(el)) : 1;
      mainUnit = bdMain?.unit || 'm²';
    } else if (concreteTypes.includes(tp)) {
      mainQty = vol;
      mainUnit = bdMain?.unit || 'm³';
      if (!hasRealRebar) {
        steelKg = round3(vRes.val * (Number(steelRatio[tp]) || 0));
        const bdRb = getBreakdown(mp.rebar);
        rebarCost = bdRb && steelKg > 0 ? Math.round((steelKg / 1000) * bdRb.unitPrice) : 0;
      }
    }

    const fwFactor = !isRoofTile && fwCode && concreteTypes.includes(tp) ? Number(formworkRatio[tp] ?? 0) : 0;
    const formworkM2 = fwFactor > 0 ? round3(aRes.val * fwFactor) : 0;
    const formwork100m2 = formworkM2 > 0 ? Math.round((formworkM2 / 100) * 10000) / 10000 : 0;

    const mainCost = bdMain ? Math.round(mainQty * bdMain.unitPrice) : 0;
    const formworkCost = bdFw && formwork100m2 > 0 ? Math.round(formwork100m2 * bdFw.unitPrice) : 0;

    let extraCost = 0;
    if (tp === 'IFCFOOTING' && vol > 0) {
      if (mp.earthwork) {
        const bdEw = getBreakdown(mp.earthwork);
        if (bdEw) extraCost += Math.round(vol * (Number(qf.earthworkFactor) || 1.35) * bdEw.unitPrice);
      }
      if (mp.leanConcrete) {
        const bdLean = getBreakdown(mp.leanConcrete);
        const leanVolEl = area > 0 ? area * 0.3 * 0.1 : (vol / 0.45) * 0.1;
        if (bdLean && leanVolEl > 0) extraCost += Math.round(leanVolEl * bdLean.unitPrice);
      }
    }
    if (wallTypes.includes(tp) && vRes.val > 0) {
      const thickM = resolveWallThicknessM(el);
      const sideM2 = thickM > 0 ? vRes.val / thickM : 0;
      const bdPl = getBreakdown(mp.plaster);
      const bdPa = getBreakdown(mp.paint);
      if (bdPl) extraCost += Math.round(sideM2 * 2 * (Number(qf.plasterFactor) || 0.9) * bdPl.unitPrice);
      if (bdPa) extraCost += Math.round(sideM2 * 2 * (Number(qf.paintFactor) || 0.9) * bdPa.unitPrice);
    }
    if (tp === 'IFCSLAB' && !isRoofTile && mp.tile && area > 0) {
      const bdTi = getBreakdown(mp.tile);
      if (bdTi) extraCost += Math.round(area * (Number(qf.tileFactor) || 0.45) * bdTi.unitPrice);
    }

    const totalCost = mainCost + formworkCost + rebarCost + extraCost;
    const srcLabel = vRes.fromQto || aRes.fromQto ? 'Qto IFC' : 'Mesh 3D';
    const descParts = [];
    if (vol > 0) descParts.push(`V=${fmt3(vol)} m³ (${srcLabel})`);
    if (area > 0) descParts.push(`S=${fmt3(area)} m²`);
    if (formworkM2 > 0) descParts.push(`VK=${fmt3(area)}×${fwFactor}=${fmt3(formworkM2)} m² [ước tính hệ số]`);
    if (steelKg > 0 && (tp === 'IFCREINFORCINGBAR' || tp === 'IFCREINFORCINGMESH')) {
      descParts.push(`${Math.max(1, Number(el.barCount) || 1)} thanh · L=${fmt3(len)}m = ${fmt3(steelKg)} kg`);
    }

    elementQtoDetails.push({
      index: elIdx,
      expressID: el.expressID,
      globalId: el.globalId || '',
      name: el.name || '(không tên)',
      ifcType: tp,
      ifcLabel: IFC_VI_LABELS[tp] || tp,
      storey: el.storey || '',
      mainCode,
      mainMac: bdMain?.mac || '',
      mainName: bdMain?.name || tp,
      mainUnit,
      mainQty,
      netVolume: vol,
      netArea: area,
      length: len,
      formworkCode: fwCode,
      formworkM2,
      formwork100m2,
      steelKg,
      barCount: Number(el.barCount) || 0,
      diameterMm: Number(el.diameterMm) || 0,
      mainCost,
      formworkCost,
      totalCost,
      source: srcLabel,
      formulaNote: descParts.join(' · '),
    });
  }

  const unitBreakdowns = [...bdCache.values()];

  // Sắp xếp theo mã hiệu định mức
  boq.sort((a, b) => a.code.localeCompare(b.code) || a.mo_ta.localeCompare(b.mo_ta));
  unitBreakdowns.sort((a, b) => a.code.localeCompare(b.code));

  // Tổng hợp dự toán theo Nghị định 206/2026/NĐ-CP & Thông tư 36/2026/TT-BXD
  const pType = configData?.projectType || 'dan_dung';
  const preset = configData?.indirectRates?.[pType] || DEFAULT_CONFIG.indirectRates.dan_dung;
  const ratesUsed = configData?.customRates || preset;
  const cpcRate = Number(ratesUsed.cpc) || 0;
  const ntRate = Number(ratesUsed.nt) || 0;
  const kxdRate = Number(ratesUsed.kxd) || 0;
  const tlRate = Number(ratesUsed.tl) || 0;
  const vatRate = Number.isFinite(Number(configData?.vatRate)) ? Number(configData.vatRate) : 8;

  const T = sumVL + sumNC + sumM;
  const cpc = Math.round(T * (cpcRate / 100));
  const nt = Math.round(T * (ntRate / 100));
  const kxd = Math.round(T * (kxdRate / 100));
  const GT = cpc + nt + kxd;
  const TL = Math.round((T + GT) * (tlRate / 100));
  const G_truoc_thue = T + GT + TL;
  const GTGT = Math.round(G_truoc_thue * (vatRate / 100));
  const G_xd = G_truoc_thue + GTGT;

  const regionObj = pricesData?.regions?.[pricesData?.activeRegion] || { name: 'Mặc định' };

  return {
    hasRealRebar,
    realRebarCount: realRebarPhysicalCount,
    realRebarSets: realRebarElements.length,
    totalConcreteVol: round3(totalConcreteVol),
    qtoByType: [...typeStats.values()],
    elementQtoDetails,
    boq,
    unitBreakdowns,
    summary206: {
      legalBasis: `Nghị định 206/2026/NĐ-CP; Thông tư 36/2026/TT-BXD; ${normsData?.legalBasis || 'TT 12/2021 & 09/2024/TT-BXD'}`,
      priceBasis: `${pricesData?.announcementRef || 'Bảng giá địa phương'} — ${regionObj.name}`,
      projectType: pType,
      projectTypeLabel: preset.label,
      VL: sumVL,
      NC: sumNC,
      M: sumM,
      T,
      rates: { cpcRate, ntRate, kxdRate, tlRate, vatRate },
      cpc,
      nt,
      kxd,
      GT,
      TL,
      G_truoc_thue,
      GTGT,
      G_xd,
    },
  };
}

/** Import bảng giá VL/NC/M từ file Excel (.xlsx/.xls) hoặc CSV. */
export function importPricesFromBuffer(buffer, currentPrices) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new Error('File bảng giá không có sheet dữ liệu.');
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '' });
  if (rows.length < 2) throw new Error('File bảng giá phải có dòng tiêu đề và ít nhất 1 dòng dữ liệu.');

  const header = rows[0].map((h) => String(h || '').trim().toLowerCase());
  const colIdx = (keys) => header.findIndex((h) => keys.some((k) => h.includes(k)));
  const iId = colIdx(['mã', 'ma', 'id', 'code']);
  const iType = colIdx(['loại', 'loai', 'nhóm', 'nhom', 'type']);
  const iName = colIdx(['tên', 'ten', 'vật tư', 'vat tu', 'hạng mục', 'name']);
  const iUnit = colIdx(['đơn vị', 'don vi', 'đv', 'unit']);
  const iPrice = colIdx(['đơn giá', 'don gia', 'giá', 'gia', 'price']);

  if (iPrice < 0 || (iId < 0 && iName < 0)) {
    throw new Error('Không tìm thấy cột "Mã"/"Tên vật tư" và cột "Đơn giá" trong file.');
  }

  const next = structuredClone(currentPrices);
  const byId = new Map(next.items.map((it) => [it.id.toUpperCase(), it]));
  const byName = new Map(next.items.map((it) => [it.name.toLowerCase(), it]));

  let updatedCount = 0;
  let addedCount = 0;

  for (let r = 1; r < rows.length; r += 1) {
    const row = rows[r];
    if (!row || row.every((c) => String(c || '').trim() === '')) continue;
    const rawId = iId >= 0 ? String(row[iId] || '').trim() : '';
    const rawName = iName >= 0 ? String(row[iName] || '').trim() : '';
    const rawPrice = Number(String(row[iPrice] ?? '').replace(/[.,\s](?=\d{3}\b)/g, '').replace(',', '.'));
    if (!Number.isFinite(rawPrice) || rawPrice < 0) continue;

    let target = (rawId && byId.get(rawId.toUpperCase())) || (rawName && byName.get(rawName.toLowerCase()));
    if (target) {
      target.price = rawPrice;
      if (rawName) target.name = rawName;
      if (iUnit >= 0 && row[iUnit]) target.unit = String(row[iUnit]).trim();
      updatedCount += 1;
    } else if (rawId || rawName) {
      const rawType = iType >= 0 ? String(row[iType] || '').trim().toUpperCase() : 'VL';
      const type = ['VL', 'NC', 'M'].includes(rawType) ? rawType : 'VL';
      const id = rawId || `${type}_${Date.now()}_${r}`;
      const newItem = {
        id,
        type,
        name: rawName || id,
        unit: iUnit >= 0 && row[iUnit] ? String(row[iUnit]).trim() : 'đv',
        price: rawPrice,
      };
      next.items.push(newItem);
      byId.set(id.toUpperCase(), newItem);
      addedCount += 1;
    }
  }

  return { updatedCount, addedCount, prices: next };
}
