#!/usr/bin/env python3
"""Transcribe a media file using ffmpeg-decoded float32 16 kHz mono samples."""
import contextlib
import json
import os
import shutil
import subprocess
import sys


def resolve_ffmpeg():
    configured = os.environ.get("FFMPEG_BIN", "ffmpeg")
    found = shutil.which(configured)
    if found:
        return found
    for candidate in ("/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/bin/ffmpeg", "/snap/bin/ffmpeg"):
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    raise RuntimeError("ffmpeg executable not found; install ffmpeg or set FFMPEG_BIN to its absolute path")


def decode_audio(media_path):
    command = [
        resolve_ffmpeg(), "-hide_banner", "-loglevel", "error", "-i", media_path,
        "-vn", "-f", "s16le", "-ac", "1", "-acodec", "pcm_s16le", "-ar", "16000", "pipe:1",
    ]
    decoded = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if decoded.returncode:
        detail = decoded.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"ffmpeg could not decode audio (exit {decoded.returncode}): {detail or 'no diagnostic output'}")
    if not decoded.stdout:
        raise RuntimeError("ffmpeg decoded no audio samples; confirm the media contains an audio stream")

    import numpy as np
    samples = np.frombuffer(decoded.stdout, dtype="<i2").astype(np.float32)
    samples /= 32768.0
    return samples


def main():
    if len(sys.argv) != 2:
        raise SystemExit("usage: faster_whisper_transcribe.py MEDIA_PATH")
    media_path = os.path.abspath(sys.argv[1])
    if not os.path.isfile(media_path):
        raise FileNotFoundError(f"media file not found: {media_path}")

    model_name = os.environ.get("FASTER_WHISPER_MODEL", "small")
    device = os.environ.get("FASTER_WHISPER_DEVICE", "auto")
    compute_type = os.environ.get("FASTER_WHISPER_COMPUTE_TYPE", "int8")

    # Keep framework diagnostics off stdout so stdout remains one machine-readable JSON line.
    with contextlib.redirect_stdout(sys.stderr):
        import numpy  # noqa: F401 - ensure the runtime has the required numeric dependency
        from faster_whisper import WhisperModel
        audio = decode_audio(media_path)
        model = WhisperModel(model_name, device=device, compute_type=compute_type)
        segments, info = model.transcribe(audio, word_timestamps=True, vad_filter=True)
        words = []
        text = []
        for segment in segments:
            text.append(segment.text.strip())
            for item in segment.words or []:
                word = item.word.strip()
                if word:
                    words.append({"word": word, "start": float(item.start), "end": float(item.end)})

    result = {
        "words": words,
        "fullText": " ".join(part for part in text if part).strip(),
        "language": info.language,
        "sttProvider": "faster-whisper",
    }
    sys.stdout.write(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"faster-whisper transcription failed: {error}", file=sys.stderr)
        raise SystemExit(1)
