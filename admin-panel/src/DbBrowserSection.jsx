import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Check,
  Copy,
  Database,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react'
import { downloadAdminDbExport, getAdminDbTable } from './adminApi'

const EXPORT_FORMATS = [
  { id: 'pdf', label: 'PDF Report', ext: '.pdf', desc: 'Formatted table, auto landscape', icon: FileText },
  { id: 'xlsx', label: 'Excel', ext: '.xlsx', desc: 'Native styled spreadsheet', icon: FileSpreadsheet },
  { id: 'csv', label: 'CSV', ext: '.csv', desc: 'Excel & Google Sheets UTF-8', icon: FileSpreadsheet },
  { id: 'json', label: 'JSON', ext: '.json', desc: 'Structured data envelope', icon: FileCode2 },
  { id: 'txt', label: 'Text List', ext: '.txt', desc: 'Clean readable lines / list', icon: FileText },
  { id: 'tsv', label: 'TSV', ext: '.tsv', desc: 'Tab-separated paste format', icon: FileSpreadsheet },
  { id: 'sql', label: 'SQL', ext: '.sql', desc: 'INSERT INTO statements', icon: FileCode2 },
]

function buildSmartPresets(columns, sensitiveSet) {
  const colList = Array.isArray(columns) ? columns : []
  const byLower = new Map(colList.map((c) => [c.toLowerCase(), c]))
  const pick = (...names) => {
    const out = []
    for (const n of names) {
      const hit = byLower.get(n.toLowerCase())
      if (hit && !out.includes(hit)) out.push(hit)
    }
    return out
  }

  const presets = []
  const onlyUser = pick('username')
  if (onlyUser.length) presets.push({ id: 'username_only', label: 'Only Username', suffix: 'usernames', cols: onlyUser })

  const onlyEmail = pick('email', 'from_email', 'contact_email')
  if (onlyEmail.length) presets.push({ id: 'email_only', label: 'Only Email', suffix: 'emails', cols: [onlyEmail[0]] })

  const onlyPhone = pick('phone', 'contact_phone', 'mobile')
  if (onlyPhone.length) presets.push({ id: 'phone_only', label: 'Only Phone', suffix: 'phones', cols: [onlyPhone[0]] })

  const identity = pick('name', 'display_name', 'full_name', 'from_name', 'contact_name', 'username', 'email', 'from_email', 'contact_email')
  if (identity.length >= 2) {
    presets.push({ id: 'name_user_mail', label: 'Name + Username + Email', suffix: 'identity', cols: identity })
  }

  const basic = pick('id', 'name', 'display_name', 'username', 'email', 'phone', 'role', 'status', 'created_at', 'updated_at')
  if (basic.length >= 2) {
    presets.push({ id: 'basic', label: 'Basic Profile', suffix: 'basic', cols: basic })
  }

  const safeCols = colList.filter((c) => !sensitiveSet.has(c))
  if (safeCols.length > 0) {
    presets.push({ id: 'safe_all', label: 'All Safe Fields', suffix: 'safe', cols: safeCols })
  }
  presets.push({ id: 'all', label: 'All Details', suffix: 'all', cols: colList })
  return presets
}

function escapeCsvCell(val) {
  const s = val == null ? '' : String(val)
  const safe = /^[=+\-@\t\r]/.test(s) && !/^[+-]\d[\d\s().-]*$/.test(s) ? `'${s}` : s
  return `"${safe.replace(/"/g, '""')}"`
}

