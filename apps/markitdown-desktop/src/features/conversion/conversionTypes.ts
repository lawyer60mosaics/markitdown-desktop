export type ConversionStatus = 'pending' | 'converting' | 'success' | 'failed' | 'cancelled';

export interface ConversionJob {
  id: string;
  inputPath: string;
  fileName: string;
  status: ConversionStatus;
  outputPath?: string;
  markdown?: string;
  title?: string | null;
  warnings: string[];
  errorCode?: string;
  userMessage?: string;
  technicalMessage?: string;
}

export interface ConvertResponse {
  markdownPath: string;
  markdown: string;
  title: string | null;
  warnings: string[];
}

export interface ConversionOptions {
  enablePlugins: boolean;
  enableOcr: boolean;
  llmApiKey?: string;
  llmBaseUrl?: string;
  llmModel?: string;
  llmPrompt?: string;
}

export interface AppSettings {
  conversion: ConversionOptions;
}

export interface SettingsResponse {
  settings: AppSettings;
  configPath: string;
}

export interface ConvertError {
  code: string;
  user_message?: string;
  userMessage?: string;
  technical_message?: string;
  technicalMessage?: string;
}
