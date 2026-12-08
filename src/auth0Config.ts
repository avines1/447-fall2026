/**
 * The Auth0 tenant the app signs in with, shared by the browser (main.tsx asks
 * Auth0 for a token for this API) and the server (auth.ts checks that token).
 * None of these is a secret: a client id and an API identifier are public.
 *
 * In the Auth0 dashboard:
 * - the Single Page Application with this client id allows http://localhost:5173
 *   (and the deployed address) as a callback URL, logout URL and web origin;
 * - an API exists with this identifier (RS256);
 * - a post-login Action copies the user's email into the access token under
 *   EMAIL_CLAIM, since Auth0 access tokens carry no email by default:
 *     api.accessToken.setCustomClaim('https://umbc-bmp/email', event.user.email)
 */
export const AUTH0_DOMAIN = 'dev-sxhdkmz3n1aau6h0.us.auth0.com'
export const AUTH0_CLIENT_ID = 'cOkfqydBBrkrxWnDdqSx9MjaCxJp8oOP'
export const AUTH0_AUDIENCE = 'https://umbc-bmp-api'
export const EMAIL_CLAIM = 'https://umbc-bmp/email'
