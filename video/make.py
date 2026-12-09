"""
Cut the demo video: the screen recording, the voiceover, and the motion on top.

    python video/make.py --recording "<path to .mp4>" \
        --voice a.mp3 --voice b.mp3 --voice c.mp3 --out video/coin-demo.mp4

Why a script and not an editor. The recording gets re-taken (the first one was
made against a shop process that had been started before the relationship was
replaced, so half of it refused with `policy_hash_mismatch` and the refusals
were correct). Re-cutting a take has to cost one command, or it does not
happen on the night.

What it does, in order:

  1. Trims the silence at the head of each voice track and joins them.
  2. Picks one speed for the voice and the picture, so they never drift
     apart, and chooses it so the finished file lands just under three
     minutes. Judges with a three-minute rule mean it.
  3. Seats the capture on a 1920x1080 plate with the mark, the contract
     address and a progress bar, which is the difference between "a screen
     recording" and "a video".
  4. Writes the captions in CAPTIONS below into the band under the picture,
     each sliding up and fading as it arrives.
  5. Holds on an end card for whatever the voiceover still has to say.

Every time in CAPTIONS is a second of the ORIGINAL recording. The script
rescales them, so re-timing after a new take means reading the new recording's
clock, not doing arithmetic.
"""

import argparse
import json
import math
import os
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
W, H = 1920, 1080
# The seat in plate.html. Keep the two in step.
VX, VY, VW, VH = 130, 154, 1660, 771
RADIUS = 16
TEAL = (1, 157, 145)
PAPER = (255, 255, 255)
FOG = (159, 159, 169)
INK = (9, 9, 11)
TARGET = 177.0  # 2:57. YouTube rounds up, so this reads as 3:00 and is under it.
FPS = 30

# (start, end, eyebrow, line) in seconds of the ORIGINAL recording.
CAPTIONS = [
    (0.6, 7.0, "Coin", "Standing, scoped, revocable authority for AI agents"),
    (9.0, 16.0, "The claim", "x402 checks nine rules. None asks if the agent was allowed to spend."),
    (16.5, 23.0, "Read live", "Every number on this page came from the contract on this request"),
    (34.0, 42.0, "The console", "Twelve beats. Each one is a single HTTP request, nothing typed"),
    (44.0, 52.0, "Beat 1", "The relationship, off the chain: cap, lease, policy hash"),
    (60.0, 68.0, "Beat 3", "402 Payment Required. The agent is unmodified x402"),
    (70.0, 84.0, "Beat 3b", "A real payment settles, and the cap moves in the same request"),
    (86.0, 94.0, "Beat 4", "An action token: a receipt for a lease, not an authority"),
    (96.0, 108.0, "Beat 5", "The action the owner allowed is answered"),
    (109.0, 122.0, "Beat 6", "The same token, redirecting delivery: refused. No cap would see this"),
    (131.0, 142.0, "Beat 7", "Would you allow this? All ten rules, with the first refusal named"),
    (145.0, 157.0, "Beat 8", "Over the cap. Correct in every other respect, refused on chain"),
    (158.0, 168.0, "Beat 9", "Inside the cap, outside the policy. Scope, not spend"),
    (169.0, 180.0, "Beat 10", "Every decision this shop made, allowed and refused in one feed"),
    (181.0, 196.0, "Beat 11", "Which facilitator, which recorder, and whether the chain agrees"),
]


def run(args, **kw):
    return subprocess.run(args, check=True, capture_output=True, text=True, **kw)


def probe(path):
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
               "-of", "json", str(path)]).stdout
    return float(json.loads(out)["format"]["duration"])


def edge():
    for candidate in [
        os.environ.get("EDGE"),
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        shutil.which("msedge"),
    ]:
        if candidate and Path(candidate).exists():
            return candidate
    sys.exit("No Edge to render the plate with. Set EDGE to a Chromium binary.")


def shoot(html, png):
    run([edge(), "--headless=new", "--disable-gpu", "--hide-scrollbars",
         "--force-device-scale-factor=1", f"--window-size={W},{H}",
         f"--screenshot={png}", html.as_uri()])
    with Image.open(png) as im:
        if im.size != (W, H):
            im.resize((W, H), Image.LANCZOS).save(png)


