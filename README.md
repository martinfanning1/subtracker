# Touchline

A shared soccer match tracker for coaches. Create multiple games from one club squad, keep coaches in sync, and follow player minutes and positions through every substitution.

## Set up the shared app

This is a static web app backed by Supabase. It needs a Supabase project before sign-in or shared data can work.

1. Create a Supabase project.
2. In the Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql). This creates the tables, coach invite flow, row-level security policies, and Realtime publication.
3. In **Authentication → Providers**, enable Email sign-in. In **Authentication → URL Configuration**, allow the URL you use to host the app (and your local development URL).
4. Copy the project URL and its **public anon/publishable key** into [`supabase-config.js`](./supabase-config.js).
5. Serve the repository as a static site over HTTP(S) and open it in a browser. The app uses the Supabase JavaScript client from jsDelivr; no build step is required.

Never put a Supabase service-role/secret key in `supabase-config.js`. The browser uses the public key; row-level security protects the data. Keep the Supabase project’s email and URL redirect settings restricted to the domains you use.

## First use

- Coaches sign in with an emailed link. The first coach creates the club workspace and shares the displayed invite code with other coaches.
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
