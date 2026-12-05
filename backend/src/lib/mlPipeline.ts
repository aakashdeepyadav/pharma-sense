import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const REPO_ROOT = path.resolve(process.cwd(), '..');
const RESEARCH_DIR = path.join(REPO_ROOT, 'research');
const READINESS_SCRIPT = path.join(RESEARCH_DIR, 'check_data_readiness.py');
const TRAIN_SCRIPT = path.join(RESEARCH_DIR, 'train_lightgbm_forecast.py');

let activeRetrainPromise: Promise<PythonRetrainResult> | null = null;

export type PythonReadinessReport = {
  report_version?: string;
  dataset: string;
  baseline_ready?: boolean;
  production_ready: boolean;
  reasons: string[];
  warnings?: string[];
  metrics: {
    rows: number;
    medicines: number;
    unique_days: number;
  };
};

export type PythonRetrainResult = {
  summary: Record<string, unknown>;
  exportedOperational: boolean;
  durationMs: number;
};

function resolvePythonExecutable(): string {
  if (process.env.PYTHON_EXECUTABLE) {
    return process.env.PYTHON_EXECUTABLE;
  }
  const windowsVenv = path.join(REPO_ROOT, '.venv', 'Scripts', 'python.exe');
  if (existsSync(windowsVenv)) return windowsVenv;
  const posixVenv = path.join(REPO_ROOT, '.venv', 'bin', 'python');
  if (existsSync(posixVenv)) return posixVenv;
  return process.platform === 'win32' ? 'python' : 'python3';
}

function extractTrailingJson(stdout: string): Record<string, unknown> {
  const trimmed = stdout.trim();
  const lastBrace = trimmed.lastIndexOf('\n{');
  const startIndex = trimmed.startsWith('{') ? 0 : lastBrace >= 0 ? lastBrace + 1 : trimmed.indexOf('{');
  if (startIndex < 0) {
    throw new Error('Python pipeline did not return JSON output.');
  }
  return JSON.parse(trimmed.slice(startIndex)) as Record<string, unknown>;
}

export async function runPythonReadinessCheck(): Promise<PythonReadinessReport> {
  if (!existsSync(READINESS_SCRIPT)) {
    throw new Error('Python readiness script is not available.');
  }

  const python = resolvePythonExecutable();
  const { stdout } = await execFileAsync(python, [READINESS_SCRIPT], {
    cwd: REPO_ROOT,
    timeout: 30_000,
    maxBuffer: 2 * 1024 * 1024,
  });
  return JSON.parse(stdout) as PythonReadinessReport;
}

export async function runPythonModelRetrain(exportOperational = true): Promise<PythonRetrainResult> {
  if (!existsSync(TRAIN_SCRIPT)) {
    throw new Error('Python training script is not available.');
  }
  if (activeRetrainPromise) {
    return activeRetrainPromise;
  }

  const run = async (): Promise<PythonRetrainResult> => {
    const startedAt = Date.now();
    const python = resolvePythonExecutable();
    const args = exportOperational ? [TRAIN_SCRIPT, '--export-operational'] : [TRAIN_SCRIPT];
    const { stdout } = await execFileAsync(python, args, {
      cwd: REPO_ROOT,
      timeout: 120_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    const summary = extractTrailingJson(stdout);
    return {
      summary,
      exportedOperational: exportOperational && summary.data_source === 'operational',
      durationMs: Date.now() - startedAt,
    };
  };

  activeRetrainPromise = run().finally(() => {
    activeRetrainPromise = null;
  });
  return activeRetrainPromise;
}
