"""Multi-format database export serializers for JDLX Chat Super-Admin DB Browser.

Pure serialization helpers (no DB access, no Flask globals) so unit tests can
verify every format cleanly. Secret masking MUST happen before calling these
serializers (admin_control_routes._db_mask_sensitive_row).
"""

import csv
import datetime
import io
import json
import re
import zipfile
from xml.sax.saxutils import escape as xml_escape

SUPPORTED_EXPORT_FORMATS = ("csv", "xlsx", "pdf", "json", "tsv", "txt", "sql")

_MIME_TYPES = {
    "csv": "text/csv; charset=utf-8",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pdf": "application/pdf",
    "json": "application/json; charset=utf-8",
    "tsv": "text/tab-separated-values; charset=utf-8",
    "txt": "text/plain; charset=utf-8",
    "sql": "application/sql; charset=utf-8",
}

_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_FORMULA_BAD_PREFIX_RE = re.compile(r"^[=+\-@\t\r]")
_SAFE_NUMERIC_OR_PHONE_RE = re.compile(r"^[+\-]\d[\d\s().-]*$")


def export_mime_type(fmt):
    return _MIME_TYPES.get(str(fmt or "").strip().lower(), "application/octet-stream")


def safe_export_filename(table_name, fmt, suffix=""):
    base = _SAFE_FILENAME_RE.sub("_", str(table_name or "export").strip()).strip("_") or "export"
    ext = str(fmt or "csv").strip().lower()
    if ext not in SUPPORTED_EXPORT_FORMATS:
        ext = "csv"
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d-%H%M%S")
    tag = _SAFE_FILENAME_RE.sub("_", str(suffix or "").strip()).strip("_")
    mid = f"-{tag}" if tag else ""
    return f"jdlx-{base}{mid}-{stamp}.{ext}"


def _cell_text(val):
    if val is None:
        return ""
    if isinstance(val, bool):
        return "true" if val else "false"
    return str(val)


def _defuse_formula(text):
    """Prevent CSV/Excel formula injection while preserving plain phones/numbers."""
    if not text:
        return text
    if _FORMULA_BAD_PREFIX_RE.match(text):
        if _SAFE_NUMERIC_OR_PHONE_RE.match(text):
            return text
        return "'" + text
    return text


def _pdf_safe_text(val, max_len=140):
    text = _cell_text(val).replace("\r\n", " ").replace("\n", " ").replace("\r", " ").replace("\t", " ")
    # fpdf2 core fonts (Helvetica) are latin-1; replace unsupported glyphs safely.
    text = text.replace("\u2014", "-").replace("\u2013", "-").replace("\u2018", "'").replace("\u2019", "'")
    text = text.replace("\u201c", '"').replace("\u201d", '"').replace("\u2026", "...")
    text = text.encode("latin-1", "replace").decode("latin-1")
    if max_len and len(text) > max_len:
        return text[: max(1, max_len - 3)] + "..."
    return text


def _xlsx_col_letter(index_zero_based):
    idx = index_zero_based + 1
    out = []
    while idx > 0:
        idx, rem = divmod(idx - 1, 26)
        out.append(chr(65 + rem))
    return "".join(reversed(out))


def _xml_safe_text(text):
    # Strip ASCII control characters disallowed in XML 1.0 (keep tab/LF/CR).
    cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text)
    return xml_escape(cleaned)


def _build_csv_bytes(columns, rows, *, delimiter=",", include_header=True):
    buf = io.StringIO()
    writer = csv.writer(buf, delimiter=delimiter, lineterminator="\n")
    if include_header:
        writer.writerow([_defuse_formula(c) for c in columns])
    for row in rows:
        writer.writerow([_defuse_formula(_cell_text(row.get(c))) for c in columns])
    # UTF-8 BOM helps Excel open UTF-8 names cleanly.
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


