import json
import os
from datetime import datetime, timedelta
from typing import List, Dict, Any, Optional
import openpyxl
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side
from openpyxl.utils import get_column_letter
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm, cm
from reportlab.lib.colors import HexColor, black, white
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer, PageBreak
from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_RIGHT
import io

# Color palette from the design spec
DEEP_VOID = HexColor("#070A11")
OBSIDIAN = HexColor("#0B0F19")
TITANIUM = HexColor("#0F172A")
NEON_ZUMURT = HexColor("#10B981")
SIBERNETIK_CAMGOBEKI = HexColor("#06B6D4")
ENDUSTRIYAL_AMBER = HexColor("#F59E0B")
DURUS_KIRMIZISI = HexColor("#EF4444")

# Report styles
STYLE_TITLE = ParagraphStyle(
    'ReportTitle',
    fontName='Helvetica-Bold',
    fontSize=22,
    leading=28,
    textColor=HexColor("#F8FAFC"),
    alignment=TA_CENTER,
    spaceAfter=6,
)

STYLE_HEADER = ParagraphStyle(
    'ReportHeader',
    fontName='Helvetica-Bold',
    fontSize=10,
    leading=14,
    textColor=HexColor("#8B9DC3"),
    alignment=TA_LEFT,
    spaceBefore=4,
    spaceAfter=2,
)

STYLE_CELL = ParagraphStyle(
    'ReportCell',
    fontName='Helvetica',
    fontSize=8,
    leading=10,
    textColor=HexColor("#F1F5F9"),
    alignment=TA_LEFT,
    spaceBefore=1,
    spaceAfter=1,
)

STYLE_CELL_BOLD = ParagraphStyle(
    'ReportCellBold',
    fontName='Helvetica-Bold',
    fontSize=8,
    leading=10,
    textColor=HexColor("#F1F5F9"),
    alignment=TA_LEFT,
    spaceBefore=1,
    spaceAfter=1,
)

# BORDER STYLES
THIN_BORDER = Border(
    bottom=Side(style='thin', color=HexColor("#334155")),
)

MEDIUM_BORDER = Border(
    bottom=Side(style='medium', color=HexColor("#475569")),
)

BOLD_BORDER = Border(
    bottom=Side(style='bold', color=HexColor("#64748B")),
)

LIGHT_HEADER_FILL = PatternFill(
    start_color=HexColor("#1E293B"),
    end_color=HexColor("#1E293B"),
    fill_pattern='solid',
)

DARK_ROW_FILL = PatternFill(
    start_color=HexColor("#0F172A"),
    end_color=HexColor("#0F172A"),
    fill_pattern='solid',
)

ACCENT_GREEN_FILL = PatternFill(
    start_color=HexColor("#059669"),
    end_color="#059669",
    fill_pattern='solid',
)

ACCENT_AMBER_FILL = PatternFill(
    start_color="#D97706",
    end_color="#D97706",
    fill_pattern='solid',
)

ACCENT_RED_FILL = PatternFill(
    start_color="#DC2626",
    end_color="#DC2626",
    fill_pattern='solid',
)


def format_turkish_date(date_str: str) -> str:
    """Format ISO date to Turkish locale."""
    try:
        if isinstance(date_str, str):
            dt = datetime.fromisoformat(date_str)
        else:
            dt = date_str
        return dt.strftime("%d.%m.%Y %H:%M")
    except Exception:
        return date_str or ""


def get_turkish_weekday_name(dt: datetime) -> str:
    """Get Turkish weekday name."""
    days = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"]
    return days[dt.weekday()]


def build_sales_summary_text(sales: List[Dict]) -> str:
    """Build the summary text for the report from sales data."""
    if not sales:
        return "Kayıtlı satış bulunamadı."

    lines = []
    lines.append("=" * 60)
    lines.append("ELİPS TEKSTİL ELİAR PARÇA SATIŞ ÖZETİ")
    lines.append("=" * 60)
    lines.append("")

    # Aggregate by customer
    by_customer: Dict[str, List[Dict]] = {}
    for s in sales:
        musteri = s.get("musteri_adi", "Bilinmiyor")
        if musteri not in by_customer:
            by_customer[musteri] = []
        by_customer[musteri].append(s)

    total_sales = len(sales)
    total_items = sum(s.get("adet", 0) for s in sales)

    lines.append(f"Toplam Satış Girişi: {total_sales}")
    lines.append(f"Toplam Parça Adedi: {total_items}")
    lines.append("")

    # Top 5 customers
    lines.append("En çok satılan 5 müşteri:")
    customer_counts = [(m, len(v)) for m, v in by_customer.items()]
    customer_counts.sort(key=lambda x: x[1], reverse=True)
    for m, c in customer_counts[:5]:
        lines.append(f"  • {m}: {c} satış")
    lines.append("")

    # Recent entries
    lines.append("Son Satış Girdileri:")
    # Sort by tarih descending, show last 10
    sorted_sales = sorted(sales, key=lambda x: x.get("tarih", ""), reverse=True)
    for s in sorted_sales[:10]:
        musteri = s.get("musteri_adi", "Bilinmiyor")
        ref = s.get("ref_no", "")
        parca = s.get("parca_adi", "")
        adet = s.get("adet", 0)
        tarih = format_turkish_date(s.get("tarih", ""))
        status = ""
        if s.get("tiklandi"):
            status = " ✅"
        if s.get("oligendi"):
            status = " ❌"
        lines.append(f"  • {musteri} | {ref} | {parca} | {adet} {status} | {tarih}")
    lines.append("")

    lines.append("=" * 60)
    lines.append("RAPORU OLUŞTURAN SİSTEM: ELİAR & ELİPS TEKSTİL SİSTEMİ")
    lines.append("=" * 60)

    return "\n".join(lines)


