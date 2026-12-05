import { useRef, useState } from 'react'
import { uploadMasterList, uploadGeoDocument } from '../../../inspections/client/api'

/**
 * The administrator's upload menu — a hamburger (top-right, in the header) that
 * opens a panel overlaying the map with three intake zones: the BMP master list
 * (.xlsx) and the two map documents (landcover, overlay GeoJSON). Each zone takes
 * a file the same way: click it to open the browser's browse dialog (the hidden
 * <input type="file"> then carries the chosen file on input.files), or drag a file
 * onto the zone (its drop event carries it on dataTransfer.files). Only a FileList
 * carries the bytes; a file input's .value is just the filename. The server enforces
 * the admin role, so a non-admin sees its refusal in that zone's status line. The
 * panel is absolutely positioned, so opening it never pushes the map down.
 */
export default function UploadMenu() {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<Record<string, { state: string; message: string }>>({})

  const bmpRef = useRef<HTMLInputElement>(null)
  const landRef = useRef<HTMLInputElement>(null)
  const ovRef = useRef<HTMLInputElement>(null)

  const pick = async (kind: 'bmp' | 'landcover' | 'overlay', file: File | undefined) => {
    if (!file) return
    setStatus((s) => ({ ...s, [kind]: { state: 'busy', message: `Uploading ${file.name}…` } }))
    try {
      if (kind === 'bmp') {
        const r = await uploadMasterList(file)
        setStatus((s) => ({ ...s, [kind]: { state: 'done', message: r.unchanged ? `Already the active list — ${r.recordCount} BMPs.` : `Saved ${r.recordCount} BMPs${r.skipped ? `, ${r.skipped} without coordinates` : ''}.` } }))
      } else {
        const r = await uploadGeoDocument(file, kind)
        setStatus((s) => ({ ...s, [kind]: { state: 'done', message: r.unchanged ? `Already the active map — ${r.featureCount} features.` : `Saved ${r.featureCount} features.` } }))
      }
    } catch (e) {
      setStatus((s) => ({ ...s, [kind]: { state: 'error', message: e instanceof Error ? e.message : String(e) } }))
    }
  }

  const excelAccept = '.xlsx,.xls,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  const geoAccept = '.geojson,.json,application/geo+json,application/json'

  // A zone's own busy flag drives its label, so uploading to one zone leaves the
  // other two untouched.
  const zone = (ref: typeof bmpRef, kind: string, label: string, accept: string) => (
    <div
      className="upload-zone"
      onClick={() => { if (status[kind]?.state !== 'busy') ref.current?.click() }}
      onDrop={(e) => { e.preventDefault(); pick(kind as 'bmp' | 'landcover' | 'overlay', e.dataTransfer?.files?.[0]) }}
    >
      <input
        ref={ref}
        type="file"
        accept={accept}
        hidden
        onChange={(e) => { pick(kind as 'bmp' | 'landcover' | 'overlay', e.target.files?.[0]); e.target.value = '' }}
      />
      <span className="upload-drop">{status[kind]?.state === 'busy' ? 'Uploading…' : label}</span>
      {status[kind] && (
        <span className={`upload-status${status[kind] ? ` upload-status--${status[kind].state}` : ''}`}>
          {status[kind].message}
        </span>
      )}
    </div>
  )

  return (
    <div className="upload-menu">
      <button className="hamburger-button" onClick={() => setOpen((v) => !v)} aria-label="Upload menu">
        ☰ Upload
      </button>
      {open && (
        <div className="upload-panel">
          <span className="upload-note">Pick a file for the kind you want to replace — click the box to browse, or drag a file onto it.</span>
          {zone(bmpRef, 'bmp', 'BMP master list (.xlsx)', excelAccept)}
          {zone(landRef, 'landcover', 'Campus landcover (.geojson)', geoAccept)}
          {zone(ovRef, 'overlay', 'BMP footprint overlay (.geojson)', geoAccept)}
        </div>
      )}
    </div>
  )
}
