import io
import os
from collections import deque

from django.conf import settings
from django.urls import reverse
from PIL import Image


ARCHETYPE_ANCHORS = {
    'tops': {
        'anchor': 'torso',
        'width_ratio': 2.25,
        'height_ratio': 1.38,
        'shoulder_y_ratio': 0.14,
        'top_offset': -0.14,
        'z_index': 20,
    },
    'outerwear': {
        'anchor': 'torso',
        'width_ratio': 2.35,
        'height_ratio': 1.42,
        'shoulder_y_ratio': 0.16,
        'top_offset': -0.16,
        'z_index': 30,
    },
    'dress': {
        'anchor': 'full_body',
        'width_ratio': 2.05,
        'height_ratio': 1.06,
        'shoulder_y_ratio': 0.08,
        'top_offset': -0.05,
        'z_index': 25,
    },
    'bottoms': {
        'anchor': 'legs',
        'width_ratio': 1.75,
        'height_ratio': 1.08,
        'shoulder_y_ratio': 0.04,
        'top_offset': -0.05,
        'z_index': 15,
    },
    'footwear': {
        'anchor': 'feet',
        'width_ratio': 1.35,
        'height_ratio': 0.48,
        'shoulder_y_ratio': 0.25,
        'top_offset': -0.18,
        'z_index': 35,
    },
    'accessories': {
        'anchor': 'waist',
        'width_ratio': 1.30,
        'height_ratio': 0.36,
        'shoulder_y_ratio': 0.50,
        'top_offset': -0.12,
        'z_index': 32,
    },
}

SLUG_ANCHOR_OVERRIDES = {
    'structured-wool-blend-overcoat': {
        'width_ratio': 1.98,
        'height_ratio': 1.75,
        'shoulder_y_ratio': 0.11,
        'top_offset': -0.11,
    },
    'oversized-heavyweight-french-terry-hoodie': {
        'width_ratio': 2.48,
        'height_ratio': 1.45,
        'shoulder_y_ratio': 0.22,
        'top_offset': -0.22,
    },
    'heavy-cotton-boxy-crewneck-t-shirt': {
        'width_ratio': 2.25,
        'height_ratio': 1.35,
        'shoulder_y_ratio': 0.12,
        'top_offset': -0.12,
    },
    'ribbed-fitted-top': {
        'width_ratio': 1.85,
        'height_ratio': 1.18,
        'shoulder_y_ratio': 0.12,
        'top_offset': -0.12,
    },
    'slim-fit-casual-tshirt': {
        'width_ratio': 2.25,
        'height_ratio': 1.32,
        'shoulder_y_ratio': 0.12,
        'top_offset': -0.12,
    },
    'classic-denim-jacket': {
        'width_ratio': 2.45,
        'height_ratio': 1.38,
        'shoulder_y_ratio': 0.16,
        'top_offset': -0.16,
    },
    'lightweight-bomber-jacket': {
        'width_ratio': 2.45,
        'height_ratio': 1.38,
        'shoulder_y_ratio': 0.15,
        'top_offset': -0.15,
    },
    'classic-oxford-cotton-shirt': {
        'width_ratio': 2.45,
        'height_ratio': 1.38,
        'shoulder_y_ratio': 0.14,
        'top_offset': -0.14,
    },
    'relaxed-camp-collar-linen-shirt': {
        'width_ratio': 2.42,
        'height_ratio': 1.36,
        'shoulder_y_ratio': 0.14,
        'top_offset': -0.14,
    },
    'silk-charmeuse-bias-cut-slip-dress': {
        'width_ratio': 1.65,
        'height_ratio': 1.10,
        'shoulder_y_ratio': 0.05,
        'top_offset': -0.02,
    },
    'classic-floral-midi-dress': {
        'width_ratio': 2.20,
        'height_ratio': 1.02,
        'shoulder_y_ratio': 0.06,
        'top_offset': -0.05,
    },
    'elegant-wrap-dress': {
        'width_ratio': 2.35,
        'height_ratio': 1.04,
        'shoulder_y_ratio': 0.06,
        'top_offset': -0.05,
    },
}


def classify_ar_garment(product):
    """Classify product into AR garment archetype and label."""
    name_lower = product.name.lower()
    cat_slug = product.category.slug.lower() if product.category else ''
    is_women = (
        cat_slug == 'women'
        or any(k in name_lower for k in ['dress', 'skirt', 'fitted top', 'women', 'wrap', 'wide-leg'])
    )

    if any(k in name_lower for k in ['dress', 'slip']):
        archetype = 'dress'
        label = 'Dress'
    elif cat_slug in ['jackets', 'hoodies'] or any(k in name_lower for k in ['jacket', 'bomber', 'overcoat', 'hoodie', 'coat']):
        archetype = 'outerwear'
        label = 'Outerwear'
    elif cat_slug == 'denim' or any(k in name_lower for k in ['denim', 'jeans', 'trousers', 'pants']):
        archetype = 'bottoms'
        label = 'Bottoms'
    elif cat_slug == 'footwear' or any(k in name_lower for k in ['sneakers', 'shoes', 'low-top', 'runners']):
        archetype = 'footwear'
        label = 'Footwear'
    elif cat_slug == 'accessories' or any(k in name_lower for k in ['belt', 'bag', 'cap', 'wallet']):
        archetype = 'accessories'
        label = 'Accessory'
    else:
        archetype = 'tops'
        label = 'Top'

    return archetype, label, is_women


