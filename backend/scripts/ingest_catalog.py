#!/usr/bin/env python3
"""
Catalog Ingest Script

Reads data/katalog.pdf (Eliar Part Catalog) and extracts part information
into stocks_db.json using Gemini Vision + pdfplumber.

This script is intended to be run once during initial setup, or when the
catalog is updated.

Usage:
    python ingest_catalog.py

The script will:
1. Read the katalog.pdf file
2. Extract part codes, names, and quantities using Gemini Vision
3. Populate stocks_db.json with the extracted parts
4. Provide a summary of what was extracted
"""

import json
import os
import sys
from pathlib import Path

# Add project root to path
project_root = Path(__file__).parent.parent
sys.path.insert(0, str(project_root))

from backend.services.ocr_service import extract_parts_full, detect_catalog_structure


def main():
    """Main entry point for the catalog ingestion script."""
    # Paths
    data_dir = project_root / "data"
    katalog_path = data_dir / "katalog.pdf"
    stocks_db_path = data_dir / "stocks_db.json"

    # Ensure data directory exists
    data_dir.mkdir(parents=True, exist_ok=True)

    # Check if katalog.pdf exists
    if not katalog_path.exists():
        print(f"❌ HATA: {katalog_path} bulunamadı!")
        print("Lütfen data/katalog.pdf yolunda Eliar Parça Katalog PDF dosyasını yerleştirin.")
        print("Çıkış...")
        sys.exit(1)

    print(f"📄 Katalog dosyası bulundu: {katalog_path}")
    print("🔍 Katalog yapısı tespit ediliyor...")

    # Detect catalog structure
    structure = detect_catalog_structure(str(katalog_path))
    print(f"   - Tablolar: {structure['has_tables']}")
    print(f"   - Ref No var: {structure['has_ref_no']}")
    print(f"   - Müşteri info: {structure['has_musteri']}")
    print(f"   - Parça kodu var: {structure['has_part_code']}")

    # Extract parts
    print("\n🤖 AI ile parça bilgileri çıkarılıyor (Gemini Vision + pdfplumber)...")
    parts = extract_parts_full(str(katalog_path))

    print(f"✅ {len(parts)} parçalı bilgi çıkarıldı.")

    # Show first few entries as preview
    print("\n--- Çıkarılan Parça Örnekleri ---")
    for i, part in enumerate(parts[:5]):
        print(f"  {i+1}. Kod: {part.get('parca_kodu', 'N/A')}")
        print(f"     Ad: {part.get('parca_adi', 'N/A')}")
        print(f"     Adet: {part.get('adet', 1)}")
        print(f"     Ref No: {part.get('ref_no', 'N/A')}")
        print()

    if len(parts) > 5:
        print(f"  ... ve {len(parts) - 5} daha fazla parça")

    # Write to stocks_db.json
    print(f"\n📥 stocks_db.json'e yazılıyor: {stocks_db_path}")

    # Read existing entries if file exists, to avoid duplicates
    existing_stocks = []
    if stocks_db_path.exists():
        try:
            with open(stocks_db_path, "r", encoding="utf-8") as f:
                existing_stocks = json.load(f)
            existing_codes = {s.get("parca_kodu", "").lower() for s in existing_stocks}
            # Filter out parts that already exist
            new_parts = [p for p in parts if p.get("parca_kodu", "").lower() not in existing_codes]
            print(f"   - Mevcutta {len(existing_stocks)} kayıt zaten var")
            print(f"   - Yeni eklenecek: {len(new_parts)} parça")
        except (json.JSONDecodeError, ValueError):
            existing_stocks = []
            new_parts = parts
    else:
        new_parts = parts

    # Append new parts
    if new_parts:
        all_stocks = existing_stocks + new_parts
        with open(stocks_db_path, "w", encoding="utf-8") as f:
            json.dump(all_stocks, f, ensure_ascii=False, indent=2)
        print(f"   - {len(new_parts)} parça başarıyla eklendi.")
    else:
        print("   - Yeni parça eklenecek yok (tüm parçalar zaten mevcut).")

    # Final summary
    print("\n" + "=" * 60)
    print("⏬ CATALOG INGEST TAMAMLANDI")
    print("=" * 60)
    print(f"Toplam parça sayısı: {len(all_stocks)}")
    print(f"Yeni eklenen: {len(new_parts)}")
    print(f"Mevcut toplam: {len(existing_stocks)}")

    # Show category breakdown
    codes = [p.get("parca_kodu", "") for p in all_stocks]
    print(f"\nÖrnek parça kodları: {', '.join(codes[:10])}")


if __name__ == "__main__":
    main()