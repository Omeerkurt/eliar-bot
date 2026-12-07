import json
import os
from datetime import datetime
from typing import List, Dict
import pdfplumber
from google import genai
from google.genai import types

# Initialize Gemini client
client = genai.Client(api_key=os.getenv("GEMINI_API_KEY", ""))

OCR_CONFIDENCE_THRESHOLD = 0.7


def extract_text_pdfplumber(pdf_path: str) -> str:
    """Extract raw text from PDF using pdfplumber."""
    full_text = ""
    try:
        with pdfplumber.open(pdf_path) as pdf:
            for page in pdf.pages:
                text = page.extract_text()
                if text:
                    full_text += text + "\n"
    except Exception as e:
        print(f"pdfplumber error: {e}")
    return full_text


def extract_parts_with_gemini(pdf_path: str) -> List[Dict]:
    """Use Gemini Vision to extract part information from catalog PDF."""
    # Extract text first for context
    raw_text = extract_text_pdfplumber(pdf_path)

    # Prepare the PDF for Gemini vision
    with open(pdf_path, "rb") as f:
        pdf_data = f.read()

    # Gemini vision request
    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=[
            types.Part.from_bytes(
                data=pdf_data,
                mime_type="application/pdf",
            ),
            f"Extract all part information from this catalog PDF. I need: part code, part name, and quantity for each entry. "
            f"Also extract any Reference Numbers (Ref No) format like XXXXXND. "
            f"The catalog contains Eliar/Elips parts for industrial IoT/MES operations. "
            f"Return the data as a JSON array with objects having: parca_kodu, parca_adi, adet, ref_no fields. "
            f"If quantity is not explicit, set adet to 1. "
            f"Raw text context: {raw_text[:2000]}"
        ],
    )

    result = response.text if hasattr(response, 'text') else str(response)
    try:
        import json
        parts = json.loads(result)
        if isinstance(parts, list):
            return parts
    except (json.JSONDecodeError, ValueError):
        pass

    # Fallback: simple regex-based parsing from text
    return []


def extract_parts_full(pdf_path: str) -> List[Dict]:
    """Full extraction: pdfplumber + Gemini validation."""
    # Step 1: Try pdfplumber for basic text
    raw_text = extract_text_pdfplumber(pdf_path)

    # Step 2: Use Gemini to extract structured data
    parts = extract_parts_with_gemini(pdf_path)

    # Step 3: Merge/validate - if Gemini found parts, use those;
    # otherwise, try to parse from raw text
    if parts:
        return parts

    # Fallback: simple regex-based parsing from text
    import re

    parts = []
    # Look for Ref No patterns
    ref_pattern = r'(\d{5}ND)'
    ref_matches = re.findall(ref_pattern, raw_text)

    # Look for part code patterns (alphanumeric)
    code_pattern = r'([A-Z0-9]{3,10})'
    code_matches = re.findall(code_pattern, raw_text)

    # Look for quantity patterns
    qty_pattern = r'(\d+)\s*(?:adet|piece|pcs|adet)'
    qty_matches = re.findall(qty_pattern, raw_text, re.IGNORECASE)

    # Build simple entries from found patterns
    for i, ref in enumerate(ref_matches[:10]):
        part_code = code_matches[i] if i < len(code_matches) else f"PART-{i+1}"
        adet = 1
        if i < len(qty_matches):
            try:
                adet = int(qty_matches[i])
            except ValueError:
                adet = 1

        parts.append({
            "parca_kodu": part_code,
            "parca_adi": f"Parça {part_code}",
            "adet": adet,
            "ref_no": ref,
        })

    return parts


def detect_catalog_structure(pdf_path: str) -> Dict:
    """Detect the structure of the catalog PDF - layout, headers, etc."""
    raw_text = extract_text_pdfplumber(pdf_path)

    structure = {
        "has_tables": "TABLE" in raw_text.upper() or "|" in raw_text,
        "has_ref_no": "Ref" in raw_text or "REF" in raw_text.upper(),
        "has_musteri": "Müşteri" in raw_text or "Customer" in raw_text,
        "has_part_code": any(
            c in raw_text for c in ["PARCA KODU", "Part Code", "part code", "Parça Kodu"]
        ),
        "raw_text_length": len(raw_text),
    }

    return structure
