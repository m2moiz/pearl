"""Tests for ROI handling (Step 5): full-image, RGBA cutout (real Eyes-defy form),
binary mask (with resize), and bbox. Synthetic fixtures with known pixel counts."""

from __future__ import annotations

import numpy as np
from PIL import Image

from heal_anemia import schema
from heal_anemia.features import get_roi, load_rgb


def test_full_image_roi_returns_all_pixels(tmp_path):
    img = (np.arange(4 * 4 * 3).reshape(4, 4, 3) % 256).astype("uint8")
    p = tmp_path / "a.png"
    Image.fromarray(img).save(p)
    res = get_roi({"image_path": str(p), "roi_type": schema.ROI_FULL_IMAGE, "mask_path": None})
    assert res.pixels.shape == (16, 3)
    assert res.mask.all()


def test_rgba_cutout_uses_alpha_and_cutout_rgb(tmp_path):
    # Mirrors the real Eyes-defy mask: an RGBA cutout. ROI pixels must come from the mask
    # file's RGB where alpha>127 -- NOT from the raw jpg.
    raw = np.full((6, 6, 3), 10, "uint8")
    rp = tmp_path / "raw.jpg"
    Image.fromarray(raw).save(rp)
    cut = np.zeros((6, 6, 4), "uint8")
    cut[1:3, 1:3, :3] = [200, 120, 140]
    cut[1:3, 1:3, 3] = 255  # alpha marks the ROI
    mp = tmp_path / "cut.png"
    Image.fromarray(cut, mode="RGBA").save(mp)
    res = get_roi({"image_path": str(rp), "roi_type": schema.ROI_MASK, "mask_path": str(mp)})
    assert res.pixels.shape == (4, 3)
    assert (res.pixels == [200, 120, 140]).all()  # from cutout, not the raw jpg (value 10)
    assert res.mask.sum() == 4


def test_binary_mask_selects_image_pixels(tmp_path):
    img = np.full((4, 4, 3), 100, "uint8")
    p = tmp_path / "i.png"
    Image.fromarray(img).save(p)
    m = np.zeros((4, 4), "uint8")
    m[0:2, 0:2] = 255
    mp = tmp_path / "m.png"
    Image.fromarray(m, mode="L").save(mp)
    res = get_roi({"image_path": str(p), "roi_type": schema.ROI_MASK, "mask_path": str(mp)})
    assert res.pixels.shape == (4, 3)
    assert res.mask.sum() == 4


def test_binary_mask_resized_to_image(tmp_path):
    img = np.full((8, 8, 3), 50, "uint8")
    p = tmp_path / "i.png"
    Image.fromarray(img).save(p)
    m = np.zeros((4, 4), "uint8")
    m[:2, :] = 255  # top half
    mp = tmp_path / "m.png"
    Image.fromarray(m, mode="L").save(mp)
    res = get_roi({"image_path": str(p), "roi_type": schema.ROI_MASK, "mask_path": str(mp)})
    assert res.mask.shape == (8, 8)
    assert res.mask.sum() == 32  # top half of 8x8


def test_bbox_roi_crops(tmp_path):
    img = np.full((6, 6, 3), 10, "uint8")
    p = tmp_path / "i.png"
    Image.fromarray(img).save(p)
    res = get_roi(
        {"image_path": str(p), "roi_type": schema.ROI_BBOX, "mask_path": None, "bbox": (1, 1, 3, 3)}
    )
    assert res.pixels.shape == (4, 3)
    assert res.mask.sum() == 4


def test_load_rgb_drops_alpha(tmp_path):
    rgba = np.dstack([np.full((3, 3), 20, "uint8")] * 4)
    p = tmp_path / "a.png"
    Image.fromarray(rgba, mode="RGBA").save(p)
    assert load_rgb(p).shape == (3, 3, 3)


def test_load_rgb_falls_back_to_cv2_when_pil_fails(tmp_path, monkeypatch):
    # Many Eyes-defy PNGs have a malformed iCCP chunk that PIL rejects but cv2 reads fine.
    img = np.zeros((4, 4, 3), "uint8")
    img[:] = [10, 20, 30]
    p = tmp_path / "x.png"
    Image.fromarray(img).save(p)

    import heal_anemia.features.roi as roimod

    def _raise(*args, **kwargs):
        raise OSError("simulated PIL iCCP rejection")

    monkeypatch.setattr(roimod.Image, "open", _raise)
    out = roimod.load_rgb(p)
    assert out.shape == (4, 4, 3)
    assert (out[0, 0] == [10, 20, 30]).all()  # correct RGB order after cv2 BGR->RGB
