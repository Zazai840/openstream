# Install and permissions

## Build from source

Clone the repository and run the install script:

```bash
git clone https://github.com/Zazai840/openstream.git
cd openstream && ./install.sh
```

You need Apple Silicon, macOS 14 or newer, Node 22.12 or newer, and the Xcode command line tools. The script checks these requirements before it installs. Run `./install.sh --check` to check without installing.

The first build compiles the four Swift helpers in `native/`. It can take several minutes. The build does not include model files. OpenStream downloads the transcription model you select, the rewrite model, and the names-boost model when those models are first needed. The transcription model is 219 MB to about 2 GB, depending on the selection. The default Parakeet TDT v3 model is 461 MB. The rewrite model is about 1 GB, and the names-boost model is about 100 MB.

## First launch

OpenStream asks GitHub for the version on this repository's `main` branch at launch and every six hours. It does not require sign-in. If that version is higher than the installed version, OpenStream offers **Update and reopen** in the menu bar and window. The update pulls and rebuilds in the folder used to build the app. It does not change that folder until you choose the update. To update manually, pull the repository and run `./install.sh` again.

OpenStream lives in the menu bar. Its Dock icon appears while its window is open. The first launch opens a setup window for Microphone, Input Monitoring, and Accessibility permissions. The setup window returns at launch while a required permission is missing. You can check permissions from a terminal with `npm run doctor`. On macOS 14.4 and newer, System Audio Recording is optional for call transcription. It does not block dictation.

For push-to-talk dictation, the microphone opens while you hold the key and for 0.2 seconds after release. Call transcription opens the microphone only after you choose **Transcribe**. The macOS microphone indicator is off when neither feature is recording.

## Signing and permissions

`./install.sh` signs each build with a certificate created once on your Mac. The certificate is stored in its own keychain file under `~/Library/Application Support/OpenStream/signing`. The script does not change your login keychain and does not ask for a password. Reusing the certificate lets macOS keep permissions when you rebuild.

The certificate is self-signed and is valid only on that Mac. It is not a distribution signature. The app uses the hardened runtime. The build disables Electron's run-as-node, `NODE_OPTIONS`, and `--inspect` switches. These settings prevent another program from injecting code into the app or starting it as plain Node to reuse its permissions. Check the build with `scripts/verify-hardening.sh /Applications/OpenStream.app`.

A program running as you can sign its own binary with the same certificate. The project accepts that risk. Running `npm start` or `npm run dist` resets permissions after rebuilds. Before adding the rebuilt app, remove the old OpenStream entry under System Settings > Privacy & Security.

## Development

See the README's [Development section](../../README.md#development) for commands to run, test, and build OpenStream.
