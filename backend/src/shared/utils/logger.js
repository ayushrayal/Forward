const LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };

// Any key matching this pattern is redacted before a log line is written, so pairing
// codes, tokens and secrets can never reach the terminal or a log file by accident.
const SENSITIVE_KEY = /token|secret|code|password|authorization|cookie|ticket|proof|challenge|hash/i;

export function redact(value, depth = 0) {
  if (depth > 6 || value === null || typeof value !== 'object') return value;
  if (value instanceof Error) {
    return { name: value.name, message: value.message, code: value.code };
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  const output = {};
  for (const [key, item] of Object.entries(value)) {
    output[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : redact(item, depth + 1);
  }
  return output;
}

export function createLogger({ level = 'info', name = 'forward' } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;

  const write = (lvl, message, meta) => {
    if (LEVELS[lvl] > threshold) return;
    const time = new Date().toISOString();
    const suffix = meta === undefined ? '' : ` ${JSON.stringify(redact(meta))}`;
    const line = `${time} ${lvl.toUpperCase().padEnd(5)} [${name}] ${message}${suffix}`;
    if (lvl === 'error') console.error(line);
    else if (lvl === 'warn') console.warn(line);
    else console.log(line);
  };

  return {
    error: (message, meta) => write('error', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    info: (message, meta) => write('info', message, meta),
    debug: (message, meta) => write('debug', message, meta),
    child: (childName) => createLogger({ level, name: `${name}:${childName}` }),
  };
}
