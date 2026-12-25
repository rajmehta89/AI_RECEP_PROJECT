"""Import public storefront products and merchant-provided catalogue exports as searchable snapshots."""

import csv
import hashlib
import io
import json
import re

import requests
from decimal import Decimal
from urllib.parse import urlsplit

from bs4 import BeautifulSoup
from defusedxml import ElementTree

from safe_http import fetch_public_text

MAX_PRODUCTS = 2000
FEED_TYPES = ("text/plain", "text/csv", "text/tab-separated-values", "application/xml", "text/xml",
              "application/rss+xml", "application/atom+xml", "application/octet-stream")
FIELDS = {
    "Product": ("title", "name", "product name", "product_name"),
    "SKU": ("sku", "product code/sku", "variant sku", "id"),
    "Brand": ("brand", "brand name", "vendor"),
    "Price": ("price", "variant price", "default price"),
    "Currency": ("currency", "currency_code"),
    "Availability": ("availability", "stock_status", "in stock?", "inventory", "qty"),
    "Variant": ("variant", "option1 value", "attribute value 1"),
    "Description": ("description", "short_description", "body (html)", "product description"),
}


def _chunk(row):
    fields = []
    for label, names in FIELDS.items():
        value = next((str(row[n]).strip() for n in names if row.get(n) is not None and str(row[n]).strip()), "")
        if label == "Product" and not value:
            raise ValueError("Each product needs a title or name. Include the product name on every variant row.")
        if value:
            if "<" in value or "&" in value:
                value = BeautifulSoup(value, "html.parser").get_text(" ", strip=True)
            fields.append(f"{label}: {value[:1500]}")
    return "\n".join(fields)


def feed_products(text):
    text = text.lstrip("\ufeff").strip()
    if text.startswith("<"):
        root = ElementTree.fromstring(text)
        rows = ({child.tag.split("}")[-1].lower(): "".join(child.itertext()) for child in item}
                for item in root.iter() if item.tag.split("}")[-1] in {"item", "entry"})
    else:
        delimiter = "\t" if "\t" in text.partition("\n")[0] else ","
        reader = csv.DictReader(io.StringIO(text), delimiter=delimiter, strict=True)
        def export_rows():
            names = {}
            for record in reader:
                row = {str(key).strip().lower(): value for key, value in record.items()}
                group = row.get("handle") or row.get("handleid") or row.get("product id [non editable]")
                title = next((row.get(k) for k in FIELDS["Product"] if row.get(k)), None)
                if group and title:
                    names[group] = title
                elif group in names:
                    row["title"] = names[group]
                if not title and row.get("image src") and not row.get("variant sku") and not row.get("variant price"):
                    continue
                yield row
        rows = export_rows()
    products = []
    for row in rows:
        if len(products) >= MAX_PRODUCTS:
            raise ValueError(f"Import up to {MAX_PRODUCTS} products per source")
        products.append(_chunk(row))
    if not products:
        raise ValueError("The catalogue contains no products")
    return products


def woo_products(url):
    products = []
    ids = set()
    for page in range(1, MAX_PRODUCTS // 100 + 2):
        endpoint = f"{url}/wp-json/wc/store/v1/products?per_page=100&page={page}&orderby=id&order=asc"
        batch = json.loads(fetch_public_text(endpoint, ("application/json",)))
        if not isinstance(batch, list):
            raise ValueError("The store did not return a WooCommerce product list")
        for item in batch:
            if item["id"] in ids or len(products) >= MAX_PRODUCTS:
                raise ValueError("Catalogue pagination repeated a product or exceeded the 2,000-product limit")
            ids.add(item["id"])
            prices = item.get("prices") or {}
            def price(value):
                return format(Decimal(value).scaleb(-int(prices["currency_minor_unit"])), "f")
            amount = price(prices["price"]) if prices.get("price") else ""
            bounds = prices.get("price_range")
            if bounds:
                amount = f"{price(bounds['min_amount'])} - {price(bounds['max_amount'])}"
            availability = item.get("stock_status")
            if not availability and isinstance(item.get("is_in_stock"), bool):
                availability = "in stock" if item["is_in_stock"] else "out of stock"
            products.append(_chunk({"name": item["name"], "sku": item.get("sku"), "price": amount,
                                    "currency": prices.get("currency_code"), "availability": availability,
                                    "description": item.get("short_description") or item.get("description")}))
        if len(batch) < 100:
            break
    if not products:
        raise ValueError("The store returned no published products")
    return products


def import_catalogue(brain, kind, address, uploaded=None, *, on_commit=None):
    if uploaded is None:
        parsed = urlsplit(address)
        if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise ValueError("Use a public HTTPS address without credentials, a query string or a fragment")
        address = address.rstrip("/")
    if uploaded is not None:
        products = feed_products(uploaded.decode("utf-8-sig"))
    elif kind == "woocommerce":
        products = woo_products(address)
    elif kind == "product_feed":
        products = feed_products(fetch_public_text(address, FEED_TYPES))
    else:
        raise ValueError("Choose a supported catalogue source")
    label = "WooCommerce" if kind == "woocommerce" else "Product catalogue"
    title = f"{label} · {address if uploaded is not None else urlsplit(address).netloc}"
    metadata = {"filename" if uploaded is not None else "url": address, "products": len(products)}
    source_id = f"{kind}:{hashlib.sha256(address.encode()).hexdigest()}"
    return brain.ingest_text(kind, title, "\n\n".join(products), source_id=source_id, metadata=metadata, chunks=products, on_commit=on_commit)

def import_bigcommerce(brain, store_hash, token, currency, *, on_commit=None):
    if not re.fullmatch(r"[a-z0-9]{2,50}", store_hash) or not re.fullmatch(r"[A-Z]{3}", currency):
        raise ValueError("Enter your store hash and three-letter store currency")
    products = []
    endpoint = f"https://api.bigcommerce.com/stores/{store_hash}/v3/catalog/products"
    for page in range(1, MAX_PRODUCTS // 100 + 1):
        response = requests.get(endpoint, headers={"X-Auth-Token": token}, timeout=(5, 20), allow_redirects=False,
                                params={"page": page, "limit": 100, "is_visible": "true",
                                        "include_fields": "id,name,sku,description,price,sale_price,inventory_tracking,inventory_level,is_visible"})
        if response.status_code != 200:
            raise ValueError(f"BigCommerce returned HTTP {response.status_code}. Check the store hash and Products read-only permission.")
        result = response.json()
        pagination = result["meta"]["pagination"]
        if pagination["total"] > MAX_PRODUCTS:
            raise ValueError("Import up to 2,000 products per source")
        for item in result["data"]:
            if item.get("is_visible"):
                products.append(_chunk({"name": item["name"], "sku": item.get("sku"), "price": item.get("sale_price") or item.get("price"),
                                        "currency": currency, "qty": item.get("inventory_level") if item.get("inventory_tracking") == "product" else None,
                                        "description": item.get("description")}))
        if page >= pagination["total_pages"]:
            break
    if not products:
        raise ValueError("BigCommerce returned no visible products")
    return brain.ingest_text("bigcommerce", f"BigCommerce / {store_hash}", "\n\n".join(products),
                             source_id=f"bigcommerce:{store_hash}", metadata={"products": len(products)}, chunks=products, on_commit=on_commit)
