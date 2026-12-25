"""Builds the Microsoft Store trailer, its thumbnail, and the 16:9 Super hero art.

The trailer re-frames two portrait captures of the real app from the website, the
taskbar fly-in (`mote-website/scripts/record-feature-demos.cjs`) and then the hero
demonstration (`mote-website/scripts/record-hero-demo.cjs`), onto the Store
screenshots' backdrop with one caption per chapter. Partner Center wants a
1920 x 1080 H.264 MP4 and a 1920 x 1080 PNG thumbnail, and only shows trailers at
the top of the listing when Super hero art is present.

Needs a full FFmpeg build with libx264 (`FFMPEG_PATH`, otherwise `ffmpeg` on PATH)
and the website repository beside this one (`MOTE_WEBSITE` to point elsewhere).
"""

import importlib.util
import os
import subprocess
import tempfile
from pathlib import Path
from typing import NamedTuple

from PIL import Image, ImageEnhance, ImageFilter, ImageOps


ROOT = Path(__file__).resolve().parents[1]
WEBSITE = Path(os.environ.get("MOTE_WEBSITE", ROOT.parent / "mote-website"))
PRODUCT = WEBSITE / "public" / "product"
POSTER = ROOT / "store-assets" / "screenshots" / "raw" / "11-taskbar-lights.png"
TRAILER = ROOT / "store-assets" / "trailer"
FFMPEG = os.environ.get("FFMPEG_PATH", "ffmpeg")

_spec = importlib.util.spec_from_file_location("store_screenshots", ROOT / "scripts" / "build-store-screenshots.py")
shots = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(shots)

W, H = shots.W, shots.H
FPS = 24
FADE = 0.35
RADIUS = 18
CROSSFADE = 0.5


class Segment(NamedTuple):
    demo: Path
    box: tuple[int, int, int, int]
    seconds: float
    chapters: list[tuple[float, str, str]]


# Each box keeps its capture's shape, at the height of the screenshots' window.
# Chapter starts are seconds into that capture. The hero's come from the manifest
# record-hero-demo.cjs leaves in mote-website/node_modules/.cache/hero-demo.
# Re-check them whenever a capture is redone.
FLYOUT_BOX = (1077, 65, 607, 950)
SEGMENTS = [
    Segment(
        PRODUCT / "mote-taskbar-flyout-demo.mp4",
        FLYOUT_BOX,
        27.5,
        [
            (0.0, "One click from\nthe taskbar.", "Open your lights right\nbeside the clock."),
            (6.8, "Set the\nroom's mood.", "Dim a room, then apply\na Hue scene."),
            (13.8, "Adjust just\none lamp.", "Open a room to reach\neach light in it."),
            (19.6, "A warmer screen\nat night.", "Follow a schedule, or adjust\nyour screen by hand with Pro."),
        ],
    ),
    Segment(
        PRODUCT / "mote-hero-demo-hd.mp4",
        (950, 65, 860, 950),
        31.0,
        [
            (0.0, "Your whole home\nin one app.", "See every room and zone\nat a glance."),
            (8.79, "Go into\nany room.", "Its scenes and lights,\ntogether."),
            (16.79, "Fine-tune\none light.", "Pick any color, or a\nwarmer white."),
        ],
    ),
]


def backdrop(box: tuple[int, int, int, int]) -> Image.Image:
    canvas = shots.base_canvas(0)
    shots.draw_brand(canvas)
    shots.draw_tag(canvas, "A QUICK TOUR")
    shots.draw_shadow(canvas, box, RADIUS)
    return canvas


def frame_over(back: Image.Image, box: tuple[int, int, int, int]) -> Image.Image:
    """The backdrop with a rounded hole where the demo plays, laid over the video
    to round its corners."""
    x, y, width, height = box
    alpha = Image.new("L", (W, H), 255)
    alpha.paste(ImageOps.invert(shots.rounded_mask((width, height), RADIUS)), (x, y))
    frame = back.copy()
    frame.putalpha(alpha)
    return frame


def caption(title: str, subtitle: str, max_width: int) -> Image.Image:
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    shots.draw_heading(layer, title, subtitle, max_width=max_width)
    return layer


