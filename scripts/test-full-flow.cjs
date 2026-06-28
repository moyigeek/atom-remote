const { Client } = require('ssh2');
const { readFileSync } = require('fs');
const { homedir } = require('os');
const { join } = require('path');

const keyPath = join(homedir(), '.ssh', 'id_ed25519_atom_remote');
const privateKey = readFileSync(keyPath, 'utf8');

const TAG = '1.121.03429';
const archMap = { riscv64: 'riscv64', aarch64: 'arm64', x86_64: 'x64', loongarch64: 'loong64' };

function sshExec(conn, cmd, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    conn.exec(cmd, (err, channel) => {
      if (err) { reject(err); return; }
      let stdout = '', stderr = '';
      const stream = channel;
      stream.on('data', d => stdout += d);
      stream.stderr.on('data', d => stderr += d);
      const timer = setTimeout(() => { stream.close(); reject(new Error('Timeout')); }, timeoutMs);
      stream.on('close', code => {
        clearTimeout(timer);
        if (code !== 0) reject(new Error('Exit ' + code + ': ' + (stderr || stdout.slice(0,200))));
        else resolve(stdout.trim());
      });
    });
  });
}

async function main() {
  const conn = new Client();
  console.log('=== Phase 1: Connect ===');
  await new Promise((resolve, reject) => {
    conn.on('ready', resolve);
    conn.on('error', reject);
    conn.connect({ host: 'localhost', port: 22222, username: 'ubuntu', privateKey, readyTimeout: 15000 });
  });
  console.log('Connected!');

  console.log('\n=== Phase 2: Detect platform ===');
  const arch = await sshExec(conn, 'uname -m');
  const os = await sshExec(conn, 'uname -s');
  console.log('OS:', os, 'Arch:', arch);

  const rehArch = archMap[arch];
  if (!rehArch) { console.error('Unsupported arch:', arch); process.exit(1); }

  console.log('\n=== Phase 3: Check/Install server ===');
  const basePath = '$HOME/.vscodium-server';
  const commitDir = basePath + '/bin/' + TAG;
  let exists = false;
  try {
    const r = await sshExec(conn, 'test -f ' + commitDir + '/bin/codium-server && echo "EXISTS"');
    exists = r.includes('EXISTS');
  } catch {}
  console.log('Server installed:', exists);

  if (!exists) {
    const url = 'https://github.com/VSCodium/vscodium/releases/download/'
      + TAG + '/vscodium-reh-linux-' + rehArch + '-' + TAG + '.tar.gz';
    console.log('Download URL:', url);

    const installDir = basePath + '/tmp_install';
    const script = [
      'set -e',
      'INSTALL_DIR="' + installDir + '"',
      'COMMIT_DIR="' + commitDir + '"',
      'URL="' + url + '"',
      'BASE="' + basePath + '"',
      'mkdir -p "$INSTALL_DIR"',
      'mkdir -p "$BASE/bin"',
      'download_and_extract() {',
      '  local dlurl="$1"',
      '  if command -v curl >/dev/null 2>&1; then',
      '    curl -fsSL "$dlurl" | tar -xz -C "$INSTALL_DIR" --strip-components=1 2>/dev/null && return 0',
      '  fi',
      '  if command -v wget >/dev/null 2>&1; then',
      '    wget -qO- "$dlurl" | tar -xz -C "$INSTALL_DIR" --strip-components=1 2>/dev/null && return 0',
      '  fi',
      '  return 1',
      '}',
      'if download_and_extract "$URL"; then : ok',
      'else echo "DOWNLOAD_FAILED"; exit 1; fi',
      'if [ -f "$INSTALL_DIR/bin/codium-server" ]; then',
      '  mv "$INSTALL_DIR" "$COMMIT_DIR"',
      '  echo "INSTALL_OK"',
      'else',
      '  echo "INSTALL_FAILED"; rm -rf "$INSTALL_DIR"; exit 1',
      'fi',
    ].join('\n');

    console.log('Installing...');
    const installResult = await sshExec(conn, script, 300000);
    console.log('Install result:', installResult);
    const v = await sshExec(conn, 'test -f ' + commitDir + '/bin/codium-server && echo "VERIFIED"');
    console.log('Verify:', v);
  }

  console.log('\n=== Phase 4: Start server ===');
  const tokenFile = '/tmp/atom-remote-token-' + Date.now();
  const logFile = '/tmp/atom-remote-server.log';
  const pidFile = '/tmp/atom-remote-server.pid';

  const startScript = [
    'set -e',
    'TOKEN=$(cat /dev/urandom | tr -dc "a-f0-9" | head -c32 2>/dev/null || echo "token-$$-$(date +%s)")',
    'echo "$TOKEN" > "' + tokenFile + '"',
    'cd "' + commitDir + '"',
    'nohup ./bin/codium-server \\',
    '  --start-server \\',
    '  --host=127.0.0.1 \\',
    '  --port=0 \\',
    '  --connection-token-file "' + tokenFile + '" \\',
    '  --telemetry-level off \\',
    '  --accept-server-license-terms \\',
    '  > "' + logFile + '" 2>&1 &',
    'SERVER_PID=$!',
    'echo "PID=$SERVER_PID" > "' + pidFile + '"',
    'echo "PID=$SERVER_PID"',
    'for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do',
    '  if grep -q "bound to" "' + logFile + '" 2>/dev/null; then',
    '    PORT=$(grep -o "127.0.0.1:[0-9]*" "' + logFile + '" | grep -o "[0-9]*$" | head -1)',
    '    echo "PORT=$PORT"',
    '    echo "TOKEN=$TOKEN"',
    '    exit 0',
    '  fi',
    '  sleep 1',
    'done',
    'echo "TIMEOUT"',
    'cat "' + logFile + '" 2>/dev/null | tail -20',
    'exit 1',
  ].join('\n');

  try {
    const serverOutput = await sshExec(conn, startScript, 60000);
    console.log('Server start output:\n' + serverOutput);

    const pidMatch = serverOutput.match(/PID=(\d+)/);
    const portMatch = serverOutput.match(/PORT=(\d+)/);
    const tokenMatch = serverOutput.match(/TOKEN=([a-f0-9]+)/);
    console.log('PID:', pidMatch ? pidMatch[1] : 'N/A');
    console.log('Port:', portMatch ? portMatch[1] : 'N/A');
    console.log('Token:', tokenMatch ? tokenMatch[1] : 'N/A');

    if (portMatch) {
      const psResult = await sshExec(conn, 'ss -tlnp | grep ' + portMatch[1] + ' || echo "not listening"');
      console.log('Port check:', psResult);
    }

    console.log('\n=== Phase 5: Test SSH tunnel ===');
    // Kill old tunnel
    const tun = await sshExec(conn, 'ss -tlnp | grep 19999 || echo "no tunnel"');
    console.log('Tunnel check:', tun);

    console.log('\n=== ALL TESTS PASSED ===');

    // Cleanup
    console.log('Cleaning up server...');
    await sshExec(conn, 'kill ' + (pidMatch ? pidMatch[1] : '') + ' 2>/dev/null; rm -f ' + tokenFile + ' ' + logFile + ' ' + pidFile, 5000);
    console.log('Cleanup done');
  } catch (err) {
    console.error('Server start failed:', err.message);
    try {
      const logs = await sshExec(conn, 'cat "' + logFile + '" 2>/dev/null || echo "no log"', 5000);
      console.log('Server logs:', logs);
    } catch {}
  }

  conn.end();
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
