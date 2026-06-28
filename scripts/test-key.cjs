const { Client } = require('ssh2');
const { readFileSync } = require('fs');
const { homedir } = require('os');
const { join } = require('path');

const keyPath = join(homedir(), '.ssh', 'id_ed25519_atom_remote');
const privateKey = readFileSync(keyPath, 'utf8');

const conn = new Client();
conn.on('ready', () => {
  console.log('Connected via SSH key!');
  conn.exec('uname -m', (err, stream) => {
    if (err) { console.error('exec err:', err); process.exit(1); return; }
    let out = '';
    stream.on('data', d => out += d);
    stream.on('close', code => {
      console.log('Arch:', out.trim());
      console.log('Test PASSED');
      conn.end();
    });
  });
});

conn.on('error', err => {
  console.error('Error:', err.message);
  process.exit(1);
});

conn.connect({
  host: 'localhost',
  port: 22222,
  username: 'ubuntu',
  privateKey: privateKey,
  readyTimeout: 15000,
});
