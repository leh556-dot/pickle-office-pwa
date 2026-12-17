"""피클 사무실 앱 아이콘 생성 — 어두운 남색 바탕에 사무실 건물 한 채와 초록 신호등.
외부 이미지 없이 도형만으로 그린다. 4배 크기로 그린 뒤 줄여서 계단을 없앤다.
"""
from PIL import Image, ImageDraw

BG_TOP = (17, 27, 47)
BG_BOT = (11, 15, 23)
WALL = (226, 232, 240)
WIN_DARK = (51, 65, 85)
WIN_LIT = (37, 99, 235)
LIVE = (74, 222, 128)


def gradient(size):
    img = Image.new("RGB", (size, size), BG_BOT)
    px = img.load()
    for y in range(size):
        t = y / max(1, size - 1)
        # 위에서 아래로 살짝 밝아졌다 어두워지는 결
        k = (1 - abs(t - 0.18) * 1.35)
        k = max(0.0, min(1.0, k))
        c = tuple(int(BG_BOT[i] + (BG_TOP[i] - BG_BOT[i]) * k) for i in range(3))
        for x in range(size):
            px[x, y] = c
    return img


def draw_icon(size=1024, scale=1.0, rounded=True):
    """scale < 1 이면 maskable 용: 바탕은 꽉 채우고 그림만 가운데로 줄인다."""
    S = size
    img = gradient(S).convert("RGBA")
    d = ImageDraw.Draw(img, "RGBA")

    if rounded:
        # 둥근 모서리 마스크 (any 용 아이콘)
        mask = Image.new("L", (S, S), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.22), fill=255)
        base = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        base.paste(img, (0, 0), mask)
        img = base
        d = ImageDraw.Draw(img, "RGBA")

    # 건물 본체 (가운데, 살짝 아래)
    w, h = int(S * 0.42 * scale), int(S * 0.40 * scale)
    cx, cy = S // 2, int(S * 0.56)
    x0, y0 = cx - w // 2, cy - h // 2
    x1, y1 = x0 + w, y0 + h
    d.rounded_rectangle([x0, y0, x1, y1], radius=int(S * 0.035), fill=WALL)

    # 옥상 안테나
    ax = cx
    d.rounded_rectangle([ax - int(S * 0.012), y0 - int(S * 0.085), ax + int(S * 0.012), y0],
                        radius=int(S * 0.012), fill=WALL)
    d.ellipse([ax - int(S * 0.022), y0 - int(S * 0.105), ax + int(S * 0.022), y0 - int(S * 0.061)], fill=LIVE)

    # 창문 2열 3행
    gw = int(w * 0.22)
    gh = int(h * 0.155)
    gx = int(w * 0.17)
    gy = int(h * 0.16)
    colors = [(WIN_LIT, WIN_DARK), (WIN_DARK, WIN_DARK), (WIN_DARK, LIVE)]
    for r in range(3):
        for c in range(2):
            wx = x0 + gx + c * (gw + gx)
            wy = y0 + gy + r * (gh + gy)
            d.rounded_rectangle([wx, wy, wx + gw, wy + gh], radius=int(S * 0.008), fill=colors[r][c])

    # 아래쪽 신호 점 (살아 있음)
    r2 = int(S * 0.030 * scale)
    d.ellipse([cx - r2, y1 + int(S * 0.045 * scale) - r2, cx + r2, y1 + int(S * 0.045 * scale) + r2], fill=LIVE)

    # 창틀 살짝 (가운데 세로 홈)
    d.rounded_rectangle([cx - int(S * 0.006), y0 + int(h * 0.10), cx + int(S * 0.006), y1 - int(h * 0.10)],
                        radius=int(S * 0.006), fill=(203, 213, 225))
    return img


if __name__ == "__main__":
    import os
    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "icons")
    os.makedirs(out, exist_ok=True)

    any_icon = draw_icon(1024, 1.0, rounded=True)
    any_icon.resize((512, 512), Image.LANCZOS).save(f"{out}/icon-512.png")
    any_icon.resize((192, 192), Image.LANCZOS).save(f"{out}/icon-192.png")
    any_icon.resize((180, 180), Image.LANCZOS).save(f"{out}/apple-touch-icon.png")

    mask_icon = draw_icon(1024, 0.78, rounded=False)
    mask_icon.resize((512, 512), Image.LANCZOS).save(f"{out}/icon-maskable-512.png")
    print("saved:", sorted(os.listdir(out)))
