import "./App.css"
import { useState } from 'react'
import MapSubsystem from './mapping/client/subsystem/MapSubsystem'
import InspectionPanel from './inspections/client/components/InspectionPanel'
import { TEMPLATES_BY_TYPE } from './inspections/shared/templates'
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

// Dev-only login bypass: put VITE_SKIP_AUTH=true in .env.local (git-ignored)
// and restart `pnpm dev`. import.meta.env.DEV is false in `pnpm build`, so a
// production build always requires sign-in, whatever the flag says.
const SKIP_AUTH = import.meta.env.DEV && import.meta.env.VITE_SKIP_AUTH === 'true'

// This is just an example integration for the map. We can change however we want.
function App() {
  const {
    isLoading,
    isAuthenticated,
    error,
    loginWithRedirect,
    user
  } = useAuth0();
  const [selected, setSelected] = useState<BMP | null>(null)

  const signup = () => loginWithRedirect({authorizationParams: {screen_hint: "signup"}});

  const signedIn = SKIP_AUTH || isAuthenticated
  const inspectorName = SKIP_AUTH ? 'Dev user (login bypassed)' : user?.name

  if(isLoading && !SKIP_AUTH) {
    return (
      <p>Checking login status...</p>
    )
  }

  if(error && !SKIP_AUTH) {
    return (
      <p>Error: {error.message}</p>
    )
  }

  if(!signedIn) {
    return (
      <div className="login-screen">
        <div className="login-content">
          <h1>Log In with UMBC Account to View Map</h1>

          <button className="login-button" onClick={() => loginWithRedirect()}>RETURNING USER</button>
          <button className="login-button" onClick={signup}>FIRST TIME USER</button>
        </div>
      </div>
    );
  }

  return (
    <>
      <MapSubsystem onSelect={setSelected} />
      {selected && (
        <InspectionPanel
          key={selected.id}
          facility={toInspectedFacility(selected)}
          templates={TEMPLATES_BY_TYPE[selected.facilityType] ?? []}
          inspectorName={inspectorName}
          // Until POST /api/inspections exists (UFW-44), the record is only logged.
          onSubmit={(submission) => console.log('Inspection submission', submission)}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  )
}

export default App
