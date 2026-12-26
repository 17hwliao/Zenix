export type LxPreset = {
  key: string;
  name: string;
  description: string;
  url?: string;
};

// Zenix ships with zero preinstalled or recommended third-party music source URLs.
// Users may import local audio files or self-hosted / user-supplied Zenix plugins manually.
export const LX_PRESETS: LxPreset[] = [];

export function getPresetUrls(preset: LxPreset): string[] {
  return preset.url ? [preset.url] : [];
}

export function presetMatchesOrigin(preset: LxPreset, label: string): boolean {
  return Boolean(preset.url) && preset.url === label;
}
