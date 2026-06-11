import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { convertFile, getAppSettings, saveAppSettings } from '../../services/tauriApi';
import { ConversionQueue } from './ConversionQueue';
import { ExecutionLog } from './ExecutionLog';
import { FileDropZone } from './FileDropZone';
import { MarkdownPreview } from './MarkdownPreview';
import type { AppSettings, ConversionJob, ConversionOptions } from './conversionTypes';

const UNSUPPORTED_INPUT_PATTERN = /^(https?:\/\/|data:|file:\/\/)/i;
const SECRET_PATTERN = /(sk-[A-Za-z0-9_-]{8,}|bearer\s+[A-Za-z0-9._-]+)/gi;
const USER_PROFILE_PATTERN = /C:\\Users\\[^\\\s]+/gi;

type MenuKey = '转换' | '上传' | '队列' | '预览' | '日志' | '统计' | '设置';

const MENU_ITEMS: { key: MenuKey; label: string; crumb: string }[] = [
  { key: '转换', label: '文档转换', crumb: '文档转换' },
  { key: '上传', label: '文件上传', crumb: '文件上传' },
  { key: '队列', label: '转换队列', crumb: '转换队列' },
  { key: '预览', label: '结果预览', crumb: '结果预览' },
  { key: '日志', label: '执行日志', crumb: '执行日志' },
  { key: '统计', label: '工作统计', crumb: '工作统计' },
  { key: '设置', label: '系统设置', crumb: '系统设置' },
];

const DEFAULT_CONVERSION_OPTIONS: ConversionOptions = {
  enablePlugins: false,
  enableOcr: false,
  llmApiKey: '',
  llmBaseUrl: '',
  llmModel: 'gpt-4o',
  llmPrompt: 'Extract all text from this image. Return ONLY the extracted text, preserving table structure when present.',
};

function createSettings(options: ConversionOptions): AppSettings {
  return {
    conversion: {
      enablePlugins: options.enablePlugins,
      enableOcr: options.enableOcr,
      llmApiKey: options.enableOcr ? options.llmApiKey ?? '' : '',
      llmBaseUrl: options.llmBaseUrl ?? '',
      llmModel: options.llmModel || DEFAULT_CONVERSION_OPTIONS.llmModel,
      llmPrompt: options.llmPrompt || DEFAULT_CONVERSION_OPTIONS.llmPrompt,
    },
  };
}

function settingsToJson(settings: AppSettings): string {
  return JSON.stringify(settings, null, 2);
}

function normalizeConversionOptions(options?: Partial<ConversionOptions>): ConversionOptions {
  return {
    enablePlugins: options?.enablePlugins ?? DEFAULT_CONVERSION_OPTIONS.enablePlugins,
    enableOcr: options?.enableOcr ?? DEFAULT_CONVERSION_OPTIONS.enableOcr,
    llmApiKey: options?.llmApiKey ?? DEFAULT_CONVERSION_OPTIONS.llmApiKey,
    llmBaseUrl: options?.llmBaseUrl ?? DEFAULT_CONVERSION_OPTIONS.llmBaseUrl,
    llmModel: options?.llmModel || DEFAULT_CONVERSION_OPTIONS.llmModel,
    llmPrompt: options?.llmPrompt || DEFAULT_CONVERSION_OPTIONS.llmPrompt,
  };
}

function parseSettingsJson(value: string): AppSettings {
  const parsed = JSON.parse(value) as Partial<AppSettings>;
  return createSettings(normalizeConversionOptions(parsed.conversion));
}

