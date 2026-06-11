import { open } from '@tauri-apps/plugin-dialog';
import { useEffect } from 'react';

interface FileDropZoneProps {
  onFilesSelected: (paths: string[]) => void;
  onError: (message: string) => void;
}

export function FileDropZone({ onFilesSelected, onError }: FileDropZoneProps) {
  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) {
      return;
    }

    let isMounted = true;
    let cleanup: (() => void) | undefined;

    import('@tauri-apps/api/webview')
      .then(({ getCurrentWebview }) => getCurrentWebview().onDragDropEvent((event) => {
        if (event.payload.type === 'drop') {
          onFilesSelected(event.payload.paths);
        }
      }))
      .then((unlisten) => {
        if (isMounted) {
          cleanup = unlisten;
          return;
        }
        unlisten();
      })
      .catch((error) => {
        onError(`初始化拖拽监听失败：${String(error)}`);
      });

    return () => {
      isMounted = false;
      cleanup?.();
    };
  }, [onError, onFilesSelected]);

  async function selectFiles() {
    try {
      const selected = await open({ multiple: true, directory: false });
      if (Array.isArray(selected)) {
        onFilesSelected(selected);
      } else if (selected) {
        onFilesSelected([selected]);
      }
    } catch (error) {
      if (!('__TAURI_INTERNALS__' in window)) {
        onError('浏览器预览模式无法打开系统文件选择器，请在桌面应用中选择文件。');
        return;
      }
      onError(`打开文件选择器失败：${String(error)}`);
    }
  }

  return (
    <section className="drop-zone" aria-label="文件拖拽区域">
      <div className="drop-zone__grid" aria-hidden="true" />
      <div className="drop-zone__content">
        <p className="eyebrow">新建文档</p>
        <h2>上传本地文件</h2>
        <p>
          拖入 PDF、Office、HTML、CSV、JSON、XML 等本地文件，由本机 sidecar 转换为 Markdown。
        </p>
        <button className="file-button" type="button" onClick={selectFiles}>
          <span className="button-glyph" aria-hidden="true" />
          选择文件
        </button>
      </div>
      <div className="format-strip" aria-label="支持格式">
        <span>PDF</span>
        <span>DOCX</span>
        <span>XLSX</span>
        <span>PPTX</span>
        <span>HTML</span>
      </div>
    </section>
  );
}