def _build_json_bytes(table_name, columns, rows, *, exported_at, truncated=False, title=""):
    payload = {
        "table": table_name,
        "title": title or f"{table_name} export",
        "exported_at": exported_at,
        "columns": list(columns),
        "row_count": len(rows),
        "truncated": bool(truncated),
        "rows": [{c: row.get(c) for c in columns} for row in rows],
    }
    return json.dumps(payload, indent=2, ensure_ascii=False, default=str).encode("utf-8")


def _build_txt_bytes(table_name, columns, rows, *, exported_at, include_header=True, title="", truncated=False):
    lines = []
    if include_header:
        lines.append(title or f"JDLX Chat DB Export - {table_name}")
        lines.append(f"Exported: {exported_at} | Rows: {len(rows)}{' (capped)' if truncated else ''}")
        lines.append(f"Fields: {', '.join(columns)}")
        lines.append("-" * 60)
    if len(columns) == 1:
        col = columns[0]
        for row in rows:
            lines.append(_cell_text(row.get(col)))
    else:
        for idx, row in enumerate(rows, start=1):
            parts = [f"{c}: {_cell_text(row.get(c))}" for c in columns]
            lines.append(f"{idx}. " + " | ".join(parts))
    return ("\n".join(lines) + ("\n" if lines else "")).encode("utf-8")


def _sql_literal(val):
    if val is None:
        return "NULL"
    if isinstance(val, bool):
        return "1" if val else "0"
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return str(val)
    escaped = str(val).replace("'", "''")
    return f"'{escaped}'"


def _build_sql_bytes(table_name, columns, rows, *, exported_at, truncated=False):
    quoted_table = '"' + str(table_name).replace('"', '""') + '"'
    quoted_cols = ", ".join('"' + str(c).replace('"', '""') + '"' for c in columns)
    lines = [
        f"-- JDLX Chat DB Export: {table_name}",
        f"-- Exported: {exported_at} | Rows: {len(rows)}{' (capped)' if truncated else ''}",
        "-- Note: Sensitive fields are masked as [REDACTED] for security.",
        "",
    ]
    for row in rows:
        vals = ", ".join(_sql_literal(row.get(c)) for c in columns)
        lines.append(f"INSERT INTO {quoted_table} ({quoted_cols}) VALUES ({vals});")
    return ("\n".join(lines) + "\n").encode("utf-8")


