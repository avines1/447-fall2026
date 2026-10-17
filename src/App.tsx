import MapSubsystem from './mapping/client/subsystem/MapSubsystem'

// This is just an example integration for the map. We can change however we want.
function App() {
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