def encode(work: Path) -> None:
    inputs: list[str] = []
    graph: list[str] = []
    count = 0

    def add(*args: str) -> int:
        nonlocal count
        inputs.extend(args)
        count += 1
        return count - 1

    for number, (demo, box, seconds, chapters) in enumerate(SEGMENTS):
        length = f"{seconds:.3f}"

        def still(name: str) -> int:
            return add("-loop", "1", "-framerate", str(FPS), "-t", length, "-i", str(work / f"{number}-{name}.png"))

        x, y, width, height = box
        back, video, frame = still("backdrop"), add("-t", length, "-i", str(demo)), still("frame")
        graph.append(f"[{video}:v]fps={FPS},scale={width}:{height}:flags=lanczos,setsar=1[s{number}demo]")
        graph.append(f"[{back}:v][s{number}demo]overlay={x}:{y}[s{number}v0]")
        graph.append(f"[s{number}v0][{frame}:v]overlay=0:0[s{number}v1]")
        last = f"s{number}v1"
        for index, (start, _, _) in enumerate(chapters):
            filters = ["format=rgba"]
            if index > 0:
                filters.append(f"fade=t=in:st={start:.3f}:d={FADE}:alpha=1")
            if index + 1 < len(chapters):
                filters.append(f"fade=t=out:st={chapters[index + 1][0] - FADE:.3f}:d={FADE}:alpha=1")
            graph.append(f"[{still(f'caption-{index}')}:v]{','.join(filters)}[s{number}c{index}]")
            graph.append(f"[{last}][s{number}c{index}]overlay=0:0[s{number}v{index + 2}]")
            last = f"s{number}v{index + 2}"
        graph.append(f"[{last}]format=yuv420p,settb=AVTB[s{number}]")

    first, second = SEGMENTS
    total = first.seconds + second.seconds - CROSSFADE
    graph.append(f"[s0][s1]xfade=transition=fade:duration={CROSSFADE}:offset={first.seconds - CROSSFADE:.3f}[joined]")
    graph.append(f"[joined]fade=t=in:st=0:d=0.5,fade=t=out:st={total - 0.8:.3f}:d=0.8,format=yuv420p[out]")
    length = f"{total:.3f}"
    silence = add("-f", "lavfi", "-t", length, "-i", "anullsrc=channel_layout=stereo:sample_rate=48000")

    # Partner Center's MP4 guidance: H.264 High profile, progressive, two B-frames,
    # closed GOPs of half the frame rate, AAC-LC stereo at 48 kHz. The demo is
    # silent, so the audio track is silence. CRF 27 keeps the file under 10 MB,
    # small enough to upload through browser automation; the Store re-encodes
    # trailers anyway.
    subprocess.run(
        [
            FFMPEG, "-hide_banner", "-loglevel", "error", "-y", *inputs,
            "-filter_complex", ";".join(graph),
            "-map", "[out]", "-map", f"{silence}:a",
            "-c:v", "libx264", "-profile:v", "high", "-preset", "slow", "-crf", "27",
            "-maxrate", "50M", "-bufsize", "50M",
            "-g", str(FPS // 2), "-keyint_min", str(FPS // 2), "-sc_threshold", "0", "-bf", "2", "-flags", "+cgop",
            "-r", str(FPS),
            "-c:a", "aac", "-b:a", "384k", "-ar", "48000", "-ac", "2",
            "-t", length, "-movflags", "+faststart", "-map_metadata", "-1",
            str(TRAILER / "mote-desktop-trailer.mp4"),
        ],
        check=True,
    )


def render_thumbnail() -> None:
    canvas = backdrop(FLYOUT_BOX)
    x, y, width, height = FLYOUT_BOX
    poster = ImageOps.fit(Image.open(POSTER).convert("RGB"), (width, height), method=Image.Resampling.LANCZOS)
    canvas.paste(poster, (x, y), shots.rounded_mask((width, height), RADIUS))
    shots.draw_heading(
        canvas,
        "Watch Mote\nat work.",
        "Your lights and your screen,\nfrom the taskbar and the app.",
        max_width=x - 180,
    )
    canvas.convert("RGB").save(TRAILER / "trailer-thumbnail.png")


def render_super_hero_art() -> None:
    """Microsoft asks for no text and no app UI here, so it is the backdrop and
    the app icon, kept out of the bottom third."""
    bg = ImageOps.fit(Image.open(shots.BACKDROP).convert("RGB"), (W, H), method=Image.Resampling.LANCZOS)
    canvas = ImageEnhance.Brightness(bg).enhance(0.9).convert("RGBA")
    icon = Image.open(shots.ICON).convert("RGBA")
    size, center_y = 320, 420

    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    glow.alpha_composite(icon.resize((size * 2, size * 2), Image.Resampling.LANCZOS), ((W - size * 2) // 2, center_y - size))
    glow = glow.filter(ImageFilter.GaussianBlur(90))
    glow.putalpha(glow.getchannel("A").point(lambda a: int(a * 0.6)))
    canvas.alpha_composite(glow)

    canvas.alpha_composite(icon.resize((size, size), Image.Resampling.LANCZOS), ((W - size) // 2, center_y - size // 2))
    canvas.convert("RGB").save(TRAILER / "super-hero-art.png")


def main() -> None:
    TRAILER.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        for number, (_, box, _, chapters) in enumerate(SEGMENTS):
            back = backdrop(box)
            back.convert("RGB").save(work / f"{number}-backdrop.png")
            frame_over(back, box).save(work / f"{number}-frame.png")
            for index, (_, title, subtitle) in enumerate(chapters):
                caption(title, subtitle, box[0] - 180).save(work / f"{number}-caption-{index}.png")
        encode(work)
    render_thumbnail()
    render_super_hero_art()


if __name__ == "__main__":
    main()