def get_anchor_config(product, archetype):
    """Return anatomical AR positioning configuration for a product."""
    cfg = dict(ARCHETYPE_ANCHORS.get(archetype, ARCHETYPE_ANCHORS['tops']))
    if product.slug in SLUG_ANCHOR_OVERRIDES:
        cfg.update(SLUG_ANCHOR_OVERRIDES[product.slug])
    return cfg


def get_cutout_file_path(product):
    """Return existing curated or cached cutout path if available."""
    static_cutout = os.path.join(settings.BASE_DIR, 'static', 'img', 'ar_cutouts', f'{product.slug}.png')
    if os.path.exists(static_cutout):
        return static_cutout

    media_cutout = os.path.join(settings.MEDIA_ROOT, 'ar_cutouts', f'{product.slug}.png')
    if os.path.exists(media_cutout):
        return media_cutout

    return None


def generate_pillow_cutout_bytes(image_path, cache_path=None):
    """
    Pure-Pillow border flood-fill background removal fallback for newly added
    catalog items without a pre-generated static cutout.
    """
    with Image.open(image_path) as im:
        rgba = im.convert('RGBA')

    rgba.thumbnail((720, 720), Image.Resampling.LANCZOS)
    w, h = rgba.size
    px = rgba.load()

    # Estimate studio background color from the four corners
    corners = [px[2, 2], px[w - 3, 2], px[2, h - 3], px[w - 3, h - 3]]
    bg_r = sum(c[0] for c in corners) / 4.0
    bg_g = sum(c[1] for c in corners) / 4.0
    bg_b = sum(c[2] for c in corners) / 4.0

    tol_sq = 32.0 ** 2
    visited = bytearray(w * h)
    queue = deque()

    def try_seed(x, y):
        idx = y * w + x
        if not visited[idx]:
            r, g, b, _ = px[x, y]
            dist_sq = (r - bg_r) ** 2 + (g - bg_g) ** 2 + (b - bg_b) ** 2
            if dist_sq <= tol_sq:
                visited[idx] = 1
                queue.append((x, y))

    for x in range(w):
        try_seed(x, 0)
        try_seed(x, h - 1)
    for y in range(h):
        try_seed(0, y)
        try_seed(w - 1, y)

    while queue:
        cx, cy = queue.popleft()
        px[cx, cy] = (0, 0, 0, 0)
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if not visited[idx]:
                    r, g, b, _ = px[nx, ny]
                    dist_sq = (r - bg_r) ** 2 + (g - bg_g) ** 2 + (b - bg_b) ** 2
                    if dist_sq <= tol_sq:
                        visited[idx] = 1
                        queue.append((nx, ny))

    bbox = rgba.getbbox()
    if bbox:
        rgba = rgba.crop(bbox)

    buf = io.BytesIO()
    rgba.save(buf, format='PNG', optimize=True)
    png_bytes = buf.getvalue()

    if cache_path:
        os.makedirs(os.path.dirname(cache_path), exist_ok=True)
        with open(cache_path, 'wb') as f:
            f.write(png_bytes)

    return png_bytes


def get_ar_product_payload(product):
    """Build serializable metadata dictionary for the AR Try-On Studio."""
    archetype, archetype_label, is_women = classify_ar_garment(product)
    anchor_config = get_anchor_config(product, archetype)

    img = product.primary_image
    image_url = img.image.url if (img and img.image) else ''

    variants_qs = product.variants.filter(is_active=True).order_by('size', 'color')
    variants = []
    default_variant_id = None
    for v in variants_qs:
        if default_variant_id is None and v.is_in_stock:
            default_variant_id = v.id
        variants.append({
            'id': v.id,
            'size': v.size,
            'color': v.color,
            'color_code': v.color_code or '#111827',
            'sku': v.sku,
            'price': float(v.current_price),
            'stock_quantity': v.stock_quantity,
            'in_stock': v.is_in_stock,
        })

    if default_variant_id is None and variants:
        default_variant_id = variants[0]['id']

    return {
        'id': product.id,
        'name': product.name,
        'slug': product.slug,
        'brand': product.brand,
        'category_name': product.category.name if product.category else '',
        'category_slug': product.category.slug if product.category else '',
        'archetype': archetype,
        'archetype_label': archetype_label,
        'is_women': is_women,
        'price': float(product.discounted_price),
        'base_price': float(product.base_price),
        'discount_percentage': float(product.discount_percentage),
        'detail_url': reverse('products:product_detail', args=[product.slug]),
        'image_url': image_url,
        'cutout_url': reverse('products:api_ar_garment_cutout', args=[product.id]),
        'anchor_config': anchor_config,
        'colors': product.get_available_colors(),
        'sizes': product.get_available_sizes(),
        'variants': variants,
        'default_variant_id': default_variant_id,
    }