def _build_xlsx_bytes(table_name, columns, rows, *, include_header=True):
    """Build a valid native .xlsx OpenXML workbook with zero extra dependencies."""
    sheet_name = _xml_safe_text(re.sub(r"[\[\]:*?/\\]", "_", str(table_name or "Sheet1"))[:31] or "Sheet1")

    # Estimate readable column widths (clamped 10..48 chars).
    col_widths = []
    for col in columns:
        max_len = len(str(col)) if include_header else 8
        for row in rows[:200]:
            val_len = len(_cell_text(row.get(col)))
            if val_len > max_len:
                max_len = val_len
        col_widths.append(min(max(max_len + 2, 10), 48))

    cols_xml = "".join(
        f'<col min="{i + 1}" max="{i + 1}" width="{w:.1f}" customWidth="1"/>'
        for i, w in enumerate(col_widths)
    )

    sheet_rows = []
    r_num = 1
    if include_header:
        cells = []
        for c_idx, col in enumerate(columns):
            ref = f"{_xlsx_col_letter(c_idx)}{r_num}"
            val = _xml_safe_text(_defuse_formula(str(col)))
            cells.append(f'<c r="{ref}" s="1" t="inlineStr"><is><t xml:space="preserve">{val}</t></is></c>')
        sheet_rows.append(f'<row r="{r_num}" ht="20" customHeight="1">{"".join(cells)}</row>')
        r_num += 1

    for row in rows:
        cells = []
        for c_idx, col in enumerate(columns):
            ref = f"{_xlsx_col_letter(c_idx)}{r_num}"
            raw = row.get(col)
            if raw is None:
                continue
            if isinstance(raw, (int, float)) and not isinstance(raw, bool):
                # Avoid float NaN/Inf breaking Excel XML
                if raw == raw and abs(raw) != float("inf"):
                    cells.append(f'<c r="{ref}"><v>{raw}</v></c>')
                    continue
            text = _xml_safe_text(_defuse_formula(_cell_text(raw)))
            cells.append(f'<c r="{ref}" t="inlineStr"><is><t xml:space="preserve">{text}</t></is></c>')
        sheet_rows.append(f'<row r="{r_num}">{"".join(cells)}</row>')
        r_num += 1

    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f'<sheetViews><sheetView workbookViewId="0">'
        f'{"<pane ySplit=\"1\" topLeftCell=\"A2\" activePane=\"bottomLeft\" state=\"frozen\"/>" if include_header else ""}'
        '</sheetView></sheetViews>'
        f'<cols>{cols_xml}</cols>'
        f'<sheetData>{"".join(sheet_rows)}</sheetData>'
        '</worksheet>'
    )

    workbook_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        f'<sheets><sheet name="{sheet_name}" sheetId="1" r:id="rId1"/></sheets>'
        '</workbook>'
    )

    workbook_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        '</Relationships>'
    )

    styles_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<fonts count="2">'
        '<font><sz val="10"/><name val="Calibri"/></font>'
        '<font><b/><sz val="10"/><color rgb="FF111827"/><name val="Calibri"/></font>'
        '</fonts>'
        '<fills count="3">'
        '<fill><patternFill patternType="none"/></fill>'
        '<fill><patternFill patternType="gray125"/></fill>'
        '<fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>'
        '</fills>'
        '<borders count="2">'
        '<border><left/><right/><top/><bottom/><diagonal/></border>'
        '<border><left/><right/><top/><bottom style="thin"><color rgb="FFD1D5DB"/></bottom><diagonal/></border>'
        '</borders>'
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        '<cellXfs count="2">'
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>'
        '</cellXfs>'
        '</styleSheet>'
    )

    content_types_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        '</Types>'
    )

    root_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        '</Relationships>'
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types_xml)
        zf.writestr("_rels/.rels", root_rels_xml)
        zf.writestr("xl/workbook.xml", workbook_xml)
        zf.writestr("xl/_rels/workbook.xml.rels", workbook_rels_xml)
        zf.writestr("xl/styles.xml", styles_xml)
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    return buf.getvalue()


