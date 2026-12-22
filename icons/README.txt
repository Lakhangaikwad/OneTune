Rounded Bars — Electron app icon assets

Files:
- icon.ico: Windows application icon (multi-resolution)
- icon.png: 1024x1024 light icon
- icon-dark.png: 1024x1024 dark variant
- icon-16.png through icon-512.png: individual PNG sizes

Electron Builder example:
  "build": {
    "win": { "icon": "assets/icon.ico" },
    "mac": { "icon": "assets/icon.icns" },
    "linux": { "icon": "assets/icons" }
  }

Use icon.ico for Windows. For macOS, convert/provide an .icns file;
for Linux, provide a PNG icon directory as required by your packaging setup.