def build_report_text(sales: List[Dict]) -> str:
    """Build the full report text (for PDF generation)."""
    if not sales:
        return "Kayıtlı satış verisi bulunamadı.\n\nELİPS TEKSTİL ELİAR PARÇA SATIŞ RAPORU"

    text = build_sales_summary_text(sales)
    return text


def export_to_excel(sales: List[Dict], filepath: str) -> str:
    """Export sales data to Excel format (.xlsx)."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Satış Raporu"

    # Headers
    headers = ["Müşteri", "Ref No", "Parça Kodu", "Parça Adı", "Adet", "Tarih", "Durum"]
    header_row = 1

    # Style for headers
    header_font = Font(name='Helvetica-Bold', color=HexColor("#F8FAFC"), size=9)
    for col, header in enumerate(headers, 1):
        cell = ws.cell(row=header_row, column=col, value=header)
        cell.font = header_font
        cell.fill = LIGHT_HEADER_FILL
        cell.alignment = Alignment(horizontal='center', vertical='center', wrap_text=True)
        cell.border = THIN_BORDER

    # Data rows
    for row_idx, sale in enumerate(sales, start=header_row + 1):
        musteri = sale.get("musteri_adi", "")
        ref_no = sale.get("ref_no", "")
        parca_kodu = sale.get("parca_kodu", "")
        parca_adi = sale.get("parca_adi", "")
        adet = sale.get("adet", 0)
        tarih = format_turkish_date(sale.get("tarih", ""))
        tiklandi = sale.get("tiklandi", False)
        oligendi = sale.get("oligendi", False)

        # Status cell
        if tiklandi and oligendi:
            durum = "Kabul Edilmedi"
            fill = ACCENT_RED_FILL
        elif tiklandi:
            durum = "Onaylandı"
            fill = ACCENT_GREEN_FILL
        elif oligendi:
            durum = "Reddedildi"
            fill = ACCENT_AMBER_FILL
        else:
            durum = "Beklemede"
            fill = HexColor("#64748B")

        row_data = [musteri, ref_no, parca_kodu, parca_adi, adet, tarih, durum]
        for col, value in enumerate(row_data, 1):
            cell = ws.cell(row=row_idx, column=col, value=value)
            cell.font = Font(name='Helvetica', size=8)
            cell.alignment = Alignment(horizontal='left', vertical='center', wrap_text=True)
            cell.fill = fill
            cell.border = THIN_BORDER

    # Add TOTAL row at the bottom (SPAN first 6 columns)
    total_row = len(sales) + header_row + 1
    total_adet = sum(s.get("adet", 0) for s in sales)

    # Style the total row
    total_cell = ws.cell(row=total_row, column=1, value=f"TOPLOM: {total_adet} adet")
    total_cell.font = Font(name='Helvetica-Bold', color=HexColor("#F8FAFC"), size=10)
    total_cell.fill = ACCENT_GREEN_FILL
    total_cell.alignment = Alignment(horizontal='left', vertical='center', wrap_text=True)

    # SPAN first 6 columns for the total row
    from openpyxl.utils import get_column_letter
    ws.merge_cells(start_row=total_row, start_column=1, end_row=total_row, end_column=6)
    total_cell_merge_end = ws.cell(row=total_row, column=6)
    total_cell_merge_end.font = Font(name='Helvetica-Bold', color=HexColor("#F8FAFC"), size=10)
    total_cell_merge_end.fill = ACCENT_GREEN_FILL

    # Set column widths
    column_widths = [25, 18, 18, 40, 10, 18, 22]
    for i, width in enumerate(column_widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = width

    wb.save(filepath)
    return filepath


def export_to_pdf(text: str, filepath: str) -> str:
    """Export report text to PDF using ReportLab."""
    # Create the PDF document
    doc = SimpleDocTemplate(
        filepath,
        pagesize=A4,
        rightMargin=20*mm,
        leftMargin=20*mm,
        topMargin=25*mm,
        bottomMargin=25*mm,
    )

    elements = []

    # Title
    elements.append(Paragraph("ELİPS TEKSTİL ELİAR PARÇA SATIŞ RAPORU", STYLE_TITLE))
    elements.append(Spacer(1, 4*mm))

    # Date info
    now = datetime.now()
    date_para = Paragraph(
        f"Rapor Tarihi: {now.strftime('%d.%m.%Y %H:%M')}<br/>"
        f"Gün: {get_turkish_weekday_name(now)}",
        ParagraphStyle('DateInfo', fontName='Helvetica', fontSize=8, textColor=HexColor("#8B9DC3"), alignment=TA_CENTER)
    )
    elements.append(date_para)
    elements.append(Spacer(1, 6*mm))

    # Parse the text and create table
    lines = text.split("\n")

    # Filter relevant lines (skip separator lines, system info)
    data_lines = []
    for line in lines:
        # Skip separator lines and system info
        if line.startswith("=") and len(line) >= 10:
            continue
        if "RAPORU OLUŞTURAN" in line or "RAPORU OLUŞTURAN SİSTEM" in line:
            continue
        # Keep meaningful lines
        if any(keyword in line for keyword in ["Toplam", "Satış", "Parça", "müşteri", "Ref", "Adet", "son"]):
            # Clean up the line
            cleaned = line.strip()
            if cleaned and not cleaned.startswith("="):
                data_lines.append(cleaned)

    if not data_lines:
        # No data, just return title
        doc.build(elements)
        return filepath

    # Create table data
    table_data = []
    # Add header-like first row from first substantial line
    # Try to extract key info
    table_data.append(["Müşteri", "Ref No", "Parça Kodu", "Parça Adı", "Adet", "Tarih", "Durum"])

    # Parse data lines into table rows
    for line in data_lines:
        # Simple parsing - try to split by common delimiters
        # This is a fallback; real parsing would be smarter
        parts = line.split("|")
        if len(parts) >= 2:
            row = [p.strip() for p in parts[:7]]  # max 7 columns
            while len(row) < 7:
                row.append("")
            table_data.append(row)
        else:
            # Try to add as a single line if it contains key info
            if any(k in line for k in ["Toplam", "son"]):
                table_data.append([line.strip()])
            # Skip very short or unparseable lines

    # Create the table
    col_widths = [80, 40, 45, 120, 30, 50, 60]
    table = Table(table_data, colWidths=col_widths, repeatRows=1)

    # Table style
    table_style = TableStyle()

    # Header row style
    table_style.add('BACKGROUND', (0, 0), (-1, 0), LIGHT_HEADER_FILL)
    table_style.add('TEXTCOLOR', (0, 0), (-1, 0), HexColor("#F8FAFC"))
    table_style.add('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold')
    table_style.add('FONTSIZE', (0, 0), (-1, 0), 8)
    table_style.add('ALIGNMENT', (0, 0), (-1, 0), 'LEFT')

    # Data rows - alternating colors
    for i in range(1, len(table_data)):
        if i % 2 == 0:
            table_style.add('BACKGROUND', (0, i), (-1, i), DARK_ROW_FILL)
        else:
            table_style.add('BACKGROUND', (0, i), (-1, i), HexColor("#131A25"))

        table_style.add('FONTNAME', (0, i), (-1, i), 'Helvetica')
        table_style.add('FONTSIZE', (0, i), (-1, i), 7)
        table_style.add('TEXTCOLOR', (0, i), (-1, i), HexColor("#F1F5F9"))

        # Left-align all cells
        table_style.add('ALIGNMENT', (0, i), (-1, i), 'LEFT')

    # Grid
    table_style.add('GRID', (0, 0), (-1, -1), 0.5, HexColor("#334155"))

    # Bottom total row - SPAN first 6 columns
    if len(table_data) > 1:
        last_data_row = len(table_data) - 1
        # Find the total/ad row
        last_row_data = table_data[last_data_row]
        if len(last_row_data) >= 2 and ("TOPLOM" in str(last_row_data[0]) or "TOPLA" in str(last_row_data[0])):
            # SPAN columns 1-6 (indices 0-5)
            table_style.add('SPAN', (0, last_data_row), (5, last_data_row))
            table_style.add('BACKGROUND', (0, last_data_row), (5, last_data_row), ACCENT_GREEN_FILL)
            table_style.add('FONTNAME', (0, last_data_row), (-1, last_data_row), 'Helvetica-Bold')
            table_style.add('FONTSIZE', (0, last_data_row), (-1, last_data_row), 9)
            table_style.add('TEXTCOLOR', (0, last_data_row), (-1, last_data_row), HexColor("#F8FAFC"))
            table_style.add('ALIGNMENT', (0, last_data_row), (5, last_data_row), 'LEFT')

    table.setStyle(table_style)

    elements.append(table)

    # Build PDF
    doc.build(elements)
    return filepath


def export_combined(sales: List[Dict], excel_path: str, pdf_path: str) -> Dict[str, str]:
    """Export to both Excel and PDF formats."""
    from backend.services.report_service import export_to_excel, export_to_pdf, build_report_text

    excel_result = export_to_excel(sales, excel_path)
    pdf_text = build_report_text(sales)
    pdf_result = export_to_pdf(pdf_text, pdf_path)
    return {
        "excel": excel_result,
        "pdf": pdf_result,
    }