#!/usr/bin/env node

const DEFAULT_API_BASE = 'https://pharmasense-api-mtei.onrender.com';

function parseArgs(argv) {
  const options = {
    once: false,
    liveOnly: false,
    intervalMinutes: Number(process.env.KEEP_AWAKE_INTERVAL_MINUTES || 10),
    timeoutSeconds: Number(process.env.KEEP_AWAKE_TIMEOUT_SECONDS || 90),
    url: process.env.HEALTH_URL || '',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--once') options.once = true;
    else if (arg === '--live') options.liveOnly = true;
    else if (arg === '--url' && argv[i + 1]) options.url = argv[++i];
    else if (arg === '--interval' && argv[i + 1]) options.intervalMinutes = Number(argv[++i]);
    else if (arg === '--timeout' && argv[i + 1]) options.timeoutSeconds = Number(argv[++i]);
  }

  if (!options.url) {
    options.url = `${DEFAULT_API_BASE}${options.liveOnly ? '/health/live' : '/health'}`;
  }
  if (!Number.isFinite(options.intervalMinutes) || options.intervalMinutes <= 0) {
    options.intervalMinutes = 10;
  }
  if (!Number.isFinite(options.timeoutSeconds) || options.timeoutSeconds <= 0) {
    options.timeoutSeconds = 90;
  }

  return options;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pingOnce(url, requestTimeoutMs = 25_000) {
  const startedAt = Date.now();
  const response = await fetch(url, {
    method: 'GET',
    headers: { 'User-Agent': 'PharmaSense-KeepAwake/1.0' },
    signal: AbortSignal.timeout(requestTimeoutMs),
  });
  const durationMs = Date.now() - startedAt;
  const text = await response.text();
  let payload = text;
  try {
    payload = JSON.parse(text);
  } catch {
    // keep plain text
  }
  return { ok: response.ok, status: response.status, durationMs, payload };
}

async function wakeWithRetry(url, maxWaitSeconds) {
  const deadline = Date.now() + maxWaitSeconds * 1000;
  let attempt = 0;

  while (Date.now() <= deadline) {
    attempt += 1;
    try {
      const result = await pingOnce(url);
      if (result.ok) {
        console.log(
          `[${new Date().toISOString()}] OK (${result.status}) ${url} in ${result.durationMs}ms -> ${JSON.stringify(result.payload)}`,
        );
        return true;
      }
      console.warn(
        `[${new Date().toISOString()}] Attempt ${attempt}: HTTP ${result.status} from ${url} (${result.durationMs}ms)`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(
        `[${new Date().toISOString()}] Attempt ${attempt}: waiting for ${url} (${message})`,
      );
    }

    if (Date.now() + 5_000 > deadline) break;
    await sleep(5_000);
  }

  console.error(`[${new Date().toISOString()}] Failed to wake ${url} within ${maxWaitSeconds}s.`);
  return false;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  console.log(
    `PharmaSense Keep-Awake targeting ${options.url} (${options.once ? 'single wake-up' : `every ${options.intervalMinutes}m`})`,
  );

  const initialOk = await wakeWithRetry(options.url, options.timeoutSeconds);
  if (options.once) {
    process.exit(initialOk ? 0 : 1);
  }

  const intervalMs = Math.round(options.intervalMinutes * 60 * 1000);
  let stopping = false;
  let timer = null;

  const stop = () => {
    stopping = true;
    if (timer) clearInterval(timer);
    console.log(`[${new Date().toISOString()}] Keep-awake stopped.`);
    process.exit(0);
  };

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  timer = setInterval(async () => {
    if (stopping) return;
    await wakeWithRetry(options.url, options.timeoutSeconds);
  }, intervalMs);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
