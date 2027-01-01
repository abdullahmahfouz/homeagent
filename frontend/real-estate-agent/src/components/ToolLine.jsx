import { Icons } from './Icons.jsx';
import { formatToolCall, formatToolResult } from '../lib/toolFormat.js';

export function ToolLine({ event }) {
  const running = event.status === 'running';
  const call = formatToolCall(event.name, event.args);
  const summary = !running && formatToolResult(event.name, event.result);
  return (
    <div className={`tool-line ${running ? 'running' : 'done'}`}>
      {running
        ? <span className="spinner" aria-hidden="true"/>
        : <span className="check"><Icons.Check/></span>}
      <span className="tool-text">
        {call.text}
        {call.detail && <span className="tool-detail">{call.detail}</span>}
      </span>
      {summary && summary.text && (
        <span className={`tool-summary tool-summary--${summary.kind}`}>{summary.text}</span>
      )}
    </div>
  );
}