def font(name, size):
    return ImageFont.truetype(rf"C:\Windows\Fonts\{name}", size)


def tracked(draw, xy, text, fnt, fill, track=0.0):
    """Draw with letter spacing, which PIL does not do and small caps need."""
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=fnt, fill=fill)
        x += draw.textlength(ch, font=fnt) + track
    return x


def corners(plate_png, out_png):
    """
    The plate's own pixels, punched back over the video's square corners.

    Overlaying a flat colour would leave a seam where the wash crosses the
    card, so the corner wedges are cut out of the rendered plate itself.
    """
    plate = Image.open(plate_png).convert("RGBA")
    mask = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(mask)
    d.rectangle([VX, VY, VX + VW - 1, VY + VH - 1], fill=255)
    d.rounded_rectangle([VX, VY, VX + VW - 1, VY + VH - 1], RADIUS, fill=0)
    plate.putalpha(mask)
    ring = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(ring).rounded_rectangle(
        [VX, VY, VX + VW - 1, VY + VH - 1], RADIUS, outline=(255, 255, 255, 36), width=1)
    Image.alpha_composite(plate, ring).save(out_png)


def caption(eyebrow, line, out_png):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    y = VY + VH + 44
    tracked(d, (VX + 3, y), eyebrow.upper(), font("segoeuib.ttf", 17), TEAL + (255,), track=2.1)
    d.text((VX, y + 32), line, font=font("segoeui.ttf", 35), fill=PAPER + (248,))
    im.save(out_png)


