"""Records the dialogue in src/audio/lines.json with Qwen3-TTS, which runs locally.

Needs qwen_tts, torch, soundfile and ffmpeg. Writes src/assets/voice/<id>.mp3 and keeps the raw takes in art/build/voice.
Run: python tools/voices.py [id ...]
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from qwen_tts import Qwen3TTSModel

MODEL = "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice"
ROOT = Path(__file__).resolve().parent.parent
TAKES = ROOT / "art/build/voice"
OUT = ROOT / "src/assets/voice"
# Speaker, playback speed (which also shifts the pitch) and character.
CAST = {
    "grandpa": ("Eric", 0.93, "Very old man, 80 years old. Deep, low, hoarse voice. Slow and calm."),
    "teen": ("Aiden", 1.1, "A bored teenage boy with a light, young voice, talking casually."),
    "dad": ("Ryan", 1, "A middle-aged father with a deep, warm, firm voice, talking naturally at home."),
    "mom": ("Serena", 1, "A mother in her forties with a clear, lively voice, talking naturally at home."),
}
MOODS = {
    "wake": "Startled out of a nap, confused.",
    "bitten": "Sudden pain and annoyance.",
    "hear": "Suspicious and alert, slightly hushed.",
    "search": "Tense, hunting for something.",
    "miss": "Frustrated right after a near miss.",
    "calm": "Relieved, settling down.",
    "stir": "Mumbling in deep sleep, slow and slurred.",
    "woke": "Just woken up at night, groggy and annoyed.",
    "spray": "Dry, amused remark.",
    "hurry": "Brisk and cheerful in the morning.",
    "got": "Triumphant.",
    "chat": "Relaxed small talk on the sofa.",
    "morning": "Sleepy small talk in the morning.",
    "fan": "Talking a little louder than usual, over the noise of a fan.",
}


def script():
    """Yields (id, host, mood, text). The ids match src/audio/dialogue.ts."""
    lines = json.loads((ROOT / "src/audio/lines.json").read_text())
    for mood, part in lines.items():
        if isinstance(part, list):
            for i, talk in enumerate(part):
                for k, (host, text) in enumerate(talk):
                    yield f"{mood}_{i}_{k}", host, mood, text
        else:
            for host, texts in part.items():
                for i, text in enumerate(texts):
                    yield f"{mood}_{host}_{i}", host, mood, text


def trim(wave, rate):
    """Cuts silence at both ends."""
    loud = np.flatnonzero(np.abs(wave) > 0.02 * np.abs(wave).max())
    return wave[max(0, loud[0] - rate // 25) : loud[-1] + rate // 8]


def main(only):
    jobs = [j for j in script() if not only or j[0] in only]
    TAKES.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    device = "mps" if torch.backends.mps.is_available() else "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.float32 if device == "cpu" else torch.bfloat16
    model = Qwen3TTSModel.from_pretrained(MODEL, device_map=device, dtype=dtype, attn_implementation="sdpa")
    for at in range(0, len(jobs), 12):
        part = jobs[at : at + 12]
        waves, rate = model.generate_custom_voice(
            text=[j[3].replace("’", "'") for j in part],
            language=["English"] * len(part),
            speaker=[CAST[j[1]][0] for j in part],
            instruct=[f"{CAST[j[1]][2]} {MOODS[j[2]]}" for j in part],
        )
        for (name, host, *_), wave in zip(part, waves):
            wave = trim(np.asarray(wave, dtype=np.float32), rate)
            take = TAKES / f"{name}.wav"
            sf.write(take, wave, rate)
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-i", take, "-af", f"asetrate={rate * CAST[host][1]:.0f},aresample=24000,loudnorm=I=-17:TP=-2", "-ar", "24000"]
                + ["-ac", "1", "-b:a", "48k", "-map_metadata", "-1", OUT / f"{name}.mp3"],
                check=True,
            )
            print(f"{name}: {len(wave) / rate:.2f} s", flush=True)


if __name__ == "__main__":
    main(set(sys.argv[1:]))