function fileNameFromPath(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function createJob(inputPath: string): ConversionJob {
  return {
    id: `${inputPath}-${crypto.randomUUID()}`,
    inputPath,
    fileName: fileNameFromPath(inputPath),
    status: 'pending',
    warnings: [],
  };
}

function createLog(message: string): string {
  return `${new Date().toLocaleTimeString()} · ${message}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getStringField(value: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const field = value[key];
    if (typeof field === 'string' && field.trim().length > 0) {
      return field;
    }
  }

  return undefined;
}

function stringifyUnknown(value: unknown): string {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(value, (_key, nestedValue: unknown) => {
      if (typeof nestedValue !== 'object' || nestedValue === null) {
        return nestedValue;
      }

      if (seen.has(nestedValue)) {
        return '[Circular]';
      }

      seen.add(nestedValue);
      return nestedValue;
    }) ?? String(value);
  } catch {
    return String(value);
  }
}

function sanitizeTechnicalMessage(message: string): string {
  return message
    .replace(SECRET_PATTERN, '[已脱敏]')
    .replace(USER_PROFILE_PATTERN, 'C:\\Users\\<用户>');
}

function getErrorMessage(error: unknown): Pick<ConversionJob, 'errorCode' | 'userMessage' | 'technicalMessage'> {
  if (error instanceof Error) {
    return {
      errorCode: 'UNKNOWN_ERROR',
      userMessage: '转换失败，请换一个文件再试。',
      technicalMessage: sanitizeTechnicalMessage(error.message),
    };
  }

  if (!isRecord(error)) {
    return {
      errorCode: 'UNKNOWN_ERROR',
      userMessage: '转换失败，请换一个文件再试。',
      technicalMessage: sanitizeTechnicalMessage(String(error)),
    };
  }

  return {
    errorCode: getStringField(error, ['code']) ?? 'UNKNOWN_ERROR',
    userMessage: getStringField(error, ['user_message', 'userMessage']) ?? '转换失败，请换一个文件再试。',
    technicalMessage: sanitizeTechnicalMessage(
      getStringField(error, ['technical_message', 'technicalMessage']) ?? stringifyUnknown(error),
    ),
  };
}

function isUnsupportedInputPath(path: string): boolean {
  return UNSUPPORTED_INPUT_PATTERN.test(path.trim());
}

function getCurrentCrumb(menuKey: MenuKey): string {
  return MENU_ITEMS.find((item) => item.key === menuKey)?.crumb ?? '文档转换';
}

function getConversionModeLabel(options: ConversionOptions): string {
  if (options.enableOcr) {
    return `OCR 识别已启用，模型 ${options.llmModel ?? '未设置'}`;
  }
  if (options.enablePlugins) {
    return '本机插件库已启用，OCR 未启用';
  }
  return '内置转换器模式，OCR 未启用';
}

export function ConversionPage() {
  const [jobs, setJobs] = useState<ConversionJob[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string>();
  const [isConverting, setIsConverting] = useState(false);
  const [statusMessage, setStatusMessage] = useState('等待选择文件');
  const [logs, setLogs] = useState<string[]>([createLog('工作台已就绪，等待选择文件。')]);
  const [menuKey, setMenuKey] = useState<MenuKey>('转换');
  const [enablePlugins, setEnablePlugins] = useState(false);
  const [enableOcr, setEnableOcr] = useState(false);
  const [llmApiKey, setLlmApiKey] = useState('');
  const [llmBaseUrl, setLlmBaseUrl] = useState('');
  const [llmModel, setLlmModel] = useState('gpt-4o');
  const [llmPrompt, setLlmPrompt] = useState('Extract all text from this image. Return ONLY the extracted text, preserving table structure when present.');
  const [settingsJson, setSettingsJson] = useState(settingsToJson(createSettings(DEFAULT_CONVERSION_OPTIONS)));
  const [settingsPath, setSettingsPath] = useState('等待读取 settings.json');
  const [settingsMessage, setSettingsMessage] = useState('启动时会自动读取 settings.json。');
  const [settingsError, setSettingsError] = useState('');
  const isConvertingRef = useRef(false);

  const selectedJob = useMemo(
    () => jobs.find((job) => job.id === selectedJobId) ?? jobs.find((job) => job.status === 'success') ?? jobs[0],
    [jobs, selectedJobId],
  );

  const queueStats = useMemo(() => {
    const success = jobs.filter((job) => job.status === 'success').length;
    const failed = jobs.filter((job) => job.status === 'failed').length;
    const pending = jobs.filter((job) => job.status === 'pending').length;
    const converting = jobs.filter((job) => job.status === 'converting').length;
    return { success, failed, pending, converting, total: jobs.length };
  }, [jobs]);

  const hasConvertibleJobs = useMemo(
    () => jobs.some((job) => job.status === 'pending' || job.status === 'failed'),
    [jobs],
  );

  const ocrReady = !enableOcr || (llmApiKey.trim().length > 0 && llmModel.trim().length > 0);

  const conversionOptions = useMemo<ConversionOptions>(() => ({
    enablePlugins,
    enableOcr,
    llmApiKey: enableOcr ? llmApiKey.trim() : undefined,
    llmBaseUrl: enableOcr ? llmBaseUrl.trim() || undefined : undefined,
    llmModel: enableOcr ? llmModel.trim() : undefined,
    llmPrompt: enableOcr ? llmPrompt.trim() || undefined : undefined,
  }), [enableOcr, enablePlugins, llmApiKey, llmBaseUrl, llmModel, llmPrompt]);

  const currentCrumb = getCurrentCrumb(menuKey);

  const pushLog = useCallback((message: string) => {
    setLogs((currentLogs) => [...currentLogs, createLog(message)]);
  }, []);

  const updateStatus = useCallback((message: string) => {
    setStatusMessage(message);
    pushLog(message);
  }, [pushLog]);

  const applyConversionOptions = useCallback((options: ConversionOptions) => {
    setEnablePlugins(options.enablePlugins);
    setEnableOcr(options.enableOcr);
    setLlmApiKey(options.llmApiKey ?? '');
    setLlmBaseUrl(options.llmBaseUrl ?? '');
    setLlmModel(options.llmModel || DEFAULT_CONVERSION_OPTIONS.llmModel || 'gpt-4o');
    setLlmPrompt(options.llmPrompt || DEFAULT_CONVERSION_OPTIONS.llmPrompt || '');
  }, []);

  useEffect(() => {
    let isMounted = true;

    getAppSettings()
      .then((response) => {
        if (!isMounted) {
          return;
        }
        const normalized = createSettings(normalizeConversionOptions(response.settings.conversion));
        setSettingsJson(settingsToJson(normalized));
        setSettingsPath(response.configPath);
        setSettingsMessage('已读取 settings.json。');
        setSettingsError('');
        applyConversionOptions(normalized.conversion);
        pushLog(`配置: 已读取 settings.json -> ${response.configPath}`);
      })
      .catch((error) => {
        if (!isMounted) {
          return;
        }
        const fallback = createSettings(DEFAULT_CONVERSION_OPTIONS);
        setSettingsJson(settingsToJson(fallback));
        setSettingsMessage('未能读取 settings.json，当前使用默认配置。');
        setSettingsError(String(error));
        applyConversionOptions(fallback.conversion);
        pushLog(`配置: settings.json 读取失败，使用默认配置。${String(error)}`);
      });

    return () => {
      isMounted = false;
    };
  }, [applyConversionOptions, pushLog]);

  const addFiles = useCallback((paths: string[]) => {
    const acceptedPaths = paths.filter((path) => !isUnsupportedInputPath(path));
    const rejectedCount = paths.length - acceptedPaths.length;

    if (acceptedPaths.length === 0) {
      updateStatus(rejectedCount > 0 ? '已拒绝 URI 输入，请选择本地磁盘文件。' : '没有读取到文件路径，请使用"选择文件"。');
      return;
    }

    const nextJobs = acceptedPaths.map(createJob);
    setJobs((currentJobs) => [...currentJobs, ...nextJobs]);
    setSelectedJobId((currentSelected) => currentSelected ?? nextJobs[0]?.id);
    updateStatus(rejectedCount > 0
      ? `已添加 ${nextJobs.length} 个本地文件，拒绝 ${rejectedCount} 个 URI 输入。`
      : `已添加 ${nextJobs.length} 个文件。`);
  }, [updateStatus]);

  const convertPendingJobs = useCallback(async () => {
    if (isConvertingRef.current) {
      return;
    }

    const pendingJobs = jobs.filter((job) => job.status === 'pending' || job.status === 'failed');
    if (pendingJobs.length === 0) {
      updateStatus('没有待转换或失败待重试的任务。');
      return;
    }

    if (!ocrReady) {
      updateStatus('OCR 已启用，请先在系统设置中填写 API 密钥和视觉模型。');
      setMenuKey('设置');
      return;
    }

    isConvertingRef.current = true;
    setIsConverting(true);
    try {
      updateStatus(`开始转换队列，共 ${pendingJobs.length} 个任务。`);
      updateStatus(`转换模式：${getConversionModeLabel(conversionOptions)}。`);

      for (const job of pendingJobs) {
        updateStatus(`校验本地文件：${job.fileName}`);
        setJobs((currentJobs) => currentJobs.map((item) => item.id === job.id ? { ...item, status: 'converting' } : item));
        try {
          updateStatus(`提取文档内容：${job.fileName}`);
          if (conversionOptions.enableOcr) {
            updateStatus(`OCR 识别：已启用 markitdown-ocr，准备识别文档图片内容。`);
          } else {
            updateStatus(`OCR 识别：未启用，跳过图片文字识别。`);
          }
          updateStatus(`Markdown 优化：清理导航噪声、UUID、页码和空白结构。`);
          const response = await convertFile(job.inputPath, conversionOptions);
          response.warnings.forEach((warning) => updateStatus(warning));
          setJobs((currentJobs) => currentJobs.map((item) => item.id === job.id ? {
            ...item,
            status: 'success',
            outputPath: response.markdownPath,
            markdown: response.markdown,
            title: response.title,
            warnings: response.warnings,
            errorCode: undefined,
            userMessage: undefined,
            technicalMessage: undefined,
          } : item));
          setSelectedJobId(job.id);
          updateStatus(`${job.fileName} 转换成功，输出：${response.markdownPath}`);
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          setJobs((currentJobs) => currentJobs.map((item) => item.id === job.id ? {
            ...item,
            status: 'failed',
            ...errorMessage,
          } : item));
          setSelectedJobId(job.id);
          updateStatus(`${job.fileName} 转换失败：${errorMessage.userMessage}`);
        }
      }
    } finally {
      isConvertingRef.current = false;
      setIsConverting(false);
    }
  }, [conversionOptions, jobs, ocrReady, updateStatus]);

  const clearJobs = useCallback(() => {
    setJobs([]);
    setSelectedJobId(undefined);
    updateStatus('已清空任务列表。');
  }, [updateStatus]);

  const saveSettingsJson = useCallback(async () => {
    try {
      const nextSettings = parseSettingsJson(settingsJson);
      const response = await saveAppSettings(nextSettings);
      setSettingsJson(settingsToJson(response.settings));
      setSettingsPath(response.configPath);
      setSettingsMessage('settings.json 已保存，并已应用到当前转换流程。');
      setSettingsError('');
      applyConversionOptions(response.settings.conversion);
      updateStatus(`配置已保存：${response.configPath}`);
    } catch (error) {
      setSettingsError(String(error));
      setSettingsMessage('settings.json 保存失败，请检查 JSON 格式或配置目录权限。');
      updateStatus(`配置保存失败：${String(error)}`);
    }
  }, [applyConversionOptions, settingsJson, updateStatus]);

  const renderContent = () => {
    switch (menuKey) {
      case '转换':
        return (
          <div className="content-page">
            <section className="content-hero surface-panel">
              <p className="eyebrow">文档架构工作台</p>
              <h2>将本地文档转换为结构化 Markdown</h2>
              <p className="content-hero__desc">
                支持 PDF、Office、HTML、CSV、JSON、XML 等常见格式，转换在本地 sidecar 中完成，无需联网。
              </p>
              <div className="content-hero__rules">
                <div className="local-rules" aria-label="安全规则">
                  <span>只处理本地磁盘文件</span>
                  <span>{enablePlugins || enableOcr ? '按设置启用插件' : '默认不启用插件或云端'}</span>
                  <span>{enableOcr ? `OCR 已启用 · ${llmModel || '未设置模型'}` : 'OCR 未启用'}</span>
                  <span>自动避开覆盖写入</span>
                </div>
              </div>
            </section>

            <FileDropZone onFilesSelected={addFiles} onError={updateStatus} />

            <section className="control-panel surface-panel" aria-label="转换操作">
              <p className="eyebrow">转换控制</p>
              <div className="action-stack">
                <button className="primary-action" type="button" disabled={!hasConvertibleJobs || isConverting} onClick={convertPendingJobs}>
                  <span className="button-glyph" aria-hidden="true" />
                  {isConverting ? '正在转换队列' : '开始转换'}
                </button>
                <button className="secondary-action" type="button" disabled={isConverting || jobs.length === 0} onClick={clearJobs}>
                  清空列表
                </button>
              </div>
              <p className="sr-status" role="status" aria-live="polite">{statusMessage}</p>
            </section>

            <section className="stats-panel surface-panel" aria-label="当前队列统计">
              <div className="panel-heading panel-heading--compact">
                <p className="eyebrow">运行状态</p>
                <h2>{queueStats.total === 0 ? '队列空闲' : `${queueStats.total} 个任务`}</h2>
              </div>
              <dl className="metric-grid metric-grid--compact">
                <div>
                  <dt>成功</dt>
                  <dd>{queueStats.success}</dd>
                </div>
                <div>
                  <dt>待处理</dt>
                  <dd>{queueStats.pending}</dd>
                </div>
                <div>
                  <dt>转换中</dt>
                  <dd>{queueStats.converting}</dd>
                </div>
                <div>
                  <dt>失败</dt>
                  <dd>{queueStats.failed}</dd>
                </div>
              </dl>
            </section>
          </div>
        );

      case '上传':
        return (
          <div className="content-page">
            <FileDropZone onFilesSelected={addFiles} onError={updateStatus} />
          </div>
        );

      case '队列':
        return (
          <div className="content-page content-page--full">
            <ConversionQueue jobs={jobs} selectedJobId={selectedJob?.id} onSelectJob={setSelectedJobId} />
          </div>
        );

      case '预览':
        return (
          <div className="content-page content-page--full">
            <MarkdownPreview job={selectedJob} />
          </div>
        );

      case '日志':
        return (
          <div className="content-page content-page--full">
            <ExecutionLog logs={logs} />
          </div>
        );

      case '统计':
        return (
          <div className="content-page">
            <section className="stats-panel surface-panel" aria-label="工作统计详情">
              <div className="panel-heading panel-heading--compact">
                <p className="eyebrow">运行状态</p>
                <h2>{queueStats.total === 0 ? '队列空闲' : `${queueStats.total} 个任务`}</h2>
              </div>
              <dl className="metric-grid metric-grid--compact">
                <div>
                  <dt>成功</dt>
                  <dd>{queueStats.success}</dd>
                </div>
                <div>
                  <dt>待处理</dt>
                  <dd>{queueStats.pending}</dd>
                </div>
                <div>
                  <dt>转换中</dt>
                  <dd>{queueStats.converting}</dd>
                </div>
                <div>
                  <dt>失败</dt>
                  <dd>{queueStats.failed}</dd>
                </div>
              </dl>
            </section>

            <section className="control-panel surface-panel" aria-label="转换操作">
              <p className="eyebrow">转换控制</p>
              <div className="action-stack">
                <button className="primary-action" type="button" disabled={!hasConvertibleJobs || isConverting} onClick={convertPendingJobs}>
                  <span className="button-glyph" aria-hidden="true" />
                  {isConverting ? '正在转换队列' : '开始转换'}
                </button>
                <button className="secondary-action" type="button" disabled={isConverting || jobs.length === 0} onClick={clearJobs}>
                  清空列表
                </button>
              </div>
              <p className="sr-status" role="status" aria-live="polite">{statusMessage}</p>
            </section>
          </div>
        );

      case '设置':
        return (
          <div className="content-page">
            <section className="key-panel surface-panel" aria-labelledby="settings-heading">
              <div>
                <p className="eyebrow">系统设置</p>
                <h2 id="settings-heading">settings.json</h2>
              </div>
              <p className="key-helper">软件配置统一以 JSON 展示和保存。启动时自动读取此文件；保存后立即应用到当前转换流程。</p>
              <label className="key-field">
                <span>配置文件路径</span>
                <input type="text" value={settingsPath} readOnly />
              </label>
              <label className="key-field">
                <span>JSON 配置</span>
                <textarea
                  className="config-json-editor"
                  value={settingsJson}
                  onChange={(event) => setSettingsJson(event.currentTarget.value)}
                  spellCheck={false}
                />
              </label>
              <div className="settings-actions">
                <button className="primary-action" type="button" onClick={saveSettingsJson}>
                  保存 settings.json
                </button>
                <button
                  className="secondary-action"
                  type="button"
                  onClick={() => {
                    const defaults = createSettings(DEFAULT_CONVERSION_OPTIONS);
                    setSettingsJson(settingsToJson(defaults));
                    setSettingsMessage('已恢复默认 JSON，点击保存后写入 settings.json。');
                    setSettingsError('');
                  }}
                >
                  恢复默认 JSON
                </button>
              </div>
              <p className="key-helper">{settingsMessage}</p>
              {!ocrReady ? <p className="settings-warning" role="alert">启用 OCR 后必须填写 API 密钥和视觉模型。</p> : null}
              {settingsError ? <p className="settings-warning" role="alert">{settingsError}</p> : null}
            </section>

            <section className="surface-panel" aria-label="隐私与安全说明" style={{ padding: 14 }}>
              <p className="eyebrow">隐私与安全</p>
              <p className="key-helper">默认离线转换不会上传文件。JSON 中 `enablePlugins=true` 会加载本机已安装插件；`enableOcr=true` 会把图片内容发送给你配置的视觉模型服务。</p>
              <div className="privacy-badge" style={{ marginTop: 12 }}>
                <span className="badge-dot" aria-hidden="true" />
                默认离线、本地优先
              </div>
            </section>
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <main className="menu-shell">
      <header className="menu-header" aria-label="页面标题">
        <div className="brand-lockup">
          <span className="brand-mark" aria-hidden="true">
            <span />
          </span>
          <div>
            <p className="eyebrow">MarkItDown 桌面版</p>
            <h1>文档架构工作台</h1>
          </div>
        </div>
      </header>

      <nav className="breadcrumb-bar" aria-label="面包屑导航">
        <span className="breadcrumb-home">文档转换</span>
        <span className="breadcrumb-sep" aria-hidden="true">›</span>
        <span className="breadcrumb-current">{currentCrumb}</span>
      </nav>

      <div className="menu-layout">
        <aside className="menu-sidebar" aria-label="功能菜单">
          <nav className="menu-list surface-panel" aria-label="主导航">
            {MENU_ITEMS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={item.key === menuKey ? 'menu-item menu-item--active' : 'menu-item'}
                aria-current={item.key === menuKey ? 'page' : undefined}
                onClick={() => setMenuKey(item.key)}
              >
                {item.label}
              </button>
            ))}
          </nav>
        </aside>

        <section className="menu-content" aria-label={`${currentCrumb}内容区域`}>
          {renderContent()}
        </section>
      </div>
    </main>
  );
}
