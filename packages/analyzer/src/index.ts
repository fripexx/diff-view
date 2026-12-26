export {
  CONFIG_FILE,
  loadConfig,
  presetConfig,
  type ArchitectureConfig,
} from './config.js';
export { fsdPreset, presets, type ArchitecturePreset } from './preset.js';
export { review, reviewSchema, type Review, type ReviewOptions } from './review.js';
export { scan, type ScanOptions } from './scan.js';
export { DEFAULT_EXCLUDES, IGNORE_FILE } from './walk.js';
