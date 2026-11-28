import { useCallback, useEffect, useRef, useState } from 'react'
import { listDrafts, onDraftsChanged, sendDrafts } from '../offline'
import '../inspection.css'

/** How often to try again while drafts are waiting; the browser's online event is not always reliable. */
const RETRY_MS = 30_000

/**
 * Sends inspections saved offline once the connection is back, and shows how
 * many are waiting. It tries when the app starts, when the browser reports it
 * is online again, and every 30 seconds while any are waiting. Tapping it
 * sends now. Drafts the server refused are counted apart, in red: they wait
 * for the inspector to fix them in their BMP's panel. Shows nothing when no
 * drafts are on the device.
 */
export default function DraftSync() {
  const [waiting, setWaiting] = useState(0)
  const [refused, setRefused] = useState(0)
  const [sending, setSending] = useState(false)
  const [justSent, setJustSent] = useState(0)
  const clearSent = useRef<ReturnType<typeof setTimeout>>(undefined)

  // Every send, automatic or tapped, goes through here so the result shows.
  // Only a tap shows "Sending…"; automatic sends run quietly.
  const send = useCallback(async (tapped = false) => {
    if (tapped) setSending(true)
    try {
      const { sent } = await sendDrafts()
      if (sent > 0) {
        setJustSent(sent)
        clearTimeout(clearSent.current)
        clearSent.current = setTimeout(() => setJustSent(0), 5000)
      }
    } finally {
      setSending(false)
    }
  }, [])

  useEffect(() => {
    let current = true
    const recount = () => {
      listDrafts().then((list) => {
        if (!current) return
        const notAccepted = list.filter((d) => d.refusal).length
        setRefused(notAccepted)
        setWaiting(list.length - notAccepted)
      })
    }
    recount()
    const unsubscribe = onDraftsChanged(recount)
    // Send anything left from an earlier visit, once the app has drawn.
    const startup = setTimeout(() => { void send() }, 0)
    const online = () => { void send() }
    window.addEventListener('online', online)
    return () => {
      current = false
      clearTimeout(startup)
      unsubscribe()
      window.removeEventListener('online', online)
      clearTimeout(clearSent.current)
    }
  }, [send])

  useEffect(() => {
    if (waiting === 0) return
    const timer = setInterval(() => { void send() }, RETRY_MS)
    return () => clearInterval(timer)
  }, [waiting, send])

  if (waiting === 0 && refused === 0 && justSent === 0) return null
  return (
    <>
      {waiting > 0 ? (
        <button
          type="button"
          className="insp-sync insp-sync--waiting"
          onClick={() => send(true)}
          disabled={sending}
          title="Inspections saved on this device while offline. Tap to send them now."
        >
          {sending ? 'Sending…' : `${waiting} waiting to send`}
        </button>
      ) : justSent > 0 && (
        <span className="insp-sync" role="status">Sent {justSent} {justSent === 1 ? 'inspection' : 'inspections'}</span>
      )}
      {refused > 0 && (
        <span className="insp-sync insp-sync--refused" role="status" title="The server did not accept these. Open the BMP to fix or discard them.">
          {refused} not accepted
        </span>
      )}
    </>
  )
}