function triggerClientDownload(content, filename, mime) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export default function DbBrowserSection({
  isSuperAdmin,
  dbTables,
  dbIncludeCounts,
  setDbIncludeCounts,
  dbTableSearch,
  setDbTableSearch,
  dbSelectedTable,
  setDbSelectedTable,
  dbRowsData,
  setDbRowsData,
  dbOffset,
  setDbOffset,
  onRefreshTables,
  sqlText,
  setSqlText,
  sqlAllowWrite,
  setSqlAllowWrite,
  sqlResult,
  setSqlResult,
  sqlHistory,
  onExecuteSql,
  onNotify,
}) {
  const tableRequest = useRef(0)
  useEffect(() => () => { tableRequest.current += 1 }, [])
  const [tableLoading, setTableLoading] = useState(false)
  const [searchInput, setSearchInput] = useState(dbRowsData?.q ?? '')
  const [appliedSearch, setAppliedSearch] = useState(dbRowsData?.q ?? '')
  const [searchCol, setSearchCol] = useState(dbRowsData?.search_col ?? '')
  const [sortCol, setSortCol] = useState(dbRowsData?.sort_col ?? 'rowid')
  const [sortDir, setSortDir] = useState(dbRowsData?.sort_dir ?? 'desc')
  const [pageSize, setPageSize] = useState(dbRowsData?.limit ?? 50)

  const [inspectRow, setInspectRow] = useState(null)
  const [copiedKey, setCopiedKey] = useState('')

  // Custom Export Studio state
  const [exportOpen, setExportOpen] = useState(false)
  const [exportFormat, setExportFormat] = useState('pdf')
  const [selectedCols, setSelectedCols] = useState([])
  const [activePreset, setActivePreset] = useState('safe_all')
  const [exportScope, setExportScope] = useState('all') // 'all' | 'page' | 'custom'
  const [customLimit, setCustomLimit] = useState(500)
  const [exportTitle, setExportTitle] = useState('')
  const [exportSuffix, setExportSuffix] = useState('')
  const [includeHeader, setIncludeHeader] = useState(true)
  const [dedupeRows, setDedupeRows] = useState(false)
  const [stripEmpty, setStripEmpty] = useState(false)
  const [applyGridFilter, setApplyGridFilter] = useState(true)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    if (!inspectRow && !exportOpen) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (exportOpen) setExportOpen(false)
        else setInspectRow(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [inspectRow, exportOpen])

  const columns = useMemo(() => dbRowsData?.columns || [], [dbRowsData])
  const sensitiveSet = useMemo(() => new Set(dbRowsData?.sensitive_columns || []), [dbRowsData])
  const searchableCols = useMemo(() => dbRowsData?.searchable_columns || columns, [dbRowsData, columns])
  const presets = useMemo(() => buildSmartPresets(columns, sensitiveSet), [columns, sensitiveSet])

  const loadTable = useCallback(async (
    tableName,
    offset = 0,
    opts = {}
  ) => {
    if (!tableName) return
    const nextLimit = opts.limit ?? pageSize
    const nextQ = opts.q ?? appliedSearch
    const nextSearchCol = opts.searchCol ?? searchCol
    const nextSortCol = opts.sortCol ?? sortCol
    const nextSortDir = opts.sortDir ?? sortDir

    const request = ++tableRequest.current
    if (tableName !== dbRowsData?.table) setDbRowsData(null)
    setDbSelectedTable(tableName)
    setDbOffset(offset)
    setTableLoading(true)
    try {
      const result = await getAdminDbTable(tableName, {
        limit: nextLimit,
        offset,
        q: nextQ,
        searchCol: nextSearchCol,
        sortCol: nextSortCol,
        sortDir: nextSortDir,
      })
      if (request !== tableRequest.current) return
      if (!result.success || result.data?.table !== tableName) {
        throw new Error(result.error || 'Failed to load table rows')
      }
      setDbRowsData(result.data)
    } catch (err) {
      if (request !== tableRequest.current) return
      if (dbRowsData?.table === tableName) {
        setDbOffset(dbRowsData.offset)
        setPageSize(dbRowsData.limit)
        setSearchInput(dbRowsData.q)
        setAppliedSearch(dbRowsData.q)
        setSearchCol(dbRowsData.search_col)
        setSortCol(dbRowsData.sort_col)
        setSortDir(dbRowsData.sort_dir)
      }
      onNotify?.('error', err?.message || 'Failed to load table rows')
    } finally {
      if (request === tableRequest.current) setTableLoading(false)
    }
  }, [dbRowsData, pageSize, appliedSearch, searchCol, sortCol, sortDir, setDbSelectedTable, setDbOffset, setDbRowsData, onNotify])

  const selectTable = (name) => {
    setSearchInput('')
    setAppliedSearch('')
    setSearchCol('')
    setSortCol('rowid')
    setSortDir('desc')
    setInspectRow(null)
    loadTable(name, 0, { q: '', searchCol: '', sortCol: 'rowid', sortDir: 'desc' })
  }

  const handleSortHeader = (col) => {
    const nextDir = sortCol === col && sortDir === 'desc' ? 'asc' : 'desc'
    setSortCol(col)
    setSortDir(nextDir)
    loadTable(dbSelectedTable, 0, { sortCol: col, sortDir: nextDir })
  }

  const openExportStudio = (presetId = null) => {
    if (!dbSelectedTable || columns.length === 0) {
      onNotify?.('error', 'Select a table first to export its data.')
      return
    }
    const defaultPreset = presetId
      ? presets.find((p) => p.id === presetId)
      : (presets.find((p) => p.id === 'name_user_mail') || presets.find((p) => p.id === 'safe_all') || presets[0])
    setSelectedCols(defaultPreset ? [...defaultPreset.cols] : [...columns])
    setActivePreset(defaultPreset?.id || 'custom')
    setExportSuffix(defaultPreset?.suffix || '')
    setExportTitle(`JDLX Chat - ${dbSelectedTable}`)
    setExportOpen(true)
  }

  const applyPreset = (preset) => {
    setSelectedCols([...preset.cols])
    setActivePreset(preset.id)
    setExportSuffix(preset.suffix || '')
  }

  const toggleCol = (col) => {
    setActivePreset('custom')
    setExportSuffix('custom')
    setSelectedCols((prev) => (prev.includes(col) ? prev.filter((c) => c !== col) : [...prev, col]))
  }

  const moveCol = (col, dir) => {
    setActivePreset('custom')
    setSelectedCols((prev) => {
      const idx = prev.indexOf(col)
      if (idx < 0) return prev
      const target = idx + dir
      if (target < 0 || target >= prev.length) return prev
      const next = [...prev]
      ;[next[idx], next[target]] = [next[target], next[idx]]
      return next
    })
  }

  const handleDownloadExport = async () => {
    if (exporting || tableLoading || !dbSelectedTable || dbRowsData?.table !== dbSelectedTable) return
    if (selectedCols.length === 0) {
      onNotify?.('error', 'Please select at least one column to export.')
      return
    }
    setExporting(true)
    try {
      const limit = exportScope === 'page'
        ? pageSize
        : (exportScope === 'custom' ? Math.min(Math.max(Number(customLimit) || 500, 1), 5000) : 5000)
      const offset = exportScope === 'page' ? dbOffset : 0
      const res = await downloadAdminDbExport({
        table: dbSelectedTable,
        format: exportFormat,
        columns: selectedCols,
        limit,
        offset,
        include_header: includeHeader,
        dedupe: dedupeRows,
        strip_empty: stripEmpty,
        title: exportTitle.trim(),
        filename_suffix: exportSuffix.trim(),
        q: applyGridFilter ? appliedSearch : '',
        search_col: applyGridFilter ? searchCol : '',
        sort_col: applyGridFilter ? sortCol : 'rowid',
        sort_dir: applyGridFilter ? sortDir : 'desc',
      })
      if (!res.success) {
        onNotify?.('error', res.error || 'Could not export database file.')
        return
      }
      const capNote = res.truncated ? ' (capped at limit)' : ''
      onNotify?.('success', `Downloaded ${res.filename} · ${res.rowCount} row(s)${capNote}`)
      setExportOpen(false)
    } catch (err) {
      onNotify?.('error', err?.message || 'Could not export database file.')
    } finally {
      setExporting(false)
    }
  }

  const copyValue = async (key, text) => {
    try {
      await navigator.clipboard?.writeText(String(text ?? ''))
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(''), 1400)
    } catch {
      onNotify?.('error', 'Copy failed')
    }
  }

  const exportSqlResultCsv = () => {
    if (!sqlResult || sqlResult.kind === 'write' || !sqlResult.columns?.length) return
    const cols = sqlResult.columns
    const lines = [cols.map(escapeCsvCell).join(',')]
    for (const row of (sqlResult.rows || [])) {
      lines.push(cols.map((c) => escapeCsvCell(row[c])).join(','))
    }
    triggerClientDownload(`\ufeff${lines.join('\n')}\n`, `jdlx-sql-result-${Date.now()}.csv`, 'text/csv;charset=utf-8')
    onNotify?.('success', `Downloaded SQL result (${(sqlResult.rows || []).length} rows) as CSV`)
  }

  const exportSqlResultJson = () => {
    if (!sqlResult || sqlResult.kind === 'write') return
    const payload = JSON.stringify({
      exported_at: new Date().toISOString(),
      columns: sqlResult.columns || [],
      row_count: (sqlResult.rows || []).length,
      truncated: Boolean(sqlResult.truncated),
      rows: sqlResult.rows || [],
    }, null, 2)
    triggerClientDownload(payload, `jdlx-sql-result-${Date.now()}.json`, 'application/json;charset=utf-8')
    onNotify?.('success', `Downloaded SQL result (${(sqlResult.rows || []).length} rows) as JSON`)
  }

  const totalRows = Number(dbRowsData?.total || 0)
  const totalAll = Number(dbRowsData?.total_all ?? totalRows)
  const currentPage = Math.floor(dbOffset / pageSize) + 1
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize))
  const filteredTables = dbTables.filter((t) => t.name.toLowerCase().includes(dbTableSearch.trim().toLowerCase()))
  const selectedSensitiveCount = selectedCols.filter((c) => sensitiveSet.has(c)).length

  return (
    <>
      {!isSuperAdmin && (
        <div className="mb-8 rounded-2xl border border-white/10 bg-[#0f1114] p-5 text-sm text-slate-300">
          <p className="font-bold text-white">Database Browser &amp; Custom Export is super-admin only</p>
          <p className="mt-1 text-xs text-slate-400">
            Table browsing and multi-format downloads are restricted to super admins. The SQL Console below remains available with the existing read permissions (writes stay super-admin only).
          </p>
        </div>
      )}

      {isSuperAdmin && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 mb-8">
          {/* Left: Table list */}
          <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden flex flex-col">
            <div className="p-4 border-b border-white/10 space-y-3">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                  <input
                    type="text"
                    value={dbTableSearch}
                    onChange={(e) => setDbTableSearch(e.target.value)}
                    placeholder="Filter tables by name…"
                    className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl pl-10 pr-4 py-2 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={onRefreshTables}
                  title="Refresh tables"
                  aria-label="Refresh tables"
                  className="p-2 rounded-xl border border-white/10 bg-white/5 text-slate-300 hover:text-white cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={dbIncludeCounts}
                    onChange={(e) => setDbIncludeCounts(e.target.checked)}
                    className="accent-amber-500 w-4 h-4"
                  />
                  Include row counts
                </label>
                <span className="text-[11px] text-slate-500">{filteredTables.length} tables</span>
              </div>
            </div>
            <div className="max-h-[540px] overflow-y-auto p-2 space-y-1">
              {filteredTables.map((t) => (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => selectTable(t.name)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left text-xs font-mono transition-colors cursor-pointer ${
                    dbSelectedTable === t.name
                      ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                      : 'text-slate-300 hover:bg-white/5 border border-transparent'
                  }`}
                >
                  <span className="truncate">{t.name}</span>
                  {t.row_count >= 0 && <span className="text-slate-500 shrink-0 tabular-nums">{t.row_count}</span>}
                </button>
              ))}
              {filteredTables.length === 0 && (
                <p className="px-3 py-8 text-center text-xs text-slate-500">No tables loaded</p>
              )}
            </div>
          </div>

          {/* Right: Table rows + Filter/Sort + Custom Export */}
          <div className="xl:col-span-2 bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden flex flex-col">
            <div className="p-4 border-b border-white/10 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-white font-mono truncate">
                    {dbSelectedTable || 'Select a table'}
                  </h3>
                  {dbRowsData && (
                    <p className="text-[11px] text-slate-500">
                      {appliedSearch ? `${totalRows} matching of ${totalAll} total rows` : `${totalRows} rows`} · {columns.length} columns
                    </p>
                  )}
                </div>
                {dbRowsData && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => loadTable(dbSelectedTable, dbOffset)}
                      disabled={tableLoading}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold rounded-xl border border-white/10 bg-white/5 text-slate-300 hover:text-white cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${tableLoading ? 'animate-spin' : ''}`} />
                    </button>
                    <button
                      type="button"
                      disabled={tableLoading}
                      onClick={() => openExportStudio()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-black rounded-xl bg-amber-500 hover:bg-amber-400 text-black transition cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export / Download</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Filter & Sort toolbar */}
              {dbRowsData && (
                <div className="flex flex-wrap items-center gap-2">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      const q = searchInput.trim()
                      setAppliedSearch(q)
                      loadTable(dbSelectedTable, 0, { q })
                    }}
                    className="flex flex-1 min-w-[200px] items-center gap-1.5"
                  >
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={searchInput}
                        onChange={(e) => {
                          setSearchInput(e.target.value)
                          if (!e.target.value.trim() && appliedSearch) {
                            setAppliedSearch('')
                            loadTable(dbSelectedTable, 0, { q: '' })
                          }
                        }}
                        placeholder="Search rows…"
                        className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <select
                      value={searchCol}
                      onChange={(e) => {
                        const col = e.target.value
                        setSearchCol(col)
                        if (appliedSearch) loadTable(dbSelectedTable, 0, { searchCol: col })
                      }}
                      aria-label="Search column"
                      className="bg-[#0a0c0f] border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-slate-200 focus:border-amber-500 focus:outline-none max-w-[140px]"
                    >
                      <option value="">All safe cols</option>
                      {searchableCols.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <button
                      type="submit"
                      className="px-3 py-1.5 rounded-xl border border-white/10 bg-white/5 text-xs font-bold text-slate-200 hover:bg-white/10 cursor-pointer"
                    >
                      Filter
                    </button>
                  </form>

                  {/* Quick custom export chips */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {presets.slice(0, 3).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => openExportStudio(p.id)}
                        className="px-2.5 py-1 rounded-full border border-amber-500/25 bg-amber-500/10 text-[10.5px] font-bold text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {dbRowsData && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <div className="flex items-center gap-2">
                    <span>Rows/page:</span>
                    <select
                      value={pageSize}
                      onChange={(e) => {
                        const next = Number(e.target.value)
                        setPageSize(next)
                        loadTable(dbSelectedTable, 0, { limit: next })
                      }}
                      aria-label="Rows per page"
                      className="bg-[#0a0c0f] border border-white/10 rounded-lg px-2 py-1 text-[11px] text-slate-200 focus:outline-none"
                    >
                      {[25, 50, 100, 200].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                    <span className="text-slate-500">
                      Sort: <span className="font-mono text-slate-300">{sortCol}</span> ({sortDir})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-500 tabular-nums">Page {currentPage} / {totalPages}</span>
                    <button
                      type="button"
                      disabled={dbOffset === 0 || tableLoading}
                      onClick={() => loadTable(dbSelectedTable, Math.max(0, dbOffset - pageSize))}
                      className="px-2.5 py-1 text-xs font-bold rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 disabled:opacity-40 cursor-pointer"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={dbOffset + pageSize >= totalRows || tableLoading}
                      onClick={() => loadTable(dbSelectedTable, dbOffset + pageSize)}
                      className="px-2.5 py-1 text-xs font-bold rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 disabled:opacity-40 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="overflow-auto max-h-[460px]">
              {tableLoading && !dbRowsData ? (
                <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin" /> Loading rows…
                </div>
              ) : dbRowsData ? (
                <table className="w-full text-left">
                  <thead>
                    <tr className="border-b border-white/10 bg-[#0f1114] sticky top-0 z-10">
                      <th className="px-3 py-2.5 text-[10px] font-bold text-slate-500 uppercase w-8"></th>
                      {columns.map((col) => {
                        const isSensitive = sensitiveSet.has(col)
                        const activeSort = sortCol === col
                        return (
                          <th key={col} className="px-4 py-2.5 text-[11px] font-bold text-slate-400 uppercase whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleSortHeader(col)}
                              className="inline-flex items-center gap-1 hover:text-amber-300 cursor-pointer"
                            >
                              <span>{col}</span>
                              {isSensitive && <ShieldAlert className="w-3 h-3 text-rose-400" title="Masked as [REDACTED]" />}
                              {activeSort
                                ? (sortDir === 'asc' ? <ArrowUp className="w-3 h-3 text-amber-400" /> : <ArrowDown className="w-3 h-3 text-amber-400" />)
                                : <ArrowUpDown className="w-3 h-3 opacity-30" />}
                            </button>
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {dbRowsData.rows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-white/[0.03]">
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            onClick={() => setInspectRow(row)}
                            title="Inspect full row"
                            aria-label="Inspect full row"
                            className="p-1 rounded-lg text-slate-500 hover:text-amber-300 hover:bg-white/5 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        </td>
                        {columns.map((col) => (
                          <td
                            key={col}
                            onClick={() => setInspectRow(row)}
                            className="px-4 py-2 text-xs text-slate-300 font-mono whitespace-nowrap max-w-[260px] truncate cursor-pointer"
                            title={String(row[col] ?? '')}
                          >
                            {row[col] == null ? (
                              <span className="text-slate-600">NULL</span>
                            ) : row[col] === '[REDACTED]' ? (
                              <span className="text-rose-300/80">[REDACTED]</span>
                            ) : (
                              String(row[col])
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                    {dbRowsData.rows.length === 0 && (
                      <tr>
                        <td colSpan={Math.max(2, columns.length + 1)} className="px-4 py-10 text-center text-slate-500 text-sm">
                          No matching rows
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              ) : (
                <p className="px-6 py-16 text-center text-sm text-slate-500">
                  Pick a table on the left to browse, filter, inspect, or export its data.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Existing SQL Console (unchanged business logic + handy result download) */}
      <div className="bg-[#0f1114] border border-white/10 rounded-2xl p-6">
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Database className="w-4 h-4 text-amber-400" /> SQL Console
          </h3>
          {sqlHistory.length > 0 && (
            <select
              onChange={(e) => { if (e.target.value) setSqlText(e.target.value) }}
              className="bg-[#0a0c0f] border border-white/10 rounded-lg px-3 py-2 text-xs text-slate-300 focus:border-amber-500 focus:outline-none"
              defaultValue=""
            >
              <option value="">Recent queries…</option>
              {sqlHistory.map((q, i) => <option key={i} value={q}>{q.slice(0, 60)}</option>)}
            </select>
          )}
          <label className="inline-flex items-center gap-2 text-xs font-bold text-rose-300 cursor-pointer select-none ml-auto">
            <input
              type="checkbox"
              checked={sqlAllowWrite}
              onChange={(e) => setSqlAllowWrite(e.target.checked)}
              className="accent-rose-500 w-4 h-4"
            />
            Allow Write SQL {isSuperAdmin ? '' : '(super-admin only)'}
          </label>
        </div>
        <textarea
          value={sqlText}
          onChange={(e) => setSqlText(e.target.value)}
          rows={4}
          spellCheck={false}
          placeholder="SELECT * FROM chat_users ORDER BY id DESC LIMIT 20"
          className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-amber-100 focus:border-amber-500 focus:outline-none font-mono"
        />
        <div className="flex flex-wrap gap-2 mt-3">
          <button
            type="button"
            onClick={() => onExecuteSql()}
            className="px-5 py-2.5 text-xs font-bold rounded-xl bg-amber-500 hover:bg-amber-600 text-black cursor-pointer"
          >
            Execute SQL
          </button>
          <button
            type="button"
            onClick={() => { setSqlText(''); setSqlResult(null) }}
            className="px-4 py-2.5 text-xs font-bold rounded-xl border border-white/10 text-slate-300 hover:bg-white/5 cursor-pointer"
          >
            Clear
          </button>
          <span className="text-[11px] text-slate-500 self-center">
            One statement · max 250 rows · writes need checkbox + super-admin · all queries audited
          </span>
        </div>
        {sqlResult && (
          <div className="mt-5">
            {sqlResult.kind === 'write' ? (
              <p className="text-sm text-emerald-300 font-bold">
                Write executed — {sqlResult.rowcount} row(s) affected · {sqlResult.elapsed_ms}ms
              </p>
            ) : (
              <div className="border border-white/10 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 border-b border-white/10 bg-[#0a0c0f]/80 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">
                    {(sqlResult.rows || []).length} row(s){sqlResult.truncated ? ' (capped at 250)' : ''} · {sqlResult.elapsed_ms}ms
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={exportSqlResultCsv}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/10 bg-white/5 text-[11px] font-bold text-slate-200 hover:bg-white/10 cursor-pointer"
                    >
                      <Download className="w-3 h-3" /> CSV
                    </button>
                    <button
                      type="button"
                      onClick={exportSqlResultJson}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/10 bg-white/5 text-[11px] font-bold text-slate-200 hover:bg-white/10 cursor-pointer"
                    >
                      <Download className="w-3 h-3" /> JSON
                    </button>
                  </div>
                </div>
                <div className="overflow-auto max-h-[420px]">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-white/10 bg-[#0a0c0f] sticky top-0 z-10">
                        {(sqlResult.columns || []).map((col) => (
                          <th key={col} className="px-4 py-2.5 text-[11px] font-bold text-slate-400 uppercase whitespace-nowrap">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {(sqlResult.rows || []).map((row, idx) => (
                        <tr key={idx} className="hover:bg-white/[0.02]">
                          {(sqlResult.columns || []).map((col) => (
                            <td
                              key={col}
                              className="px-4 py-2 text-xs text-slate-300 font-mono whitespace-nowrap max-w-[260px] truncate"
                              title={String(row[col] ?? '')}
                            >
                              {row[col] == null ? <span className="text-slate-600">NULL</span> : String(row[col])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Row Inspector Modal */}
      {inspectRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" onClick={() => setInspectRow(null)}>
          <div
            className="w-full max-w-2xl max-h-[85vh] rounded-2xl border border-white/10 bg-[#0f1114] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-white font-mono">Row Inspector · {dbSelectedTable}</h3>
                <p className="text-[11px] text-slate-500">Full values (secrets stay masked as [REDACTED])</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => copyValue('__row__', JSON.stringify(inspectRow, null, 2))}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/5 text-xs font-bold text-slate-200 hover:bg-white/10 cursor-pointer"
                >
                  {copiedKey === '__row__' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>Copy JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInspectRow(null)}
                  aria-label="Close inspector"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="overflow-y-auto divide-y divide-white/[0.06] p-4">
              {columns.map((col) => {
                const val = inspectRow[col]
                const isNull = val == null
                const isRedacted = val === '[REDACTED]'
                return (
                  <div key={col} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="w-40 shrink-0">
                      <span className="text-xs font-mono font-bold text-amber-300 break-all">{col}</span>
                    </div>
                    <div className="flex-1 min-w-0 text-xs font-mono break-all whitespace-pre-wrap text-slate-200">
                      {isNull ? <span className="text-slate-600">NULL</span> : isRedacted ? <span className="text-rose-300">[REDACTED]</span> : String(val)}
                    </div>
                    {!isNull && !isRedacted && (
                      <button
                        type="button"
                        onClick={() => copyValue(col, val)}
                        aria-label={`Copy ${col}`}
                        className="p-1 text-slate-500 hover:text-white shrink-0 cursor-pointer"
                      >
                        {copiedKey === col ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* Custom Multi-Format Export Studio Modal */}
      {exportOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={() => setExportOpen(false)}>
          <div
            className="w-full max-w-3xl max-h-[90vh] rounded-2xl border border-white/10 bg-[#0f1114] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-white flex items-center gap-2">
                  <Download className="w-4 h-4 text-amber-400" />
                  Export Data · <span className="font-mono text-amber-300">{dbSelectedTable}</span>
                </h3>
                <p className="text-xs text-slate-400">
                  Pick a quick preset or custom fields, choose PDF or any format, and download cleanly.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExportOpen(false)}
                aria-label="Close export studio"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto p-5 space-y-5 flex-1">
              {/* 1. Smart presets */}
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                  1. Quick Field Presets
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {presets.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p)}
                      className={`px-3 py-1.5 rounded-full border text-xs font-bold transition cursor-pointer ${
                        activePreset === p.id
                          ? 'border-amber-400 bg-amber-400/20 text-amber-300'
                          : 'border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]'
                      }`}
                    >
                      {p.label} <span className="opacity-60 font-mono">({p.cols.length})</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* 2. Format picker */}
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                  2. Download Format
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {EXPORT_FORMATS.map((f) => {
                    const active = exportFormat === f.id
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setExportFormat(f.id)}
                        className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                          active
                            ? 'border-amber-400 bg-amber-400/15'
                            : 'border-white/10 bg-[#0a0c0f] hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 mb-0.5">
                          <f.icon className={`w-3.5 h-3.5 ${active ? 'text-amber-300' : 'text-slate-400'}`} />
                          <span className={`text-xs font-black ${active ? 'text-amber-200' : 'text-white'}`}>{f.label}</span>
                          <span className="ml-auto text-[10px] font-mono text-slate-500">{f.ext}</span>
                        </div>
                        <p className="text-[10px] text-slate-400 leading-tight">{f.desc}</p>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* 3. Custom column checkboxes & ordering */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    3. Custom Columns ({selectedCols.length} selected)
                  </p>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => { setSelectedCols(columns.filter((c) => !sensitiveSet.has(c))); setActivePreset('safe_all') }}
                      className="text-amber-300 hover:underline font-bold cursor-pointer"
                    >
                      Safe Only
                    </button>
                    <button
                      type="button"
                      onClick={() => { setSelectedCols([...columns]); setActivePreset('all') }}
                      className="text-slate-300 hover:underline font-bold cursor-pointer"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => { setSelectedCols([]); setActivePreset('custom') }}
                      className="text-rose-300 hover:underline font-bold cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-[168px] overflow-y-auto p-2.5 rounded-xl border border-white/10 bg-[#0a0c0f]">
                  {columns.map((col) => {
                    const checked = selectedCols.includes(col)
                    const isSens = sensitiveSet.has(col)
                    return (
                      <label
                        key={col}
                        className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer select-none ${
                          checked
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-100'
                            : 'border-transparent hover:bg-white/5 text-slate-400'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCol(col)}
                          className="accent-amber-500 w-3.5 h-3.5 shrink-0"
                        />
                        <span className="font-mono truncate flex-1">{col}</span>
                        {isSens && (
                          <span className="text-[9px] font-bold uppercase px-1 rounded bg-rose-500/20 text-rose-300 shrink-0">
                            masked
                          </span>
                        )}
                      </label>
                    )
                  })}
                </div>

                {/* Selected column order chips */}
                {selectedCols.length > 0 && (
                  <div className="mt-2.5">
                    <p className="text-[10.5px] text-slate-500 mb-1.5">Column order in exported file:</p>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedCols.map((col, idx) => (
                        <span
                          key={col}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-white/10 bg-white/[0.05] text-[11px] font-mono text-slate-200"
                        >
                          <span className="text-slate-500">{idx + 1}.</span>
                          <span>{col}</span>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveCol(col, -1)}
                            aria-label={`Move ${col} left`}
                            className="text-slate-400 hover:text-white disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowLeft className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === selectedCols.length - 1}
                            onClick={() => moveCol(col, 1)}
                            aria-label={`Move ${col} right`}
                            className="text-slate-400 hover:text-white disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowRight className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleCol(col)}
                            aria-label={`Remove ${col}`}
                            className="text-slate-500 hover:text-rose-300 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {selectedSensitiveCount > 0 && (
                  <p className="mt-2 text-[11px] text-rose-300 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    {selectedSensitiveCount} sensitive column(s) selected — raw secrets stay automatically masked as <strong>[REDACTED]</strong> for security.
                  </p>
                )}
              </div>

              {/* 4. Scope & Options */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div className="space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">4. Row Scope</p>
                  <select
                    value={exportScope}
                    onChange={(e) => setExportScope(e.target.value)}
                    aria-label="Export scope"
                    className="w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                  >
                    <option value="all">All matching rows (up to 5,000)</option>
                    <option value="page">Current page only ({dbRowsData?.rows?.length || 0} rows)</option>
                    <option value="custom">Custom row limit</option>
                  </select>
                  {exportScope === 'custom' && (
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      value={customLimit}
                      onChange={(e) => setCustomLimit(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                      placeholder="1 to 5000"
                    />
                  )}
                  <input
                    type="text"
                    value={exportTitle}
                    onChange={(e) => setExportTitle(e.target.value)}
                    placeholder="Report title (used in PDF / TXT header)"
                    className="w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">5. Export Options</p>
                  {[
                    { checked: includeHeader, set: setIncludeHeader, label: 'Include column headers / report banner' },
                    { checked: dedupeRows, set: setDedupeRows, label: 'Remove duplicate rows (great for username/email lists)' },
                    { checked: stripEmpty, set: setStripEmpty, label: 'Skip rows where selected fields are empty' },
                    { checked: applyGridFilter, set: setApplyGridFilter, label: appliedSearch ? `Apply current search "${appliedSearch}" & sort` : 'Apply current sort order' },
                  ].map((opt) => (
                    <label key={opt.label} className="flex items-start gap-2 text-xs text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={opt.checked}
                        onChange={(e) => opt.set(e.target.checked)}
                        className="accent-amber-500 w-3.5 h-3.5 mt-0.5 shrink-0"
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-white/10 bg-[#0a0c0f]/60 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-slate-400">
                Exporting <strong className="text-white">{selectedCols.length}</strong> field(s) as{' '}
                <strong className="text-amber-300 uppercase">{exportFormat}</strong> · audited in Admin Audit Log
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setExportOpen(false)}
                  className="px-4 py-2 rounded-xl border border-white/10 text-xs font-bold text-slate-300 hover:bg-white/5 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={exporting || selectedCols.length === 0}
                  onClick={handleDownloadExport}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-black transition cursor-pointer disabled:opacity-50"
                >
                  {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  <span>Download {exportFormat.toUpperCase()}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
