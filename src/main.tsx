import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { Auth0Provider } from '@auth0/auth0-react';

// Dev login bypass: with VITE_SKIP_AUTH=true (dev only) the Auth0 provider is not
// mounted at all. auth0-spa-js refuses to initialize on an insecure origin, so
// mounting it would blank the page when a plain-http test server (a Tailscale node
// address, an LAN IP) serves the app. With the bypass on, nothing Auth0-related runs.
const skipAuth = import.meta.env.DEV && import.meta.env.VITE_SKIP_AUTH === 'true'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {skipAuth
      ? <App />
      : <Auth0Provider
          domain="dev-mx3gixmzyipwqa0g.us.auth0.com"
          clientId='8t3gtsaRvIkTiXPmhbjiLvQ1YlZqN7ho'
          authorizationParams={{ redirect_uri: window.location.origin }}
        >
          <App />
        </Auth0Provider>}
  </StrictMode>,
)
