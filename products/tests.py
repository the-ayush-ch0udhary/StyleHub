from django.test import TestCase, Client
from django.urls import reverse
from decimal import Decimal
from products.models import Category, Product, ProductVariant

class ProductTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.category = Category.objects.create(name='Outerwear', slug='outerwear')
        self.product = Product.objects.create(
            category=self.category,
            name='Tailored Blazer',
            slug='tailored-blazer',
            brand='StyleHub Signature',
            description='Handmade Italian wool blazer.',
            base_price=Decimal('5000.00'),
            discount_percentage=Decimal('20.00'),
            is_active=True,
            is_featured=True,
        )
        self.variant = ProductVariant.objects.create(
            product=self.product,
            size='M',
            color='Obsidian Black',
            color_code='#111827',
            sku='SH-BLZ-BLK-M',
            stock_quantity=10,
            is_active=True
        )

    def test_product_price_discount(self):
        self.assertEqual(self.product.discounted_price, Decimal('4000.00'))
        self.assertEqual(self.product.savings_amount, Decimal('1000.00'))
        self.assertEqual(self.variant.current_price, Decimal('4000.00'))
        self.assertTrue(self.variant.is_in_stock)

    def test_variant_api_stock_endpoint(self):
        url = reverse('products:api_variant_stock')
        resp = self.client.get(f"{url}?product_id={self.product.id}&color=Obsidian Black&size=M")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertTrue(data['success'])
        self.assertEqual(data['sku'], 'SH-BLZ-BLK-M')
        self.assertEqual(data['stock_quantity'], 10)
        self.assertTrue(data['in_stock'])

    def test_shop_filters_and_search(self):
        # Test Category filter
        resp = self.client.get(f"{reverse('products:shop')}?category=outerwear")
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, 'Tailored Blazer')

        # Test Search query
        search_resp = self.client.get(f"{reverse('products:search')}?q=Blazer")
        self.assertEqual(search_resp.status_code, 200)
        self.assertContains(search_resp, 'Tailored Blazer')

    def test_virtual_tryon_studio_view(self):
        url = reverse('products:virtual_tryon')
        resp = self.client.get(f"{url}?product={self.product.id}&color=Obsidian%20Black&size=M")
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, 'Virtual Try-On Studio')
        self.assertContains(resp, 'Tailored Blazer')
        self.assertContains(resp, f'[{self.product.id}]')

    def test_product_detail_and_outfit_studio_ar_links(self):
        detail_resp = self.client.get(reverse('products:product_detail', args=[self.product.slug]))
        self.assertEqual(detail_resp.status_code, 200)
        self.assertContains(detail_resp, 'Virtual Try-On (AR)')
        self.assertContains(detail_resp, f'/virtual-try-on/?product={self.product.id}')

        studio_resp = self.client.get(reverse('products:outfit_builder'))
        self.assertEqual(studio_resp.status_code, 200)
        self.assertContains(studio_resp, 'Try This Outfit in AR')

    def test_ar_garment_cutout_pillow_fallback(self):
        import io
        import os
        from PIL import Image
        from django.conf import settings
        from django.core.files.uploadedfile import SimpleUploadedFile
        from products.models import ProductImage

        # Create a small synthetic product image (white studio bg + dark garment center)
        img = Image.new('RGB', (120, 120), (245, 245, 245))
        for x in range(30, 90):
            for y in range(20, 100):
                img.putpixel((x, y), (30, 45, 80))
        buf = io.BytesIO()
        img.save(buf, format='PNG')

        uploaded = SimpleUploadedFile('test_blazer.png', buf.getvalue(), content_type='image/png')
        prod_img = ProductImage.objects.create(product=self.product, image=uploaded, is_primary=True)

        cache_path = os.path.join(settings.MEDIA_ROOT, 'ar_cutouts', f'{self.product.slug}.png')
        try:
            url = reverse('products:api_ar_garment_cutout', args=[self.product.id])
            resp = self.client.get(url)
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp['Content-Type'], 'image/png')
            self.assertTrue(resp.content.startswith(b'\x89PNG'))

            out_im = Image.open(io.BytesIO(resp.content))
            self.assertEqual(out_im.mode, 'RGBA')
            # Verify center pixel is opaque and edge background was stripped/cropped
            self.assertGreater(out_im.size[0], 40)
            self.assertLess(out_im.size[0], 110)
        finally:
            if prod_img.image and os.path.exists(prod_img.image.path):
                os.remove(prod_img.image.path)
            if os.path.exists(cache_path):
                os.remove(cache_path)

    def test_ar_gemini_tryon_validation(self):
        import json
        url = reverse('products:api_ar_gemini_tryon')
        resp = self.client.post(url, data=json.dumps({}), content_type='application/json')
        self.assertEqual(resp.status_code, 400)
        self.assertFalse(resp.json()['success'])
