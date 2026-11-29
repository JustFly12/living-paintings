import { spawnSync } from 'node:child_process';
import { accessSync, constants, readFileSync, statSync, statfsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';

type Check = {
  name: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  detail: string;
};

const gib = 1024 ** 3;
const defaultFreeGib = 4;
const clockToleranceMs = 5 * 60 * 1000;
const modelPaths = ['/proc/device-tree/model', '/sys/firmware/devicetree/base/model'];

const usage = [
  'Usage: node pi/preflight.mts --data-root DIR [options]',
  '',
  '  --min-free-gib N      Required available GiB (default 4)',
  '  --python EXECUTABLE   Playback Python interpreter (default python3)',
  '  --reference-time ISO  Independent time with seconds and Z or UTC offset',
  '  --device PATH        Absolute character device path (repeatable)',
  '  --help               Show this help',
].join('\n');

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function checkDataRoot(path: string): Check {
  try {
    if (!statSync(path).isDirectory()) {
      return { name: 'data-root', status: 'FAIL', detail: path + ' is not a directory' };
    }
    accessSync(path, constants.R_OK | constants.W_OK | constants.X_OK);
    return { name: 'data-root', status: 'PASS', detail: 'directory access reported for ' + path };
  } catch (error) {
    return { name: 'data-root', status: 'FAIL', detail: errorMessage(error) };
  }
}

function checkStorage(path: string, minimumBytes: bigint): Check {
  try {
    const { bavail, bsize } = statfsSync(path, { bigint: true });
    const availableBytes = bavail * bsize;
    const available = (Number(availableBytes) / gib).toFixed(2);
    const minimum = Number(minimumBytes) / gib;
    return {
      name: 'storage',
      status: availableBytes >= minimumBytes ? 'PASS' : 'FAIL',
      detail: available + ' GiB available to unprivileged users, ' + minimum + ' GiB required',
    };
  } catch (error) {
    return { name: 'storage', status: 'FAIL', detail: errorMessage(error) };
  }
}

function parseReferenceTime(value: string): number {
  const format = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
  const date = value.slice(0, 10);
  const midnight = new Date(date + 'T00:00:00Z');
  const parsed = Date.parse(value);
  if (!format.test(value) || !Number.isFinite(parsed)
    || midnight.toISOString().slice(0, 10) !== date) {
    throw new Error('--reference-time must be a valid ISO timestamp with seconds and Z or UTC offset');
  }
  return parsed;
}

export function checkClock(now: number, reference?: number): Check {
  const timestamp = new Date(now).toISOString() + ' (' + Intl.DateTimeFormat().resolvedOptions().timeZone + ')';
  if (reference === undefined) {
    return { name: 'clock', status: 'WARN', detail: timestamp + ' reported, independent reference omitted' };
  }
  const differenceMs = Math.abs(now - reference);
  return {
    name: 'clock',
    status: differenceMs <= clockToleranceMs ? 'PASS' : 'FAIL',
    detail: timestamp + ' reported, ' + (differenceMs / 1000).toFixed(3) + ' s from '
      + new Date(reference).toISOString() + ' (limit 300 s)',
  };
}

export function checkPi(platform: string, readModel: (path: string) => string): Check {
  if (platform !== 'linux') {
    return { name: 'pi', status: 'WARN', detail: platform + ' host, Pi identity unavailable' };
  }
  for (const path of modelPaths) {
    try {
      const model = readModel(path).split('\0', 1)[0].trim();
      if (!model) continue;
      return {
        name: 'pi',
        status: /^Raspberry Pi\b/i.test(model) ? 'PASS' : 'WARN',
        detail: 'device tree reports ' + model,
      };
    } catch {
      continue;
    }
  }
  return { name: 'pi', status: 'WARN', detail: 'no readable device-tree model' };
}

function checkPython(executable: string): Check[] {
  const program = [
    'import importlib.util, json, sys',
    'import sqlite3',
    'print(json.dumps({"version": list(sys.version_info[:3]), "inky": importlib.util.find_spec("inky") is not None}))',
  ].join('\n');
  const result = spawnSync(executable, ['-I', '-B', '-c', program], {
    encoding: 'utf8',
    timeout: 5_000,
    killSignal: 'SIGKILL',
  });
  if (result.error || result.status !== 0) {
    return [
      {
        name: 'python',
        status: 'FAIL',
        detail: executable + ' probe failed (' + (result.error?.message || result.stderr.trim() || result.signal || result.status) + ')',
      },
      { name: 'driver', status: 'WARN', detail: 'inky discovery unavailable' },
    ];
  }

  try {
    const probe: unknown = JSON.parse(result.stdout);
    if (typeof probe !== 'object' || probe === null || !('version' in probe)
      || !Array.isArray(probe.version) || probe.version.length !== 3
      || !probe.version.every(Number.isInteger)
      || !('inky' in probe) || typeof probe.inky !== 'boolean') {
      throw new Error('unexpected Python probe output');
    }
    const [major, minor] = probe.version;
    const supported = major === 3 && minor >= 9;
    return [
      {
        name: 'python',
        status: supported ? 'PASS' : 'FAIL',
        detail: executable + ' reports ' + probe.version.join('.') + ' with SQLite (requires Python 3.9+)',
      },
      {
        name: 'driver',
        status: probe.inky ? 'PASS' : 'WARN',
        detail: probe.inky ? 'inky module discoverable in selected Python' : 'inky module unavailable in selected Python',
      },
    ];
  } catch (error) {
    return [
      { name: 'python', status: 'FAIL', detail: errorMessage(error) },
      { name: 'driver', status: 'WARN', detail: 'inky discovery unavailable' },
    ];
  }
}

function checkDevice(path: string): Check {
  try {
    if (!statSync(path).isCharacterDevice()) {
      return { name: 'device', status: 'FAIL', detail: path + ' is a regular file or another non-character device' };
    }
    accessSync(path, constants.R_OK | constants.W_OK);
    return { name: 'device', status: 'PASS', detail: 'character device access reported for ' + path };
  } catch (error) {
    return { name: 'device', status: 'FAIL', detail: errorMessage(error) };
  }
}

function main(): number {
  let root: string;
  let minimumBytes: bigint;
  let reference: number | undefined;
  let devices: string[];
  let python: string;
  try {
    const { values } = parseArgs({
      options: {
        'data-root': { type: 'string' },
        'min-free-gib': { type: 'string' },
        'reference-time': { type: 'string' },
        'python': { type: 'string' },
        'device': { type: 'string', multiple: true },
        'help': { type: 'boolean' },
      },
    });
    if (values.help) {
      console.log(usage);
      return 0;
    }
    if (!values['data-root']?.trim()) throw new Error('--data-root is required');
    root = values['data-root'];
    const minimum = values['min-free-gib'] ?? String(defaultFreeGib);
    const bytes = Math.ceil(Number(minimum) * gib);
    if (!/^\d+(?:\.\d+)?$/.test(minimum) || !Number.isSafeInteger(bytes)) {
      throw new Error('--min-free-gib must be a non-negative number in GiB');
    }
    minimumBytes = BigInt(bytes);
    reference = values['reference-time'] === undefined ? undefined : parseReferenceTime(values['reference-time']);
    devices = values.device ?? [];
    if (devices.some((path) => !isAbsolute(path))) throw new Error('--device requires an absolute path');
    python = values.python ?? 'python3';
    if (!python.trim()) throw new Error('--python requires an executable name or path');
  } catch (error) {
    console.error('Error ' + errorMessage(error) + '\n\n' + usage);
    return 2;
  }

  const clock = checkClock(Date.now(), reference);
  const dataRoot = checkDataRoot(root);
  const checks: Check[] = [
    { name: 'node', status: 'PASS', detail: process.version + ' on ' + process.platform + '/' + process.arch },
    dataRoot,
    dataRoot.status === 'PASS'
      ? checkStorage(root, minimumBytes)
      : { name: 'storage', status: 'WARN', detail: 'data root access check failed' },
    clock,
    checkPi(process.platform, (path) => readFileSync(path, 'utf8')),
    ...checkPython(python),
    ...devices.map(checkDevice),
  ];
  if (devices.length === 0) {
    checks.push({ name: 'device', status: 'WARN', detail: 'no character device paths supplied' });
  }
  for (const { status, name, detail } of checks) {
    console.log(status + ' ' + name + ' ' + detail.replace(/\s+/g, ' '));
  }
  return checks.some(({ status }) => status === 'FAIL') ? 1 : 0;
}

if (import.meta.main) process.exitCode = main();
