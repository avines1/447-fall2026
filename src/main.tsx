import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { Auth0Provider } from '@auth0/auth0-react';
import { AUTH0_AUDIENCE, AUTH0_CLIENT_ID, AUTH0_DOMAIN } from './auth0Config'

// Dev login bypass: with VITE_SKIP_AUTH=true (dev only) the Auth0 provider is not
// mounted at all. auth0-spa-js refuses to initialize on an insecure origin, so
// mounting it would blank the page when a plain-http test server (a Tailscale node
// address, an LAN IP) serves the app. With the bypass on, nothing Auth0-related runs.
const skipAuth = import.meta.env.DEV && import.meta.env.VITE_SKIP_AUTH === 'true'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {skipAuth
      ? <App />
      // audience: ask for an access token the API can check (server/auth.ts).
      // Tokens are kept in localStorage with refresh tokens, so a reload or a
      // draft sent hours later after a dead zone does not need a new sign-in;
      // if the tenant issues no refresh token, the SDK falls back to a silent
      // re-check with Auth0.
      : <Auth0Provider
          domain={AUTH0_DOMAIN}
          clientId={AUTH0_CLIENT_ID}
          authorizationParams={{
            redirect_uri: window.location.origin,
            audience: AUTH0_AUDIENCE,
            scope: 'openid profile email',
          }}
          cacheLocation="localstorage"
          useRefreshTokens
          useRefreshTokensFallback
        >
          <App />
        </Auth0Provider>}
  </StrictMode>,
)
