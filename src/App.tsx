import "./App.css"
import { useEffect, useState } from 'react'
import MapSubsystem from './mapping/client/subsystem/MapSubsystem'
import UploadMenu from './mapping/client/components/UploadMenu'
import ManageInspectors from './admin/client/components/ManageInspectors'
import { fetchMe } from './admin/client/api'
import type { CurrentUser } from './admin/client/api'
import { setTokenGetter } from './inspections/client/api'
import { AccessGate, LoginProblem } from './LoginProblem'
import InspectionPanel from './inspections/client/components/InspectionPanel'
import DraftSync from './inspections/client/components/DraftSync'
import type { FacilityLookup } from './inspections/client/components/InspectionPanel'
import { cacheAllTemplates, loadFacilities } from './inspections/client/offline'
import { watchConnection } from './inspections/client/connectivity'
import type { ApiError } from './inspections/client/api'
import { facilityKey } from './mapping/shared/dataset'
import type { BMP } from './mapping/shared/types'
import type { InspectedFacility } from './inspections/shared/inspection'
import { useAuth0 } from "@auth0/auth0-react"

// A missing coordinate arrives as 0 or NaN in bmp_data.json; neither is a place.
const coordinate = (v: number) => (Number.isFinite(v) && v !== 0 ? v : null)

/** The map's BMP record, as the inspection form needs it. */
function toInspectedFacility(bmp: BMP): InspectedFacility {
  return {
    id: bmp.id,
    bmpName: bmp.bmpName,
    facilityType: bmp.facilityType,
    bmpNumber: bmp.ms4BMPId,
    swmTrackingNumber: bmp.swmTrackingNumber,
    outfallPoint: bmp.outfallPoint,
    drainageArea: bmp.drainageArea,
    latitude: coordinate(bmp.latitude),
    longitude: coordinate(bmp.longitude),
  }
}

type FacilityIds =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  /** bmp_number → facility_id, the map's key for a BMP to the database's. */
  | { status: 'ready'; ids: Map<string, number> }

// Dev-only login bypass: put VITE_SKIP_AUTH=true in .env.local (git-ignored)
// and restart `pnpm dev`. import.meta.env.DEV is false in `pnpm build`, so a
// production build always requires sign-in, whatever the flag says.
const SKIP_AUTH = import.meta.env.DEV && import.meta.env.VITE_SKIP_AUTH === 'true'

// This is just an example integration for the map. We can change however we want.
function App() {
  // With the dev bypass on, the Auth0 provider is not mounted (see main.tsx), so
  // useAuth0() must not be called — it needs that provider as an ancestor. Answer
  // straight from the page instead.
  if (SKIP_AUTH) {
    return <InspectionPage inspectorName="Dev user (login bypassed)" />
  }

  const {
    isLoading,
    isAuthenticated,
    error,
    loginWithRedirect,
    getAccessTokenSilently,
    logout,
    user
  } = useAuth0();
  const logOut = () => logout({ logoutParams: { returnTo: window.location.origin } })
  // Straight to Google's account picker, skipping Auth0's own login page: UMBC
  // accounts and contractors' own accounts are both Google accounts.
  const logIn = () => loginWithRedirect({ authorizationParams: { connection: 'google-oauth2' } })

  const signedIn = SKIP_AUTH || isAuthenticated
  const inspectorName = SKIP_AUTH ? 'Dev user (login bypassed)' : user?.name

  if(isLoading && !SKIP_AUTH) {
    return (
      <p>Checking login status...</p>
    )
  }

  if(error && !SKIP_AUTH) {
    // Auth0 itself refused the sign-in (e.g. a misconfigured callback URL, or the
    // person cancelled). Clear the error from the address on retry.
    return (
      <LoginProblem
        title="Sign-in failed"
        actions={[
          { label: 'Try again', onClick: logIn },
          { label: 'Back to login', onClick: () => window.location.assign(window.location.origin) },
        ]}
      >
        <p>{error.message}</p>
      </LoginProblem>
    )
  }

  if(!signedIn) {
    return (
      <div className="login-screen">
        <div className="login-content">
          <h1>Log In with UMBC Account to View Map</h1>

          <button className="login-button" onClick={logIn}>LOG IN</button>
        </div>
      </div>
    );
  }

  // Every API call now carries this user's Auth0 access token. Set here, during
  // render, so it is in place before the page's own effects make their first
  // requests (a parent's effects run after its children's).
  setTokenGetter(() => getAccessTokenSilently())
  return (
    <AccessGate email={user?.email} onLogout={logOut}>
      <InspectionPage inspectorName={inspectorName} onLogout={logOut} />
    </AccessGate>
  )
}

