import MapSubsystem from './mapping/client/subsystem/MapSubsystem'
import { useAuth0 } from "@auth0/auth0-react"

// This is just an example integration for the map. We can change however we want.
function App() {
  const {
    isLoading,
    isAuthenticated,
    error,
    loginWithRedirect
  } = useAuth0();

  const signup = () => loginWithRedirect({authorizationParams: {screen_hint: "signup"}});

  if(isLoading) {
    return (
      <p>Checking login status...</p>
    )
  }

  if(error) {
    return (
      <p>Error: {error.message}</p>
    )
  }

  if(!isAuthenticated) {
    return (
      <main className="login-screen">
        <button onClick={() => loginWithRedirect}>EXISTING USER</button>
        <button onClick={signup}>NEW USER</button>
      </main>
    );
  }

  return (
    <MapSubsystem
      onSelect={(bmp) => {
        // `bmp` carries the name, facility type and tracking number of the
        // pin that was clicked.
        void bmp
      }}
    />
  )
}

export default App
