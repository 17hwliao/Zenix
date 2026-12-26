'use strict';

/**
 * Run one source-operation stage under its own abortable deadline.
 * The child signal keeps the state-driven source runner behavior while the
 * parent signal remains authoritative for user cancellation.
 */
async function runWithDeadline(signal, milliseconds, label, operation) {
  if (signal?.aborted) signal.throwIfAborted?.();
  const controller = new AbortController();
  controller.signal.zenixStateDriven = true;
  const abortFromParent = () => controller.abort(signal.reason);
  if (signal) signal.addEventListener('abort', abortFromParent, {once:true});
  const timeout = Math.max(1, Number(milliseconds) || 1);
  const timer = setTimeout(() => {
    controller.abort(new Error(`${label}超时`));
  }, timeout);
  const stopped = new Promise((_, reject) => {
    controller.signal.addEventListener('abort', () => {
      reject(controller.signal.reason || new Error(`${label}已取消`));
    }, {once:true});
  });
  try {
    return await Promise.race([operation(controller.signal), stopped]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abortFromParent);
  }
}

module.exports = { runWithDeadline };
