from __future__ import annotations

import json
import math


def _is_map_surface(item: object) -> bool:
    if not isinstance(item, dict):
        return False
    metadata = item.get("metadata")
    return (
        isinstance(metadata, dict)
        and metadata.get("type") == "image"
        and metadata.get("mode") == "map"
    )


def preserve_map_surface_positions(
    existing_items: list[dict],
    updated_items: list[dict],
) -> list[dict]:
    positions = {
        item["id"]: (item["x"], item["y"])
        for item in existing_items
        if _is_map_surface(item)
        and isinstance(item.get("id"), str)
        and isinstance(item.get("x"), (int, float))
        and not isinstance(item.get("x"), bool)
        and math.isfinite(item["x"])
        and isinstance(item.get("y"), (int, float))
        and not isinstance(item.get("y"), bool)
        and math.isfinite(item["y"])
    }
    if not positions:
        return updated_items

    return [
        {**item, "x": positions[item["id"]][0], "y": positions[item["id"]][1]}
        if _is_map_surface(item) and item.get("id") in positions
        else item
        for item in updated_items
    ]


def point_on_map_surface(items_json: str | None, x: float, z: float) -> bool:
    items = json.loads(items_json or "[]")
    if not isinstance(items, list):
        raise ValueError("Scene items must be a JSON list")

    for item in items:
        if not _is_map_surface(item):
            continue
        metadata = item["metadata"]

        scale = float(item.get("scale", 1.0))
        aspect = float(metadata.get("aspect") or 1.0)
        if aspect <= 0:
            aspect = 1.0
        scale_x = float(metadata.get("scaleX") if metadata.get("scaleX") is not None else 1.0)
        scale_y = float(metadata.get("scaleY") if metadata.get("scaleY") is not None else 1.0)
        width = max(0.01, scale * scale_x)
        depth = max(0.01, scale * scale_y / aspect)

        dx = x - float(item.get("x", 0.0))
        dz = z - float(item.get("y", 0.0))
        radians = math.radians(float(item.get("rotation", 0.0)))
        local_x = dx * math.cos(radians) - dz * math.sin(radians)
        local_z = dx * math.sin(radians) + dz * math.cos(radians)
        if abs(local_x) <= width / 2 and abs(local_z) <= depth / 2:
            return True

    return False