// I render the page the reader sees: an app-chrome header — the UMBC mark, the
// product name, and a live/offline pill — above the map and its inspection form.
// The header is mine (the app's), not the subsystem's; the subsystem only
// reports its status through onStatus, which I use to set the pill.
function InspectionPage({ inspectorName, onLogout }: { inspectorName?: string; onLogout?: () => void }) {
  // I stay null until the first connectivity probe answers; then true = the wire
  // was reached, false = offline. The pill reads from this, and the watcher keeps
  // it current for the whole visit (a signal that drops or returns flips it).
  const [online, setOnline] = useState<boolean | null>(null)

  // The heartbeat: probe /api/health on a backoff schedule and keep `online` told.
  useEffect(() => {
    const watch = watchConnection((isOnline) => setOnline(isOnline))
    return () => watch.stop()
  }, [])

  // Administrator-only screens (Manage inspectors) show only to an active admin.
  // Asked again whenever the connection comes back, so an admin who opened the
  // app offline still gets them; anyone else, or no answer, keeps them hidden.
  const [me, setMe] = useState<CurrentUser | null>(null)
  useEffect(() => {
    if (online !== true) return
    let current = true
    fetchMe().then(
      (user) => { if (current) setMe(user) },
      () => { if (current) setMe(null) },
    )
    return () => { current = false }
  }, [online])
  // I remember the BMP the reader has in hand — a pin or a sidebar row sets it,
  // the panel's onClose clears it.
  const [selected, setSelected] = useState<BMP | null>(null)
  // The map draws from bmp_data.json; the API knows facilities by its own id.
  const [facilityIds, setFacilityIds] = useState<FacilityIds>({ status: 'loading' })
  const [facilityAttempt, setFacilityAttempt] = useState(0)

  useEffect(() => {
    let current = true
    loadFacilities().then(
      ({ value: list, savedAt }) => {
        if (!current) return
        setFacilityIds({ status: 'ready', ids: new Map(list.map((f) => [f.bmp_number, f.facility_id])) })
        // Online: save every type's forms in the background for when the signal drops.
        if (savedAt === null) void cacheAllTemplates(list)
      },
      (err: ApiError) => current && setFacilityIds({ status: 'error', message: err.message }),
    )
    return () => { current = false }
  }, [facilityAttempt])

  const lookup = (bmp: BMP): FacilityLookup =>
    facilityIds.status === 'ready'
      ? { status: 'ready', facilityId: facilityIds.ids.get(facilityKey(bmp)) ?? null }
      : facilityIds.status === 'error'
        ? { status: 'error', message: facilityIds.message, retry: () => {
          setFacilityIds({ status: 'loading' })
          setFacilityAttempt((n) => n + 1)
        } }
        : facilityIds

  return (
    <>
      <header className="app-header">
        <img className="app-logo" src="/umbc-shield.png" alt="UMBC" />
        <span className="app-title">UMBC BMP Inspector</span>
        <span
          className="app-status"
          data-online={online === null ? 'wait' : online ? 'live' : 'off'}
        >
          {online === null ? 'Checking…' : online ? 'Live' : 'Offline'}
        </span>
        {me?.role === 'admin' && <ManageInspectors currentUserId={me.user_id} />}
        <UploadMenu />
        <DraftSync />
        {/* Not shown with the dev bypass, where nobody is signed in to Auth0. */}
        {onLogout && (
          <button type="button" className="logout-button" onClick={onLogout} title={inspectorName ? `Signed in as ${inspectorName}` : undefined}>
            Log out
          </button>
        )}
      </header>
      <MapSubsystem onSelect={setSelected} online={online ?? undefined} />
      {selected && (
        <InspectionPanel
          key={selected.id}
          facility={toInspectedFacility(selected)}
          lookup={lookup(selected)}
          inspectorName={inspectorName}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  )
}

export default App
