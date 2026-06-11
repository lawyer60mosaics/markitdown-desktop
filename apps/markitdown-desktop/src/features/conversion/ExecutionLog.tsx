interface ExecutionLogProps {
  logs: string[];
}

export function ExecutionLog({ logs }: ExecutionLogProps) {
  return (
    <section className="log-panel surface-panel" aria-labelledby="log-heading">
      <div className="panel-heading panel-heading--row">
        <div>
          <p className="eyebrow">OCR 日志</p>
          <h2 id="log-heading">执行追踪</h2>
        </div>
        <span className="panel-count">{logs.length}</span>
      </div>
      <div className="log-window" role="log" aria-live="polite" aria-relevant="additions text">
        {logs.length === 0 ? (
          <p className="log-empty">暂无日志。选择文件或开始转换后，这里会记录执行过程。</p>
        ) : (
          logs.map((log, index) => (
            <p key={`${log}-${index}`} className="log-line">
              <span>{String(index + 1).padStart(2, '0')}</span>
              {log}
            </p>
          ))
        )}
      </div>
    </section>
  );
}
