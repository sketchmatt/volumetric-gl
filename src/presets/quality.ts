import presetData from './presets.json';

export interface QualityPreset {
  label: string;
  steps: number;
  maxDistance: number;
  temporalBlend: number;
  resolutionScale: number;
}

export type PresetName = keyof typeof presetData;

export const QUALITY_PRESETS: Record<PresetName, QualityPreset> = presetData;

export function listPresetNames(): PresetName[] {
  return Object.keys(QUALITY_PRESETS) as PresetName[];
}

export function getQualityPreset(name: string): QualityPreset {
  if (!(name in QUALITY_PRESETS)) {
    throw new Error(
      `Unknown quality preset "${name}". Expected one of: ${listPresetNames().join(', ')}`,
    );
  }
  return QUALITY_PRESETS[name as PresetName];
}
