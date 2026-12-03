// Cấu hình đường dẫn dữ liệu ứng dụng IFC 4D/5D Studio.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const BASE_DIR = path.join(ROOT_DIR, 'bim tc');
export const UPLOAD_DIR = path.join(BASE_DIR, 'uploads');
export const DATA_DIR = path.join(BASE_DIR, 'data');
export const OUTPUT_DIR = path.join(BASE_DIR, 'output');
export const MODELS_DIR = path.join(BASE_DIR, 'models');
export const RATE_FILE = path.join(DATA_DIR, 'don_gia.json');
export const NORMS_FILE = path.join(DATA_DIR, 'norms.json');
export const PRICES_FILE = path.join(DATA_DIR, 'prices.json');
export const ESTIMATE_CONFIG_FILE = path.join(DATA_DIR, 'estimate_config.json');
export const SCHEDULE_FILE = path.join(DATA_DIR, 'tien_do.json');
export const METHODS_DIR = path.join(DATA_DIR, 'phuong_phap');
export const METHODS_FILE = path.join(DATA_DIR, 'phuong_phap.json');
export const BCF_FILE = path.join(DATA_DIR, 'bcf_topics.json');
export const BCF_SNAPSHOT_DIR = path.join(DATA_DIR, 'bcf_snapshots');
export const SAMPLE_IFC = path.join(BASE_DIR, 'cong_trinh_mau.ifc');
export const PORT = Number(process.env.PORT || 3000);
