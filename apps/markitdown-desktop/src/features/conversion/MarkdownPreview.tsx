import type { ConversionJob } from './conversionTypes';

interface MarkdownPreviewProps {
  job?: ConversionJob;
}

const statusLabels: Record<ConversionJob['status'], string> = {
  pending: '等待中',
  converting: '转换中',
  success: '成功',
  failed: '失败',
  cancelled: '已取消',
};

export function MarkdownPreview({ job }: MarkdownPreviewProps) {
  return (
    <section className="preview-panel surface-panel" aria-labelledby="preview-heading">
      <div className="panel-heading panel-heading--row">
        <div>
          <p className="eyebrow">内容预览</p>
          <h2 id="preview-heading">Markdown 预览</h2>
        </div>
        {job?.status ? <span className={`preview-state preview-state--${job.status}`}>{statusLabels[job.status]}</span> : null}
      </div>
      {!job ? (
        <div className="empty-state preview-placeholder">
          <strong>等待转换结果</strong>
          <span>选择文件并开始转换后，Markdown 会显示在这个预览区。</span>
        </div>
      ) : job.status === 'failed' ? (
        <div className="error-box" role="alert">
          <strong>{job.userMessage}</strong>
          <span>你可以重新选择文件，或展开查看技术详情。</span>
          {job.technicalMessage ? <details><summary>查看技术详情</summary><pre>{job.technicalMessage}</pre></details> : null}
        </div>
      ) : job.markdown ? (
        <>
          {job.warnings.length > 0 ? (
            <div className="preview-warnings" aria-label="转换摘要">
              {job.warnings.map((warning) => (
                <span key={warning}>{warning}</span>
              ))}
            </div>
          ) : null}
          <div className="markdown-frame">
            <div className="markdown-frame__bar" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <pre className="markdown-output">{job.markdown}</pre>
          </div>
        </>
      ) : (
        <div className="empty-state preview-placeholder">
          <strong>{job.fileName}</strong>
          <span>文件尚未转换完成。开始转换后这里会实时切换到结果。</span>
        </div>
      )}
    </section>
  );
}
