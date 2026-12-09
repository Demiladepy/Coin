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
  3. Spends whatever time the voiceover has over the picture on an opening
     title sequence and a closing one, both of which arrive a line at a time
     rather than sitting still. A voiceover is usually longer than the take it
     describes, and that difference is the budget for the motion.
  4. Seats the capture on a 1920x1080 plate with the mark, the contract
     address and a progress bar, which is the difference between "a screen
     recording" and "a video".
  5. Writes the captions in CAPTIONS below into the band under the picture,
     each sliding up and fading as it arrives.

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
from urllib.parse import urlencode

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
W, H = 1920, 1080
# The seat in plate.html. Keep the two in step.
VX, VY, VW, VH = 130, 154, 1660, 771
RADIUS = 16
TEAL = (1, 157, 145)
PAPER = (255, 255, 255)
INK = (9, 9, 11)
TARGET = 177.0  # 2:57. YouTube shows 2:57, and a three-minute rule reads it as inside.
FPS = 30
# How the spare time splits between the open and the close. The close carries
# the link and the transaction hash, so it gets the larger share.
OPEN_SHARE = 0.3
OPEN_MAX = 11.0

# (start, end, eyebrow, line) in seconds of the ORIGINAL recording.
CAPTIONS = [
    (0.5, 6.5, "The demo", "Twelve beats. Each one is a single HTTP request, nothing typed"),
    (7.0, 13.5, "Read live", "64 of 100 CCD left this period, read off the contract on this request"),
    (14.5, 23.0, "Consent", "A human signs a sentence. The chain remembers its hash"),
    (24.0, 31.0, "Proof", "Every claim here links to a transaction on a public explorer"),
    (33.5, 42.0, "Beat 1", "The relationship, off the chain: cap, lease, policy hash"),
    (43.5, 50.0, "Beat 2", "The price and the account to pay. Ordinary x402, nothing of ours"),
    (51.0, 57.5, "Beat 3", "402 Payment Required. The agent is unmodified"),
    (59.0, 92.0, "Beat 3b", "A real payment, settling through Concordium's hosted facilitator"),
    (93.0, 99.0, "The cap moved", "remaining 64 to 46 CCD, settled_count 2 to 3, read back from the contract"),
    (100.0, 106.5, "Beat 4", "An action token: a receipt for a lease, not an authority"),
    (107.5, 112.5, "Beat 5", "The action the owner allowed is answered"),
    (113.5, 124.0, "Beat 6", "The same token, redirecting delivery: refused. No spending cap sees this"),
    (125.0, 132.5, "Beat 7", "All ten rules against the real relationship. Allowed"),
    (134.0, 149.0, "Beat 8", "Rule 10.7. Over the cap, and correct in every other respect"),
    (150.5, 157.0, "Beat 9", "Inside the cap, outside the policy. Scope, not spend"),
    (158.0, 164.5, "Beat 10", "Every decision this shop made, allowed and refused in one feed"),
    (165.5, 179.0, "Beat 11", "Which facilitator, which recorder, and whether the chain agrees"),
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


def shoot(html, png, **query):
    url = html.as_uri() + ("?" + urlencode(query) if query else "")
    run([edge(), "--headless=new", "--disable-gpu", "--hide-scrollbars",
         "--force-device-scale-factor=1", f"--window-size={W},{H}",
         f"--screenshot={png}", url])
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


def sequence(html, work, name, total, out_mp4, *, push=0.016, steps=4, hold_last=0.45):
    """
    One card revealed in `steps`, cross-fading, then held.

    The whole thing pushes in by `push` across its length. Two per cent is
    about the most a still frame takes before the movement itself becomes the
    thing a viewer is watching.
    """
    pngs = []
    for i in range(1, steps + 1):
        png = work / f"{name}{i}.png"
        shoot(html, png, step=i)
        pngs.append(png)
    # The reveal runs over the first (1 - hold_last) of the card's life, so the
    # finished state is on screen long enough to be read.
    reveal = total * (1 - hold_last)
    each = reveal / steps
    fade = min(0.7, each * 0.55)

    cmd = ["ffmpeg", "-y", "-v", "error"]
    for png in pngs:
        cmd += ["-loop", "1", "-t", f"{total:.3f}", "-i", str(png)]
    chain = [f"[0:v]format=rgba,fps={FPS},setsar=1[b0]"]
    tag = "b0"
    for i in range(1, steps):
        at = each * i
        chain.append(
            f"[{i}:v]format=rgba,fps={FPS},setsar=1,"
            f"fade=t=in:st={at:.3f}:d={fade:.3f}:alpha=1[s{i}]")
        chain.append(f"[{tag}][s{i}]overlay=0:0[b{i}]")
        tag = f"b{i}"
    frames = max(2, int(math.ceil(total * FPS)))
    # d=1, not d=frames. zoompan emits `d` frames for EVERY input frame, so
    # d=frames on a looped still renders the zoom of frame one and then the
    # -t cut throws the rest away: the card comes out frozen on its first
    # step. With d=1 each input frame makes one output frame and `on` is the
    # output frame counter the expression needs.
    chain.append(
        f"[{tag}]scale={W * 4}:{H * 4},"
        f"zoompan=z='1+{push}*on/{frames}':d=1:"
        f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s={W}x{H}:fps={FPS},"
        f"format=yuv420p[v]")
    cmd += ["-filter_complex", ";".join(chain), "-map", "[v]", "-t", f"{total:.3f}",
            "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-r", str(FPS), str(out_mp4)]
    run(cmd)
    return out_mp4


def build(recording, voices, out, reuse=False):
    work = HERE / "build"
    work.mkdir(exist_ok=True)
    plate = work / "plate.png"
    shoot(HERE / "plate.html", plate)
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
    total = spoken / k
    spare = total - picture / k
    if spare < 6.0:
        # The recording runs longer than the voiceover: take the speed from the
        # picture and give the cards a flat six seconds between them.
        k = (picture + 6.0) / TARGET
        total = TARGET
        spare = total - picture / k
    open_len = min(OPEN_MAX, spare * OPEN_SHARE)
    end_len = spare - open_len
    body = picture / k
    print(f"voice {spoken:.1f}s  picture {picture:.1f}s  speed {k:.3f}x  "
          f"open {open_len:.1f}s  body {body:.1f}s  close {end_len:.1f}s  "
          f"total {open_len + body + end_len:.1f}s")

    # --- the captions ----------------------------------------------------
    shots = []
    for n, (s, e, eyebrow, line) in enumerate(CAPTIONS):
        if s >= picture:
            continue
        png = work / f"cap{n:02d}.png"
        caption(eyebrow, line, png)
        shots.append((png, open_len + s / k, open_len + min(e, picture) / k))

    # --- the picture -----------------------------------------------------
    main = work / "main.mp4"
    cmd = ["ffmpeg", "-y", "-v", "error",
           "-loop", "1", "-i", str(plate),
           "-i", str(recording),
           "-loop", "1", "-i", str(work / "corners.png")]
    for png, _, _ in shots:
        cmd += ["-loop", "1", "-i", str(png)]
    chain = [
        f"[0:v]scale={W}:{H},format=rgba,fps={FPS},setsar=1[plate]",
        f"[1:v]setpts=PTS/{k:.6f},fps={FPS},scale={VW}:{VH}:flags=lanczos,"
        f"format=rgba,setsar=1,tpad=start_duration={open_len:.3f}:start_mode=clone[cap]",
        f"[plate][cap]overlay={VX}:{VY}:shortest=1[a]",
        f"[2:v]format=rgba,fps={FPS},setsar=1[corner]",
        "[a][corner]overlay=0:0[b]",
    ]
    tag = "b"
    for i, (_, s, e) in enumerate(shots):
        idx, nxt = 3 + i, f"c{i}"
        d = max(0.35, min(0.45, (e - s) / 4))
        chain.append(
            f"[{idx}:v]format=rgba,fps={FPS},setsar=1,"
            f"fade=t=in:st={s:.2f}:d={d:.2f}:alpha=1,"
            f"fade=t=out:st={e - d:.2f}:d={d:.2f}:alpha=1[o{i}]")
        # The slide is small on purpose: eight pixels reads as arrival, forty
        # reads as a transition and pulls the eye off the picture.
        chain.append(
            f"[{tag}][o{i}]overlay=0:'if(lt(t,{s + d:.2f}),"
            f"8*(1-(t-{s:.2f})/{d:.2f}),0)':enable='between(t,{s:.2f},{e:.2f})'[{nxt}]")
        tag = nxt
    body_end = open_len + body
    chain.append(
        f"[{tag}]drawbox=x=0:y={H - 4}:w='{W}*min(1,t/{open_len + body + end_len:.3f})':h=4:"
        f"color=0x019d91@0.95:t=fill,format=yuv420p[v]")
    cmd += ["-filter_complex", ";".join(chain), "-map", "[v]",
            "-t", f"{body_end:.3f}", "-c:v", "libx264", "-preset", "medium",
            "-crf", "19", "-pix_fmt", "yuv420p", "-r", str(FPS), str(main)]
    if reuse and main.exists():
        print("reusing", main.name)
    else:
        run(cmd)

    # --- the two card sequences ------------------------------------------
    # The opening card is cut into, not faded from black: the first frame of a
    # three-minute video is the one a scrubbing judge sees.
    opening = sequence(HERE / "open.html", work, "open", open_len + 0.9,
                       work / "open.mp4", push=0.012)
    closing = sequence(HERE / "endcard.html", work, "end", end_len + 0.9,
                       work / "tail.mp4", push=0.02)

    # --- join, and lay the voice over the whole thing --------------------
    run(["ffmpeg", "-y", "-v", "error",
         "-i", str(opening), "-i", str(main), "-i", str(closing), "-i", str(voice),
         "-filter_complex",
         f"[0:v][1:v]xfade=transition=fade:duration=0.9:offset={open_len:.3f}[ab];"
         f"[ab][2:v]xfade=transition=fade:duration=0.9:offset={body_end - 0.9:.3f},"
         f"format=yuv420p[v];"
         f"[3:a]atempo={k:.6f},afade=t=out:st={total - 1.4:.2f}:d=1.4[a]",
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
    p.add_argument("--reuse", action="store_true",
                   help="keep video/build/main.mp4 if it is already there")
    p.add_argument("--out", default=str(HERE / "coin-demo.mp4"))
    a = p.parse_args()
    build(Path(a.recording), [Path(v) for v in a.voice], Path(a.out), reuse=a.reuse)
