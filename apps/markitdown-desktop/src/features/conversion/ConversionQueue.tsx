import type { ConversionJob } from './conversionTypes';

interface ConversionQueueProps {
  jobs: ConversionJob[];
  selectedJobId?: string;
  onSelectJob: (jobId: string) => void;
}

const statusLabels: Record<ConversionJob['status'], string> = {
  pending: '等待中',
  converting: '转换中',
  success: '成功',
  failed: '失败',
  cancelled: '已取消',
};

export function ConversionQueue({ jobs, selectedJobId, onSelectJob }: ConversionQueueProps) {
  return (
    <section className="queue-panel surface-panel" aria-labelledby="queue-heading">
      <div className="panel-heading panel-heading--row">
        <div>
          <p className="eyebrow">源文件</p>
          <h2 id="queue-heading">转换队列</h2>
        </div>
        <span className="panel-count">{jobs.length}</span>
      </div>
      {jobs.length === 0 ? (
        <div className="empty-state empty-state--queue">
          <strong>队列还没有文件</strong>
          <span>从上方选择文件后，这里会显示转换状态和输出路径。</span>
        </div>
      ) : (
        <ul className="job-list">
          {jobs.map((job, index) => (
            <li key={job.id}>
              <button
                type="button"
                aria-current={job.id === selectedJobId ? 'true' : undefined}
                className={job.id === selectedJobId ? 'job-card job-card--active' : 'job-card'}
                onClick={() => onSelectJob(job.id)}
              >
                <span className="job-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                <span className="job-main">
                  <strong>{job.fileName}</strong>
                  {job.outputPath ? <small>{job.outputPath}</small> : <small>{job.inputPath}</small>}
                </span>
                <span className={`status-pill status-pill--${job.status}`}>{statusLabels[job.status]}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