def _build_pdf_bytes(table_name, columns, rows, *, exported_at, title="", filter_note="", include_header=True, truncated=False):
    from fpdf import FPDF
    from fpdf.enums import XPos, YPos

    orientation = "L" if len(columns) > 4 else "P"
    report_title = _pdf_safe_text(title or f"JDLX Chat - {table_name}", 90)
    subtitle_parts = [f"Table: {table_name}", f"Exported: {exported_at}", f"Rows: {len(rows)}{' (capped)' if truncated else ''}"]
    if filter_note:
        subtitle_parts.append(_pdf_safe_text(filter_note, 60))
    subtitle = _pdf_safe_text("  |  ".join(subtitle_parts), 180)

    class _ReportPDF(FPDF):
        def header(self):
            # Dark charcoal header banner with amber accent rule
            self.set_fill_color(15, 17, 20)
            self.rect(0, 0, self.w, 22, style="F")
            self.set_fill_color(245, 158, 11)
            self.rect(0, 22, self.w, 1.2, style="F")
            self.set_xy(10, 5)
            self.set_font("Helvetica", "B", 13)
            self.set_text_color(255, 255, 255)
            self.cell(self.w - 20, 7, report_title, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
            self.set_x(10)
            self.set_font("Helvetica", "", 7.5)
            self.set_text_color(203, 213, 225)
            self.cell(self.w - 20, 5, subtitle, new_x=XPos.LMARGIN, new_y=YPos.NEXT)
            self.set_y(27)

        def footer(self):
            self.set_y(-11)
            self.set_font("Helvetica", "", 7.5)
            self.set_text_color(100, 116, 139)
            self.cell(
                0,
                6,
                f"JDLX Chat Admin Panel  |  Sensitive fields redacted  |  Page {self.page_no()}/{{nb}}",
                align="C",
            )

    pdf = _ReportPDF(orientation=orientation, unit="mm", format="A4")
    pdf.alias_nb_pages()
    pdf.set_auto_page_break(auto=True, margin=14)
    pdf.set_margins(10, 27, 10)
    pdf.add_page()

    usable_w = pdf.w - 20
    # Compute proportional column widths capped cleanly so tables fit nicely.
    weights = []
    for col in columns:
        name_len = len(str(col))
        sample_max = max((len(_pdf_safe_text(r.get(col), 40)) for r in rows[:40]), default=name_len)
        weights.append(min(max(name_len, sample_max, 8), 38))
    total_w = sum(weights) or 1
    col_widths = [(w / total_w) * usable_w for w in weights]

    font_size = 8.0 if len(columns) <= 5 else (7.0 if len(columns) <= 8 else 6.0)
    max_chars = 64 if len(columns) <= 2 else (42 if len(columns) <= 5 else (28 if len(columns) <= 8 else 18))
    row_h = 6.2 if len(columns) <= 6 else 5.4

    def _draw_table_header():
        pdf.set_fill_color(254, 243, 199)
        pdf.set_draw_color(209, 213, 219)
        pdf.set_text_color(17, 24, 39)
        pdf.set_font("Helvetica", "B", font_size)
        for col, w in zip(columns, col_widths):
            pdf.cell(w, row_h + 1, _pdf_safe_text(col, max_chars), border=1, fill=True)
        pdf.ln(row_h + 1)

    if include_header:
        _draw_table_header()

    if not rows:
        pdf.set_font("Helvetica", "I", 9)
        pdf.set_text_color(100, 116, 139)
        pdf.cell(usable_w, 10, "No matching rows found for this export.", border=1, align="C")
    else:
        pdf.set_draw_color(226, 232, 240)
        for idx, row in enumerate(rows):
            if pdf.get_y() + row_h > pdf.h - 14:
                pdf.add_page()
                if include_header:
                    _draw_table_header()
            if idx % 2 == 1:
                pdf.set_fill_color(248, 250, 252)
                use_fill = True
            else:
                use_fill = False
            pdf.set_font("Helvetica", "", font_size)
            pdf.set_text_color(30, 41, 59)
            for col, w in zip(columns, col_widths):
                pdf.cell(w, row_h, _pdf_safe_text(row.get(col), max_chars), border=1, fill=use_fill)
            pdf.ln(row_h)

    raw = pdf.output()
    return bytes(raw) if isinstance(raw, (bytes, bytearray)) else raw.encode("latin-1")


def serialize_db_export(
    fmt,
    table_name,
    columns,
    rows,
    *,
    include_header=True,
    title="",
    filter_note="",
    truncated=False,
    exported_at=None,
):
    fmt_clean = str(fmt or "csv").strip().lower()
    if fmt_clean not in SUPPORTED_EXPORT_FORMATS:
        raise ValueError(f"Unsupported export format: {fmt}")
    stamp = exported_at or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    if fmt_clean == "csv":
        return _build_csv_bytes(columns, rows, delimiter=",", include_header=include_header)
    if fmt_clean == "tsv":
        return _build_csv_bytes(columns, rows, delimiter="\t", include_header=include_header)
    if fmt_clean == "xlsx":
        return _build_xlsx_bytes(table_name, columns, rows, include_header=include_header)
    if fmt_clean == "pdf":
        return _build_pdf_bytes(
            table_name,
            columns,
            rows,
            exported_at=stamp,
            title=title,
            filter_note=filter_note,
            include_header=include_header,
            truncated=truncated,
        )
    if fmt_clean == "json":
        return _build_json_bytes(
            table_name, columns, rows, exported_at=stamp, truncated=truncated, title=title
        )
    if fmt_clean == "txt":
        return _build_txt_bytes(
            table_name, columns, rows, exported_at=stamp, include_header=include_header, title=title, truncated=truncated
        )
    if fmt_clean == "sql":
        return _build_sql_bytes(table_name, columns, rows, exported_at=stamp, truncated=truncated)
    raise ValueError(f"Unsupported export format: {fmt}")
