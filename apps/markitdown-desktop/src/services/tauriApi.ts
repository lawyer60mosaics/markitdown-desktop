import { invoke } from '@tauri-apps/api/core';
import type { AppSettings, ConversionOptions, ConvertResponse, SettingsResponse } from '../features/conversion/conversionTypes';

export async function convertFile(inputPath: string, options?: ConversionOptions): Promise<ConvertResponse> {
  return invoke<ConvertResponse>('convert_file', { inputPath, options });
}

export async function getAppSettings(): Promise<SettingsResponse> {
  return invoke<SettingsResponse>('get_app_settings');
}

export async function saveAppSettings(settings: AppSettings): Promise<SettingsResponse> {
  return invoke<SettingsResponse>('save_app_settings', { settings });
}
