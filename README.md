# Atom Remote

Remote SSH extension for VS Code / VSCodium. Uses VSCodium's reh (Remote Extension Host) server to enable remote development.

Supports:
- x86_64, ARM64, RISC-V 64, LoongArch 64
- SSH key and password authentication
- ~/.ssh/config integration

## Requirements

- **VSCodium** (recommended): works out of the box
- **VS Code - OSS**: requires `"enable-proposed-api": ["atom-remote"]` in argv.json

## Usage

1. Install the extension
2. Run command: `Atom Remote: Connect to Host...`
3. Select a host from ~/.ssh/config or enter manually
4. Wait for server installation (first time only)
5. A new window opens connected to the remote host
