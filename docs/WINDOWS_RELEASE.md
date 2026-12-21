# MentorOS for Windows x64

## Install the Windows app

Open the **MentorOS Setup** executable from a trusted copy and compare its
SHA-256 with the supplied checksum. The installer is unsigned. Setup installs
per user and adds a Start menu shortcut and an optional desktop shortcut.
Keep the voice option selected for offline Kokoro, Piper, and Whisper.
First launch needs internet and automatically sets up the local runtime.
It reuses an installed GPT-OSS 20B model
or downloads it (about 14 GB), and can install uv and Ollama through WinGet.

Open **MentorOS** from the Start menu. It uses a dedicated Microsoft Edge app
window and a loopback backend on port 8766. Close the window before installing
an update. Use Windows Settings to uninstall the app. The learner profile
is stored separately from the application files and the development checkout.

To build the installer, install Inno Setup 6 and run
`powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File scripts\build-windows-installer.ps1 -ReleaseVersion 0.1.9`.
Find the installer and its SHA-256 file in `dist\`.

## Install manually from the ZIP

MentorOS installs per user and serves the tutor at `http://127.0.0.1:8765`. The ZIP contains the application and built UI. Setup needs an internet connection for Python packages and for any Ollama or model downloads. Node.js is only required to build the release. After setup, the tutor and document library run offline.

## Install and start

1. Install [uv](https://docs.astral.sh/uv/getting-started/installation/) and open a new PowerShell window so `uv.exe` is on PATH. Install [Ollama for Windows](https://docs.ollama.com/windows), or add `-InstallOllama` to the install command to use WinGet. Allow about 14 GB for the GPT-OSS model in addition to space for Python and your documents.
2. Compare the ZIP's SHA-256 to the supplied value from a trusted copy before extracting. Use `Get-FileHash .\MentorOS-0.1.0-windows-x64.zip -Algorithm SHA256`. Extract in a new versioned folder under your own `%LOCALAPPDATA%`, then open PowerShell in the extracted folder. The ZIP and scripts are unsigned. If Windows blocks the scripts because of download markings, verify the source and hash before using `Unblock-File` on the verified ZIP and re-extracting.
3. Set up the app. Add `-Voice` for optional Piper and Whisper downloads, or `-SkipModel` if the correct model is already installed.

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File scripts\windows-release.ps1 -Install
   ```

4. Quit and reopen Ollama if setup says its environment changed. Start MentorOS.

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File scripts\windows-release.ps1
   ```

## Profile, updates, and removal

The release creates `%LOCALAPPDATA%\MentorOS-Profile` with access limited to the Windows user, Administrators and SYSTEM. It uses the same profile after version upgrades and starts with an empty profile on first install. Use MentorOS's export and backup functions to make copies you control. The developer checkout uses its own `data` folder.

Extract each upgrade into a fresh folder and run setup there. Close the old instance before opening the new one. Keep a profile backup before upgrading. Deleting an extracted application folder removes that version; the profile and Ollama model are stored separately. Use Windows Device Encryption or BitLocker to protect the disk at rest and keep exports off shared and cloud-synced folders. Keep both services on loopback.

## Build from source

Run `npm ci` in `apps\desktop`, then run `scripts\build-windows-release.ps1` from the repo. The builder creates the ZIP and its SHA-256 in `dist\` and permits only explicitly selected runtime assets.
