import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { Auth0Provider } from '@auth0/auth0-react';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Auth0Provider
    domain="dev-mx3gixmzyipwqa0g.us.auth0.com"
    clientId='8t3gtsaRvIkTiXPmhbjiLvQ1YlZqN7ho'
    authorizationParams={{ redirect_uri: window.location.origin }}
    >
    <App />
    </Auth0Provider>
  </StrictMode>,
)
