# OneTune

OneTune is a Windows desktop audio router that sends one audio source to multiple output devices. Use it to play through Bluetooth, USB, HDMI, or other available devices, then adjust each output independently.

## Features

- Route audio to multiple output devices at once.
- Adjust master and per-device volume, mute, and balance.
- Apply Master bass, treble, and EQ across outputs alongside each device's own tone settings.
- Fine-tune bass, treble, equalizer, sound mode, and limiter settings.
- View live source and output waveforms and level meters.
- Adjust each output's delay manually or calibrate delays with a microphone.
- Choose Day, Night, or Moderate themes.
- Save per-device audio settings between launches.

## Requirements

- Windows 10 or Windows 11.
- [VB-Audio Virtual Cable](https://vb-audio.com/Cable/), installed separately.
- One or more connected audio output devices.
- A microphone is needed only for automatic delay calibration.

OneTune does not install or manage audio drivers. It cannot change the Windows default playback device for you.

## Set up audio capture

1. Install VB-Audio Virtual Cable from the official website above.
2. In Windows sound settings, set **CABLE Input** as the default output device for the audio you want OneTune to capture.
3. Keep OneTune's **CABLE Output** source available. OneTune captures that endpoint and shows whether it is detected in the header.
4. Do not select a CABLE endpoint as an output device; OneTune filters these endpoints to help prevent audio feedback.

## Use OneTune

1. Open OneTune and connect the output devices you want to use.
2. Check the source status in the header. If it reports that CABLE Input is not the Windows default, update the Windows sound setting and refresh the device list.
3. Turn on the route switch for each output you want to use.
4. Click **Start engine**.
5. Adjust master or per-device volume and mute as needed. Each device strip also has balance, bass, treble, sound mode, EQ, and limiter controls. Use **Test tone** to check an individual output.
6. To align outputs, open **Output alignment** and adjust each device's delay. For automatic calibration, select a microphone that can hear the output devices and click **Calibrate**. Calibration plays a short chirp through each selected output.
7. Click **Stop engine** when finished.

Per-device settings are saved between launches. The selected theme and Master tone controls currently reset when OneTune restarts.

## Known limitations

- Bluetooth latency varies by device and Windows audio path. OneTune can delay faster outputs to match a slower one, but it cannot make a Bluetooth device play sooner.
- Calibration results depend on microphone placement, microphone and speaker volume, and room acoustics. Review measured delays and adjust them if needed.
- Added audio delay may cause video and audio to become out of sync.
- OneTune currently targets Windows only.

## Install or build

When a Windows installer is available, run the latest **OneTune Setup** installer. To build it locally:

```powershell
npm install
npm run build
```

The installer is written to `dist/`.

## Development

```powershell
npm install
npm run dev
```

Useful checks:

```powershell
npm run typecheck
npm run lint
npm run test
```

The application icon is in `icons/`. The bundled Archivo font is licensed under the SIL Open Font License.
