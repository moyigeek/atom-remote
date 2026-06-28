const { Client } = require('ssh2');
const { readFileSync, existsSync } = require('fs');
const { homedir } = require('os');
const { join } = require('path');
const { execSync } = require('child_process');

const keyPath = join(homedir(), '.ssh', 'id_ed25519_atom_remote');
if (!existsSync(keyPath)) {
  execSync(`ssh-keygen -t ed25519 -f ${keyPath} -N "" -q`);
  console.log('Generated key at', keyPath);
}

const pubKey = readFileSync(keyPath + '.pub', 'utf8').trim();
console.log('Public key:', pubKey);

const conn = new Client();
conn.on('ready', () => {
  console.log('Connected to RISC-V VM!');
  conn.exec(
    `mkdir -p ~/.ssh && chmod 700 ~/.ssh && ` +
    `grep -qF "${pubKey}" ~/.ssh/authorized_keys 2>/dev/null || ` +
    `echo "${pubKey}" >> ~/.ssh/authorized_keys && ` +
    `chmod 600 ~/.ssh/authorized_keys && echo "KEY_INSTALLED"`,
    (err, stream) => {
      if (err) { console.error(err); process.exit(1); return; }
      let out = '';
      stream.on('data', d => out += d);
      stream.on('close', code => {
        console.log('Result:', out.trim(), `(exit ${code})`);
        conn.end();
        console.log('SSH key setup DONE');
      });
    }
  );
});

conn.on('error', err => {
  console.error('Error:', err.message);
  process.exit(1);
});

conn.connect({
  host: 'localhost',
  port: 22222,
  username: 'ubuntu',
  password: '144133',
  readyTimeout: 15000,
});
