// Đọc file IFC bằng web-ifc: lấy element, không gian (tầng), geometry và khối lượng.
import fs from 'node:fs';
import { IfcAPI } from 'web-ifc';
import { getLengthUnitScale, readLengthUnit } from '../client/src/core/units.js';
import { readElementGeometry } from '../client/src/ifc/geometryReader.js';
import { TYPE_LIST, TYPE_NAMES } from '../client/src/ifc/types.js';
import { buildSpatialMap } from '../client/src/ifc/spatial.js';

export { getLengthUnitScale, TYPE_LIST as TRACKED_TYPES };

/** Trích khối lượng từ các property set (Qto_*, Pset_*) nếu có. */
export function extractPsetQuantities(psets) {
  const out = {};
  if (!Array.isArray(psets)) return out;
  for (const pset of psets) {
    const psetName = typeof pset.Name === 'string' ? pset.Name : pset.Name?.value;
    const props = pset.HasProperties || pset.HasPropertySets || [];
    for (const prop of props) {
      const name = typeof prop.Name === 'string' ? prop.Name : prop.Name?.value;
      const nominal = prop.NominalValue;
      const value = typeof nominal === 'object' && nominal !== null ? nominal.value : nominal;
      if (typeof value === 'number' && name) {
        out[`${psetName}.${name}`] = value;
      }
    }
  }
  return out;
}

/**
 * Parse file IFC thành danh sách element kèm khối lượng.
 * @param {string} filePath đường dẫn file .ifc
 * @param {{wasmPath?: string}} [opts]
 * @returns {Promise<{elements: Array, tree: object, lengthUnitScale: number, summary: object}>}
 */
export async function parseIFC(filePath, opts = {}) {
  const api = new IfcAPI();
  if (opts.wasmPath) api.SetWasmPath(opts.wasmPath, true);
  await api.Init();

  const buffer = new Uint8Array(fs.readFileSync(filePath));
  const modelID = api.OpenModel(buffer);

  try {
    const lengthUnit = readLengthUnit(api, modelID);
    const lengthUnitScale = getLengthUnitScale(api, modelID);
    const tree = await api.properties.getSpatialStructure(modelID, true);
    const spatialMap = buildSpatialMap(tree);

    const elements = [];
    const seen = new Set();

    for (const type of TYPE_LIST) {
      const ids = api.GetLineIDsWithType(modelID, type, true);
      for (let i = 0; i < ids.size(); i++) {
        const expressID = ids.get(i);
        if (seen.has(expressID)) continue;
        seen.add(expressID);

        let line;
        try {
          line = api.GetLine(modelID, expressID);
        } catch {
          continue;
        }
        if (!line) continue;

        const spatial = spatialMap.get(expressID) || { storey: '', path: [] };
        const { volume, area, bbox } = readElementGeometry(api, modelID, expressID, lengthUnitScale);
        const psets = await api.properties.getPropertySets(modelID, expressID, true);
        const psetQuantities = extractPsetQuantities(psets);

        elements.push({
          expressID,
          globalId: line.GlobalId?.value ?? null,
          ifcType: TYPE_NAMES.get(type) || 'IFCUNKNOWN',
          ifcTypeValue: type,
          name: line.Name?.value ?? '',
          description: line.Description?.value ?? '',
          type: line.ObjectType?.value ?? line.PredefinedType?.value ?? '',
          material: '',
          storey: spatial.storey,
          storeyPath: spatial.path.join('/'),
          volume,
          area,
          bbox,
          psetQuantities,
        });
      }
    }

    const summary = {
      file: filePath,
      elementCount: elements.length,
      lengthUnitScale,
      lengthUnit,
      totalVolume: elements.reduce((s, e) => s + e.volume, 0),
      totalArea: elements.reduce((s, e) => s + e.area, 0),
    };

    return { elements, tree, lengthUnitScale, lengthUnit, summary };
  } finally {
    api.CloseModel(modelID);
  }
}
