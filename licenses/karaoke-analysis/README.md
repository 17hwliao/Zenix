# Local karaoke runtime provenance

- Spleeter FP16 2-stem ONNX: `sherpa-onnx-spleeter-2stems-fp16.tar.bz2`, k2-fsa/sherpa-onnx `source-separation-models` release. Source: https://github.com/deezer/spleeter (MIT); conversion/runtime: https://github.com/k2-fsa/sherpa-onnx (Apache-2.0).
- SwiftF0: `swift-f0.onnx`, https://github.com/lars76/swift-f0/releases/tag/v0.1.1 (MIT). Bundled as `swift-f0-v0.1.1.onnx`.
- Whisper tiny INT8: `sherpa-onnx-whisper-tiny.tar.bz2`, https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models. Whisper source: https://github.com/openai/whisper (MIT). Archive SHA256: `c46116994e539aa165266d96b325252728429c12535eb9d8b6a2b10f129e66b1`.
- Sherpa-onnx: https://github.com/k2-fsa/sherpa-onnx/tree/v2.0.3 (Apache-2.0), Android AAR and Node binding 2.0.3. Android AAR SHA256: `4c766e2e74c9d33d595338c21fe3b305c73ba45d47e96a235675c33142a2ec50`.
- ONNX Runtime: https://github.com/microsoft/onnxruntime (MIT). Node 1.23.2; Android API 28 / 1.28.0, compatible with Sherpa's API 28 runtime. Node ASR and F0 run in separate processes to avoid native runtime DLL collisions.
- FFmpeg: Windows `ffmpeg-static@5.3.0` downloads build b6.1.1 from https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1 (GPLv3). Build configuration and matching source download instructions: `FFmpeg-README`; source project: https://ffmpeg.org/download.html and https://github.com/FFmpeg/FFmpeg/tree/n6.1.1.

Exact model SHA256 identities are in each bundled `sha256.properties`; application loaders verify before inference. `node scripts/Check-KaraokeRuntime.cjs` checks release inputs before packaging. License texts are retained alongside this file. Models process audio locally; no expected lyric prompt is passed into independent recognition.
