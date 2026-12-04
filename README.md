# Touchline

A shared soccer match tracker for coaches. Create multiple games from one club squad, keep coaches in sync, and follow player minutes and positions through every substitution.

The match screen is touch-friendly on phones, with thumb-sized bottom navigation, a persistent match action bar, and an easy-to-scroll substitutes list. To make a quick mobile substitution, tap the position first and then tap the player on the bench.

## Set up the shared app

This is a static web app backed by Supabase. It needs a Supabase project before sign-in or shared data can work.

1. Create a Supabase project.
2. In the Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql). This creates the tables, coach invite flow, row-level security policies, and Realtime publication.
3. In **Authentication → Providers**, enable the Email provider and choose whether email confirmation is required for new accounts.
4. Copy the project URL and its **public anon/publishable key** into [`supabase-config.js`](./supabase-config.js). If you test on localhost but want account confirmations and password-reset links to open the deployed app, set `authRedirectUrl` to the deployed app URL (for example, `https://your-site.example.com/`).
5. Serve the repository as a static site over HTTP(S) and open it in a browser. The app uses the Supabase JavaScript client from jsDelivr; no build step is required.

In Supabase **Authentication → URL Configuration**, set **Site URL** to your deployed app URL and add that exact URL under **Redirect URLs**. The app sends `authRedirectUrl` when set; otherwise, it uses the current page URL without any old auth tokens. Allow the deployed URL for account confirmation and password-reset links. For local testing, also allow `http://localhost:3000/**` under **Redirect URLs**.

Never put a Supabase service-role/secret key in `supabase-config.js`. The browser uses the public key; row-level security protects the data. Keep the Supabase project’s email and URL redirect settings restricted to the domains you use.

## First use

- Coaches create an account with their email and a password, then use those credentials to sign in again. If email confirmation is enabled in Supabase, new users confirm their address once. Existing coaches who previously used email links can choose **Forgot password?** to set a password for the same account.
- The signed-in app includes a **How to use** page with a step-by-step guide for coaches.
- Add the club squad from the **Club squad** page, one player per line. A shirt number is optional (`#12 Jamie Lee`).
- Create a game, open **Players**, select the match squad, and mark the starting players. Start the game when the number of starters matches the selected formation.
- The game clock, player changes, and match log sync through Supabase Realtime. Pausing the clock does not release those players for another live game.

## Match tracking

- Choose 1–120 minutes per half and 1–4 halves. The shared clock counts down, pauses at half-time, and can be resumed for the next half. At the final whistle, the game ends and match changes lock.
- Formations include 4-4-2, 4-3-3, 4-2-3-1, 3-5-2, and 3-4-3. Custom formations use the outfield counts from defence to attack, for example `2-3-1`; a goalkeeper position is added automatically.
- Select a match player and tap a pitch position, or drag a player to a position. Moving onto an occupied position swaps players. Use **Take off** or drop an active player onto the match squad to put them on the bench.
- Player stats include time on the pitch, time on the bench, and playing time by position. The least-played players sort to the top; the match log keeps the 12 latest events.
- Players assigned to another live game are unavailable for this match. The database also checks club membership and match-player availability under row-level security.

Each coach can manage a game, and updates are broadcast to other coaches in that club. Simultaneous edits to the same player may still race; refresh/realtime updates show the latest saved state. This first version does not include score entry, formal email invitations, or an audit trail.
