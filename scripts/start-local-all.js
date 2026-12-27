const { spawn, spawnSync, execFileSync } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });
const root = path.resolve(__dirname, '..');
const { ServerConfig } = require('../src/config');
const stripe = path.join(process.env.USERPROFILE, 'Documents/New project/airline-payments/stripe.exe');
const rabbit = path.join(process.env.USERPROFILE, 'Documents/New project/airline-notifications/start-local.ps1');
const children = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
function processes() {
  const text = execFileSync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('node.exe','stripe.exe') } | Select-Object -ExpandProperty CommandLine"], { encoding: 'utf8' });
  return text.split(/\r?\n/);
}
async function listening(port, host = '127.0.0.1') {
  return new Promise(resolve => { const s = net.createConnection({ port, host }); s.setTimeout(1000); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); s.once('timeout', () => { s.destroy(); resolve(false); }); });
}
function start(name, command, args, env = process.env) {
  const p = spawn(command, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  children.push(p);
  for (const stream of [p.stdout, p.stderr]) {
    let partial = '';
    stream.setEncoding('utf8');
    stream.on('data', chunk => { partial += chunk; const lines = partial.split(/\r?\n/); partial = lines.pop(); for (const line of lines) if (line && !/^Executing \(/.test(line)) console.log('[' + name + '] ' + line.replace(/whsec_[A-Za-z0-9]+/g, '[signing secret hidden]').replace(/sk_test_[A-Za-z0-9]+/g, '[key hidden]')); });
  }
  p.on('error', error => console.error('[' + name + '] Could not start:', error.message));
  p.on('exit', (code, signal) => { if (!stopping) console.error('[' + name + '] Stopped unexpectedly:', code ?? signal); });
  return p;
}
let stopping = false;
function shutdown(code = 0) { stopping = true; for (const p of children) p.kill(); process.exit(code); }
process.on('SIGINT', () => shutdown()); process.on('SIGTERM', () => shutdown());
(async () => {
  if (!process.env.STRIPE_SECRET_KEY?.startsWith('sk_test_')) throw Error('Set a Stripe sandbox secret key in .env.');
  const mysqlPort = Number(process.env.DB_PORT || 3306);
  if (!(await listening(mysqlPort, process.env.DB_HOST || '127.0.0.1'))) {
    console.log('MySQL is stopped. Approve the Windows administrator prompt to start MySQL80.');
    const command = "try { $p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-Command','try { Start-Service -Name MySQL80 -ErrorAction Stop; exit 0 } catch { exit 1 }' -Wait -PassThru -ErrorAction Stop; exit $p.ExitCode } catch { exit 1 }";
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8' });
    if (result.status !== 0) throw Error('MySQL80 could not be started or administrator approval was declined. Start MySQL80 in Windows Services as administrator, then try again.');
    for (let i = 0; i < 15 && !(await listening(mysqlPort, process.env.DB_HOST || '127.0.0.1')); i++) await sleep(1000);
    if (!(await listening(mysqlPort, process.env.DB_HOST || '127.0.0.1'))) throw Error('MySQL is not accepting connections.');
  }
  const { sequelize } = require('../src/models');
  try { await sequelize.authenticate({ logging: false }); } finally { await sequelize.close(); }
  console.log('MySQL connection ready.');
  const existing = processes();
  if (!(await listening(5672))) {
    const result = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', rabbit], { cwd: root, encoding: 'utf8' });
    if (result.status !== 0) throw Error('RabbitMQ could not be started.');
    for (let i = 0; i < 120 && !(await listening(5672)); i++) await sleep(1000);
    if (!(await listening(5672))) throw Error('RabbitMQ did not start.');
  }
  console.log('RabbitMQ ready.');
  for (const [name, file, port] of [['flight','src/index.js',ServerConfig.FLIGHT_PORT],['booking','src/booking-index.js',ServerConfig.BOOKING_PORT],['gateway','src/gateway-index.js',ServerConfig.GATEWAY_PORT]]) {
    if (existing.some(line => line.includes(file))) { console.log(name + ' service already running.'); continue; }
    if (await listening(port)) throw Error('Port ' + port + ' is occupied by another process.');
    start(name, process.execPath, [file]);
    for (let i = 0; i < 20 && !(await listening(port)); i++) await sleep(500);
    if (!(await listening(port))) throw Error(name + ' service did not start.');
    console.log(name + ' service ready.');
  }
  if (existing.some(line => line.includes('src/notification-index.js') && !line.includes('--verify-smtp'))) console.log('Notification worker already running.');
  else { const p = start('notifications', process.execPath, ['src/notification-index.js']); await sleep(1500); if (p.exitCode !== null) throw Error('Notification worker failed to start.'); }
  const env = { ...process.env, STRIPE_API_KEY: process.env.STRIPE_SECRET_KEY };
  const secret = spawnSync(stripe, ['listen', '--print-secret'], { env, encoding: 'utf8', timeout: 20000 });
  if (secret.status !== 0 || secret.stdout.trim() !== process.env.STRIPE_WEBHOOK_SECRET) throw Error('Stripe listener secret does not match STRIPE_WEBHOOK_SECRET in .env, or Stripe could not be reached. Check the CLI and configuration.');
  if (existing.some(line => /stripe(?:\.exe)?"?\s+listen\s/.test(line) && line.includes('/api/v1/payments/stripe/webhook'))) console.log('Stripe listener already running.');
  else { const url = 'http://127.0.0.1:' + ServerConfig.GATEWAY_PORT + '/api/v1/payments/stripe/webhook'; const p = start('stripe', stripe, ['listen','--events','payment_intent.succeeded,payment_intent.payment_failed','--forward-to',url,'--forward-connect-to',url], env); await sleep(2000); if (p.exitCode !== null) throw Error('Stripe listener failed to start.'); }
  console.log('\nOpen http://127.0.0.1:' + ServerConfig.GATEWAY_PORT + '/flights');
  if (children.length) console.log('Keep this terminal open. Press Ctrl+C to stop services started by this command.');
  else console.log('All services were already running.');
})().catch(error => { console.error('Startup failed:', error.message); shutdown(1); });