def build(recording, voices, out):
    work = HERE / "build"
    work.mkdir(exist_ok=True)
    plate, endcard = work / "plate.png", work / "endcard.png"
    shoot(HERE / "plate.html", plate)
    shoot(HERE / "endcard.html", endcard)
    corners(plate, work / "corners.png")

    # --- the voice -------------------------------------------------------
    # silenceremove only at the head: a pause he left in the middle is a pause
    # he meant, and cutting it would land the words on the wrong picture.
    parts = []
    for i, v in enumerate(voices):
        part = work / f"voice{i}.wav"
        run(["ffmpeg", "-y", "-v", "error", "-i", str(v),
             "-af", "silenceremove=start_periods=1:start_threshold=-40dB:start_silence=0.25,"
                    "highpass=f=85,afftdn=nf=-26,acompressor=ratio=3:threshold=-20dB,"
                    "loudnorm=I=-15:TP=-1.5:LRA=11,aresample=48000",
             "-ac", "1", str(part)])
        parts.append(part)
    listing = work / "voices.txt"
    listing.write_text("".join(f"file '{p.as_posix()}'\n" for p in parts), encoding="utf8")
    voice = work / "voice.wav"
    run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(listing),
         "-af", "apad=pad_dur=0.35", "-c:a", "pcm_s16le", str(voice)])

    spoken, picture = probe(voice), probe(recording)
    # One speed for both, so the words never slide off the picture.
    k = max(1.0, spoken / TARGET)
    hold = spoken / k - picture / k
    if hold < 5.0:
        # He narrated less than the recording runs; take the speed from the
        # picture instead and let the end card be a flat five seconds.
        k = (picture + 5.0) / TARGET
        hold = TARGET - picture / k
    print(f"voice {spoken:.1f}s  picture {picture:.1f}s  speed {k:.3f}x  "
          f"end card {hold:.1f}s  total {picture / k + hold:.1f}s")

    # --- the captions ----------------------------------------------------
    shots, overlays, inputs = [], [], []
    for n, (s, e, eyebrow, line) in enumerate(CAPTIONS):
        if s >= picture:
            continue
        png = work / f"cap{n:02d}.png"
        caption(eyebrow, line, png)
        shots.append((png, s / k, min(e, picture) / k))

    # --- the picture -----------------------------------------------------
    main = work / "main.mp4"
    cmd = ["ffmpeg", "-y", "-v", "error",
           "-loop", "1", "-i", str(plate),
           "-i", str(recording),
           "-loop", "1", "-i", str(work / "corners.png")]
    for png, _, _ in shots:
        cmd += ["-loop", "1", "-i", str(png)]
    chain = [
        f"[0:v]scale={W}:{H},format=rgba,fps={FPS}[plate]",
        f"[1:v]setpts=PTS/{k:.6f},fps={FPS},scale={VW}:{VH}:flags=lanczos,format=rgba[cap]",
        f"[plate][cap]overlay={VX}:{VY}:shortest=1[a]",
        f"[2:v]format=rgba,fps={FPS}[corner]",
        "[a][corner]overlay=0:0[b]",
    ]
    tag = "b"
    for i, (_, s, e) in enumerate(shots):
        idx, nxt = 3 + i, f"c{i}"
        d = max(0.35, min(0.45, (e - s) / 4))
        chain.append(
            f"[{idx}:v]format=rgba,fps={FPS},"
            f"fade=t=in:st={s:.2f}:d={d:.2f}:alpha=1,"
            f"fade=t=out:st={e - d:.2f}:d={d:.2f}:alpha=1[o{i}]")
        # The slide is small on purpose: eight pixels reads as arrival, forty
        # reads as a transition and pulls the eye off the picture.
        chain.append(
            f"[{tag}][o{i}]overlay=0:'if(lt(t,{s + d:.2f}),"
            f"8*(1-(t-{s:.2f})/{d:.2f}),0)':enable='between(t,{s:.2f},{e:.2f})'[{nxt}]")
        tag = nxt
    total_picture = picture / k
    chain.append(
        f"[{tag}]drawbox=x=0:y={H - 4}:w='{W}*min(1,t/{total_picture:.3f})':h=4:"
        f"color=0x019d91@0.95:t=fill,format=yuv420p[v]")
    cmd += ["-filter_complex", ";".join(chain), "-map", "[v]",
            "-t", f"{total_picture:.3f}", "-c:v", "libx264", "-preset", "medium",
            "-crf", "19", "-pix_fmt", "yuv420p", "-r", str(FPS), str(main)]
    run(cmd)

    # --- the end card ----------------------------------------------------
    tail = work / "tail.mp4"
    frames = max(2, int(math.ceil((hold + 1.2) * FPS)))
    run(["ffmpeg", "-y", "-v", "error", "-loop", "1", "-i", str(endcard),
         "-filter_complex",
         # A push of two per cent across the whole hold. Any more and a still
         # frame starts to look like a mistake.
         f"scale={W * 4}:{H * 4},zoompan=z='1+0.02*on/{frames}':d={frames}:"
         f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s={W}x{H}:fps={FPS},"
         f"format=yuv420p[v]",
         "-map", "[v]", "-t", f"{hold + 1.2:.3f}", "-c:v", "libx264",
         "-preset", "medium", "-crf", "19", "-r", str(FPS), str(tail)])

    # --- join, and lay the voice over the whole thing --------------------
    run(["ffmpeg", "-y", "-v", "error", "-i", str(main), "-i", str(tail), "-i", str(voice),
         "-filter_complex",
         f"[0:v][1:v]xfade=transition=fade:duration=0.8:offset={total_picture - 0.8:.3f},"
         f"format=yuv420p[v];"
         f"[2:a]atempo={k:.6f},afade=t=out:st={spoken / k - 1.2:.2f}:d=1.2[a]",
         "-map", "[v]", "-map", "[a]",
         "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p",
         "-profile:v", "high", "-level", "4.1", "-movflags", "+faststart",
         "-c:a", "aac", "-b:a", "192k", "-ar", "48000", str(out)])
    print(f"{out}  {probe(out):.2f}s  {Path(out).stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--recording", required=True)
    p.add_argument("--voice", action="append", required=True,
                   help="repeat in the order the words are spoken")
    p.add_argument("--out", default=str(HERE / "coin-demo.mp4"))
    a = p.parse_args()
    build(Path(a.recording), [Path(v) for v in a.voice], Path(a.out))
