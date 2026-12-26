"""Keeps the TeraTTSv2 model in memory. Reads requests from stdin and answers on stdout, one JSON object per line."""

import json
import re
import sys
from pathlib import Path

model_dir = Path(sys.argv[1])
sys.path.insert(0, str(model_dir))

import numpy as np  # noqa: E402
import teratts  # noqa: E402

PAUSE = np.zeros(int(teratts.SAMPLE_RATE * 0.2), dtype=np.float32)
YO = "\u0451"

answers = sys.stdout
sys.stdout = sys.stderr   # a stray print of a library must not break the protocol

tts = teratts.load_model(model_dir)
yo_guesses = tts.accentizer.yo_homographs


def tagged(text):
    # The model can also switch to English inside a text, but then it garbles or drops the words around the switch
    return f"<ru>{re.sub(r'[<>+]', ' ', text)}</ru>"


def speak(parts, voice, out):
    # A text that already has the letter yo has it everywhere, and guessing it again only adds mistakes
    tts.accentizer.yo_homographs = {} if YO in "".join(parts).lower() else yo_guesses
    audio = []
    for part in parts:
        audio += [teratts.generate_speech(tts, tagged(part), voice), PAUSE]
    teratts.write_wav(Path(out), np.concatenate(audio))


for line in sys.stdin:
    request = json.loads(line)
    answer = {"id": request["id"]}
    try:
        speak(request["parts"], request["voice"], request["out"])
    except Exception as error:   # the process must survive a bad text
        answer["error"] = f"{type(error).__name__}: {error}"
    print(json.dumps(answer), file=answers, flush=True)
